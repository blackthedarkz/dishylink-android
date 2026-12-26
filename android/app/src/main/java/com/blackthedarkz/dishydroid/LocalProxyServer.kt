package com.blackthedarkz.dishydroid

import android.content.Context
import android.content.SharedPreferences
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Embedded loopback HTTP/1.1 server inside the Android APK.
 *
 * Serves the compiled Dishylink web assets from assets/web/ on http://127.0.0.1:<port>
 * and proxies LAN gRPC-web traffic (/dishy/ -> dish:9201, /router/ -> router:9001),
 * CelesTrak ephemerides (/celestrak/), and Starlink Cloud (/starlink-proxy)
 * with zero CORS or mixed-content restrictions.
 */
class LocalProxyServer(private val context: Context) {

    companion object {
        const val DEFAULT_DISH_IP = "192.168.100.1"
        const val DISH_PORT = 9201
        const val DEFAULT_ROUTER_IP = "192.168.1.1"
        const val ROUTER_PORT = 9001

        private const val PREFS_NAME = "dishylink_prefs"
        private const val KEY_DISH_IP = "dish_ip"
        private const val KEY_ROUTER_IP = "router_ip"
        private const val LAN_BACKOFF_MS = 3_000L

        private val ALLOWED_STARLINK_HOSTS = setOf(
            "api.starlink.com",
            "starlink.com",
            "www.starlink.com"
        )
        private val IPV4_REGEX = Regex(
            "^((25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)$"
        )
        private val HOSTNAME_REGEX = Regex("^[a-zA-Z0-9.-]{1,253}$")
    }

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    // Fast connect timeout for LAN boxes: reachable Starlink hardware responds in <15ms,
    // while unreachable IPs (e.g. away from home or on mobile data) must fail quickly
    // without stalling WebView's connection pool.
    private val lanClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(okhttp3.ConnectionPool(8, 45, TimeUnit.SECONDS))
        .connectTimeout(1500, TimeUnit.MILLISECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .writeTimeout(5, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .build()

    private val cloudClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(okhttp3.ConnectionPool(4, 60, TimeUnit.SECONDS))
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val celestrakClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(okhttp3.ConnectionPool(2, 60, TimeUnit.SECONDS))
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private val workers: ExecutorService = Executors.newFixedThreadPool(16)
    private val dishBackoffUntil = AtomicLong(0L)
    private val routerBackoffUntil = AtomicLong(0L)

    @Volatile
    var port: Int = 0
        private set

    fun start(): Int {
        if (running.get()) return port
        val socket = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
        serverSocket = socket
        port = socket.localPort
        running.set(true)

        acceptThread = Thread({
            while (running.get()) {
                try {
                    val client = socket.accept()
                    client.tcpNoDelay = true
                    workers.execute {
                        try {
                            handleConnection(client)
                        } catch (_: Throwable) {
                            // Never let a background socket error (e.g. Broken pipe) crash the app
                            runCatching { client.close() }
                        }
                    }
                } catch (_: Throwable) {
                    if (!running.get()) break
                }
            }
        }, "DishylinkProxyAccept").apply {
            isDaemon = true
            start()
        }
        return port
    }

    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        workers.shutdownNow()
    }

    /** Called when the user returns to the app: clears any background backoff
     *  and evicts half-open idle sockets so the dish reconnects immediately. */
    fun onAppResumed() {
        dishBackoffUntil.set(0L)
        routerBackoffUntil.set(0L)
        if (!workers.isShutdown) {
            runCatching {
                workers.execute {
                    runCatching { lanClient.connectionPool.evictAll() }
                }
            }
        }
    }

    /** Returns true if the device currently has a Wi-Fi or Ethernet (local LAN) transport. */
    private fun hasLocalLanTransport(): Boolean {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val active = cm.activeNetwork ?: return false
                val caps = cm.getNetworkCapabilities(active) ?: return false
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
            } else {
                true
            }
        } catch (_: Exception) {
            true
        }
    }

    private fun readDishAddress(): String? = prefs.getString(KEY_DISH_IP, null)?.takeIf { it.isNotBlank() }

    private fun readRouterAddress(): String? = prefs.getString(KEY_ROUTER_IP, null)?.takeIf { it.isNotBlank() }

    private fun isValidLanHost(raw: String): Boolean {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return false
        return IPV4_REGEX.matches(trimmed) || HOSTNAME_REGEX.matches(trimmed)
    }

    private fun handleConnection(socket: Socket) {
        socket.use { s ->
            s.soTimeout = 15_000
            val input = BufferedInputStream(s.getInputStream())
            val output = s.getOutputStream()

            val requestLine = readLine(input) ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase(Locale.US)
            val rawTarget = parts[1]

            val headers = LinkedHashMap<String, String>()
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val name = line.substring(0, colon).trim().lowercase(Locale.US)
                    val value = line.substring(colon + 1).trim()
                    headers[name] = value
                }
            }

            val body = readRequestBody(input, headers)

            val queryIndex = rawTarget.indexOf('?')
            val path = if (queryIndex >= 0) rawTarget.substring(0, queryIndex) else rawTarget
            val query = if (queryIndex >= 0) rawTarget.substring(queryIndex) else ""

            try {
                when {
                    method == "OPTIONS" -> {
                        writeResponse(output, 204, "No Content", emptyMap(), ByteArray(0))
                    }
                    path == "/dish-address" -> {
                        dishBackoffUntil.set(0L)
                        handleDishAddress(method, body, output)
                    }
                    path == "/router-address" -> {
                        routerBackoffUntil.set(0L)
                        handleRouterAddress(method, body, output)
                    }
                    path.startsWith("/dishy/") -> {
                        val now = System.currentTimeMillis()
                        if (!hasLocalLanTransport() || now < dishBackoffUntil.get()) {
                            writeJson(output, 503, JSONObject().put("error", "dish_unreachable"))
                            return
                        }
                        val host = readDishAddress() ?: DEFAULT_DISH_IP
                        val suffix = path.removePrefix("/dishy")
                        try {
                            proxyUpstream(
                                client = lanClient,
                                method = method,
                                targetUrl = "http://$host:$DISH_PORT$suffix$query",
                                requestHeaders = headers,
                                requestBody = body,
                                output = output,
                                starlinkCloud = false
                            )
                            dishBackoffUntil.set(0L)
                        } catch (e: Exception) {
                            dishBackoffUntil.set(System.currentTimeMillis() + LAN_BACKOFF_MS)
                            throw e
                        }
                    }
                    path.startsWith("/router/") -> {
                        val now = System.currentTimeMillis()
                        if (!hasLocalLanTransport() || now < routerBackoffUntil.get()) {
                            writeJson(output, 503, JSONObject().put("error", "router_unreachable"))
                            return
                        }
                        val host = readRouterAddress() ?: DEFAULT_ROUTER_IP
                        val suffix = path.removePrefix("/router")
                        try {
                            proxyUpstream(
                                client = lanClient,
                                method = method,
                                targetUrl = "http://$host:$ROUTER_PORT$suffix$query",
                                requestHeaders = headers,
                                requestBody = body,
                                output = output,
                                starlinkCloud = false
                            )
                            routerBackoffUntil.set(0L)
                        } catch (e: Exception) {
                            routerBackoffUntil.set(System.currentTimeMillis() + LAN_BACKOFF_MS)
                            throw e
                        }
                    }
                    path.startsWith("/celestrak/") -> {
                        s.soTimeout = 50_000
                        val suffix = path.removePrefix("/celestrak")
                        handleCelestrak(suffix, query, output)
                    }
                    path == "/starlink-proxy" -> handleStarlinkProxy(method, headers, body, output)
                    else -> serveStaticAsset(method, path, output)
                }
            } catch (e: Exception) {
                runCatching {
                    val errJson = JSONObject()
                        .put("error", "proxy_error")
                        .put("message", e.message ?: "Upstream request failed")
                        .toString()
                        .toByteArray(StandardCharsets.UTF_8)
                    writeResponse(
                        output,
                        502,
                        "Bad Gateway",
                        mapOf("Content-Type" to "application/json; charset=utf-8"),
                        errJson
                    )
                }
            }
        }
    }

    private fun handleDishAddress(method: String, body: ByteArray, output: OutputStream) {
        if (method == "POST") {
            val json = runCatching { JSONObject(String(body, StandardCharsets.UTF_8)) }.getOrNull()
            val raw = if (json != null && !json.isNull("address")) json.optString("address", "").trim() else ""
            if (raw.isEmpty() || raw == DEFAULT_DISH_IP) {
                prefs.edit().remove(KEY_DISH_IP).apply()
            } else if (!isValidLanHost(raw)) {
                writeJson(output, 400, JSONObject().put("error", "invalid_address"))
                return
            } else {
                prefs.edit().putString(KEY_DISH_IP, raw).apply()
            }
        }
        val payload = JSONObject()
            .put("dish", readDishAddress() ?: JSONObject.NULL)
            .put("dishDefault", DEFAULT_DISH_IP)
        writeJson(output, 200, payload)
    }

    private fun handleRouterAddress(method: String, body: ByteArray, output: OutputStream) {
        if (method == "POST") {
            val json = runCatching { JSONObject(String(body, StandardCharsets.UTF_8)) }.getOrNull()
            val raw = if (json != null && !json.isNull("address")) json.optString("address", "").trim() else ""
            if (raw.isEmpty() || raw == DEFAULT_ROUTER_IP) {
                prefs.edit().remove(KEY_ROUTER_IP).apply()
            } else if (!isValidLanHost(raw)) {
                writeJson(output, 400, JSONObject().put("error", "invalid_address"))
                return
            } else {
                prefs.edit().putString(KEY_ROUTER_IP, raw).apply()
            }
        }
        val payload = JSONObject()
            .put("router", readRouterAddress() ?: JSONObject.NULL)
            .put("routerDefault", DEFAULT_ROUTER_IP)
        writeJson(output, 200, payload)
    }

    private fun handleStarlinkProxy(
        method: String,
        headers: Map<String, String>,
        body: ByteArray,
        output: OutputStream
    ) {
        val targetUrl = headers["x-target-url"] ?: ""
        val uri = runCatching { URI(targetUrl) }.getOrNull()
        val host = uri?.host?.lowercase(Locale.US)
        if (uri == null || uri.scheme != "https" || host == null || host !in ALLOWED_STARLINK_HOSTS) {
            writeJson(output, 403, JSONObject().put("error", "forbidden_target"))
            return
        }
        proxyUpstream(
            client = cloudClient,
            method = method,
            targetUrl = targetUrl,
            requestHeaders = headers,
            requestBody = body,
            output = output,
            starlinkCloud = true
        )
    }

    private fun proxyUpstream(
        client: OkHttpClient,
        method: String,
        targetUrl: String,
        requestHeaders: Map<String, String>,
        requestBody: ByteArray,
        output: OutputStream,
        starlinkCloud: Boolean
    ) {
        val contentType = requestHeaders["content-type"]?.toMediaTypeOrNull()
        val okBody = when (method) {
            "POST", "PUT", "PATCH", "DELETE" -> requestBody.toRequestBody(contentType)
            else -> null
        }

        val reqBuilder = Request.Builder().url(targetUrl).method(method, okBody)

        requestHeaders["accept"]?.let { reqBuilder.header("Accept", it) }
        requestHeaders["x-grpc-web"]?.let { reqBuilder.header("x-grpc-web", it) }
        requestHeaders["x-user-agent"]?.let { reqBuilder.header("x-user-agent", it) }
        requestHeaders["authorization"]?.let { reqBuilder.header("Authorization", it) }

        if (starlinkCloud) {
            requestHeaders["x-starlink-cookie"]?.let { reqBuilder.header("Cookie", it) }
            reqBuilder.header("Origin", "https://www.starlink.com")
            reqBuilder.header("Referer", "https://www.starlink.com/")
            reqBuilder.header("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36")
        }

        client.newCall(reqBuilder.build()).execute().use { resp ->
            val respBytes = resp.body?.bytes() ?: ByteArray(0)
            val respHeaders = LinkedHashMap<String, String>()
            resp.header("Content-Type")?.let { respHeaders["Content-Type"] = it }
            resp.header("grpc-status")?.let { respHeaders["grpc-status"] = it }
            resp.header("grpc-message")?.let { respHeaders["grpc-message"] = it }
            resp.header("Cache-Control")?.let { respHeaders["Cache-Control"] = it }

            if (starlinkCloud) {
                val setCookies = resp.headers("Set-Cookie")
                if (setCookies.isNotEmpty()) {
                    val arr = JSONArray()
                    setCookies.forEach { arr.put(it) }
                    respHeaders["X-Starlink-Set-Cookie"] = arr.toString()
                }
            }

            writeResponse(
                output,
                resp.code,
                resp.message.ifEmpty { "OK" },
                respHeaders,
                if (method == "HEAD") ByteArray(0) else respBytes
            )
        }
    }

    private fun handleCelestrak(suffix: String, query: String, output: OutputStream) {
        val cacheFile = java.io.File(context.cacheDir, "celestrak_starlink.tle")
        val maxAgeMs = 6L * 3_600_000L

        // Serve fresh cached TLEs immediately
        if (cacheFile.exists() && System.currentTimeMillis() - cacheFile.lastModified() < maxAgeMs) {
            val cached = runCatching { cacheFile.readBytes() }.getOrNull()
            if (cached != null && cached.size > 1000) {
                writeResponse(
                    output,
                    200,
                    "OK",
                    mapOf("Content-Type" to "text/plain; charset=utf-8"),
                    cached
                )
                return
            }
        }

        val candidates = listOf(
            "https://celestrak.org$suffix$query",
            "https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle"
        ).distinct()

        for (url in candidates) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("Accept", "text/plain, */*")
                    .header(
                        "User-Agent",
                        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36"
                    )
                    .build()
                celestrakClient.newCall(req).execute().use { resp ->
                    if (resp.isSuccessful) {
                        val bytes = resp.body?.bytes() ?: ByteArray(0)
                        val text = String(bytes, StandardCharsets.UTF_8)
                        if (text.contains("\n1 ") && text.contains("\n2 ")) {
                            runCatching { cacheFile.writeBytes(bytes) }
                            writeResponse(
                                output,
                                200,
                                "OK",
                                mapOf("Content-Type" to "text/plain; charset=utf-8"),
                                bytes
                            )
                            return
                        }
                    }
                }
            } catch (_: Exception) {
                // Try next candidate
            }
        }

        // Fall back to stale disk cache if upstream is unreachable
        if (cacheFile.exists()) {
            val stale = runCatching { cacheFile.readBytes() }.getOrNull()
            if (stale != null && stale.size > 1000) {
                writeResponse(
                    output,
                    200,
                    "OK",
                    mapOf("Content-Type" to "text/plain; charset=utf-8"),
                    stale
                )
                return
            }
        }

        writeResponse(
            output,
            502,
            "Bad Gateway",
            mapOf("Content-Type" to "text/plain; charset=utf-8"),
            "CelesTrak unavailable".toByteArray(StandardCharsets.UTF_8)
        )
    }

    private fun serveStaticAsset(method: String, rawPath: String, output: OutputStream) {
        val cleanPath = rawPath.removePrefix("/").ifEmpty { "index.html" }
        if (cleanPath.contains("..")) {
            writeResponse(output, 403, "Forbidden", emptyMap(), ByteArray(0))
            return
        }

        // 1. Check OTA web-override directory first (populated silently by AppUpdater)
        val overrideRoot = java.io.File(context.filesDir, "web-override")
        if (java.io.File(overrideRoot, ".ready").exists()) {
            val overrideFile = java.io.File(overrideRoot, cleanPath)
            val targetFile = if (overrideFile.isFile) overrideFile else java.io.File(overrideRoot, "index.html")
            if (targetFile.isFile) {
                val bytes = targetFile.readBytes()
                val resolvedName = if (overrideFile.isFile) cleanPath else "index.html"
                val headers = mapOf(
                    "Content-Type" to guessMimeType(resolvedName),
                    "Cache-Control" to if (resolvedName.startsWith("assets/")) "public, max-age=31536000, immutable" else "no-cache"
                )
                writeResponse(output, 200, "OK", headers, if (method == "HEAD") ByteArray(0) else bytes)
                return
            }
        }

        // 2. Fall back to bundled assets/web/
        val assetPath = "web/$cleanPath"
        val bytes = openAssetBytes(assetPath) ?: openAssetBytes("web/index.html")
        if (bytes == null) {
            writeResponse(output, 404, "Not Found", emptyMap(), "Not found".toByteArray())
            return
        }

        val resolvedPath = if (openAssetExists(assetPath)) cleanPath else "index.html"
        val mime = guessMimeType(resolvedPath)
        val headers = mapOf(
            "Content-Type" to mime,
            "Cache-Control" to if (resolvedPath.startsWith("assets/")) "public, max-age=31536000, immutable" else "no-cache"
        )
        writeResponse(output, 200, "OK", headers, if (method == "HEAD") ByteArray(0) else bytes)
    }

    private fun openAssetExists(path: String): Boolean {
        return try {
            context.assets.open(path).use { true }
        } catch (_: Exception) {
            false
        }
    }

    private fun openAssetBytes(path: String): ByteArray? {
        return try {
            context.assets.open(path).use { it.readBytes() }
        } catch (_: Exception) {
            null
        }
    }

    private fun guessMimeType(path: String): String {
        val lower = path.lowercase(Locale.US)
        return when {
            lower.endsWith(".html") -> "text/html; charset=utf-8"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript; charset=utf-8"
            lower.endsWith(".css") -> "text/css; charset=utf-8"
            lower.endsWith(".json") -> "application/json; charset=utf-8"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".ico") -> "image/x-icon"
            lower.endsWith(".wasm") -> "application/wasm"
            lower.endsWith(".protoset") -> "application/octet-stream"
            lower.endsWith(".woff2") -> "font/woff2"
            lower.endsWith(".woff") -> "font/woff"
            else -> "application/octet-stream"
        }
    }

    private fun writeJson(output: OutputStream, status: Int, json: JSONObject) {
        val bytes = json.toString().toByteArray(StandardCharsets.UTF_8)
        writeResponse(
            output,
            status,
            if (status in 200..299) "OK" else "Error",
            mapOf("Content-Type" to "application/json; charset=utf-8"),
            bytes
        )
    }

    private fun writeResponse(
        output: OutputStream,
        status: Int,
        reason: String,
        headers: Map<String, String>,
        body: ByteArray
    ) {
        val sb = StringBuilder()
        sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n")
        sb.append("Content-Length: ").append(body.size).append("\r\n")
        sb.append("Connection: close\r\n")
        for ((k, v) in headers) {
            sb.append(k).append(": ").append(v).append("\r\n")
        }
        sb.append("\r\n")
        output.write(sb.toString().toByteArray(StandardCharsets.ISO_8859_1))
        if (body.isNotEmpty()) {
            output.write(body)
        }
        output.flush()
    }

    private fun readLine(input: InputStream): String? {
        val out = ByteArrayOutputStream()
        var prev = -1
        while (true) {
            val b = input.read()
            if (b == -1) {
                return if (out.size() == 0) null else out.toString("ISO-8859-1")
            }
            if (b == '\n'.code) {
                val bytes = out.toByteArray()
                val len = if (prev == '\r'.code && bytes.isNotEmpty()) bytes.size - 1 else bytes.size
                return String(bytes, 0, len, StandardCharsets.ISO_8859_1)
            }
            out.write(b)
            prev = b
        }
    }

    private fun readRequestBody(input: InputStream, headers: Map<String, String>): ByteArray {
        val transferEncoding = headers["transfer-encoding"]?.lowercase(Locale.US) ?: ""
        if (transferEncoding.contains("chunked")) {
            val out = ByteArrayOutputStream()
            while (true) {
                val sizeLine = readLine(input)?.trim() ?: break
                val semi = sizeLine.indexOf(';')
                val hex = if (semi >= 0) sizeLine.substring(0, semi) else sizeLine
                val chunkSize = hex.toIntOrNull(16) ?: break
                if (chunkSize <= 0) {
                    readLine(input)
                    break
                }
                val buf = ByteArray(chunkSize)
                var read = 0
                while (read < chunkSize) {
                    val n = input.read(buf, read, chunkSize - read)
                    if (n <= 0) break
                    read += n
                }
                out.write(buf, 0, read)
                readLine(input) // trailing CRLF
            }
            return out.toByteArray()
        }

        val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
        if (contentLength <= 0) return ByteArray(0)
        val buf = ByteArray(contentLength)
        var offset = 0
        while (offset < contentLength) {
            val n = input.read(buf, offset, contentLength - offset)
            if (n <= 0) break
            offset += n
        }
        return if (offset == contentLength) buf else buf.copyOf(offset)
    }
}
