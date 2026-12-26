package com.blackthedarkz.dishydroid

import android.Manifest
import android.annotation.SuppressLint
import android.app.Dialog
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    companion object {
        private const val REQ_POST_NOTIFICATIONS = 1001
        private const val STARLINK_LOGIN_URL = "https://www.starlink.com/account/home"
    }

    private lateinit var proxyServer: LocalProxyServer
    private lateinit var bridge: DishylinkBridge
    private lateinit var appUpdater: AppUpdater
    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private var proxyPort: Int = 0
    private var signInDialog: Dialog? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        applySystemBarTheme(isLight = false)

        proxyServer = LocalProxyServer(applicationContext)
        proxyPort = proxyServer.start()
        bridge = DishylinkBridge(this)

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.BLACK)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            overScrollMode = WebView.OVER_SCROLL_NEVER

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                cacheMode = WebSettings.LOAD_DEFAULT
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                textZoom = 100
            }

            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val host = uri.host ?: ""
                    if (host == "127.0.0.1" || host == "localhost") {
                        return false
                    }
                    if (uri.scheme == "http" || uri.scheme == "https") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (_: Exception) {
                        }
                        return true
                    }
                    return false
                }
            }

            addJavascriptInterface(bridge, "dishylinkAndroid")
        }

        // Wrap WebView in a FrameLayout and apply system bar + cutout + IME insets to
        // the parent container. Android WebView ignores padding set directly on itself,
        // so insetting the parent FrameLayout guarantees the HUD never goes behind the
        // status bar or 3-button/gesture navigation bar on any device.
        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.BLACK)
            addView(webView)
        }

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        setContentView(rootContainer)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return window.__dishylinkBack ? window.__dishylinkBack() : false; })()"
                ) { result ->
                    if (result != "true") {
                        moveTaskToBack(true)
                    }
                }
            }
        })

        webView.loadUrl("http://127.0.0.1:$proxyPort/")

        appUpdater = AppUpdater(this) {
            if (::webView.isInitialized) {
                webView.reload()
            }
        }
        appUpdater.checkInBackground()
    }

    override fun onResume() {
        super.onResume()
        if (::proxyServer.isInitialized) {
            proxyServer.onAppResumed()
        }
        if (::webView.isInitialized) {
            webView.onResume()
            webView.evaluateJavascript(
                "window.dispatchEvent(new Event('dishydroid:resume'));",
                null
            )
        }
    }

    fun applySystemBarTheme(isLight: Boolean) {
        val bgColor = if (isLight) Color.parseColor("#F4F3EE") else Color.BLACK
        val style = if (isLight) {
            SystemBarStyle.light(bgColor, bgColor)
        } else {
            SystemBarStyle.dark(bgColor)
        }
        enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
        if (::rootContainer.isInitialized) {
            rootContainer.setBackgroundColor(bgColor)
        }
        if (::webView.isInitialized) {
            webView.setBackgroundColor(bgColor)
        }
    }

    fun triggerManualUpdateCheck() {
        if (::appUpdater.isInitialized) {
            appUpdater.checkManually()
        }
    }

    fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                REQ_POST_NOTIFICATIONS
            )
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_POST_NOTIFICATIONS) {
            val stateJson = JSONObject.quote(bridge.buildNotificationStateJson())
            webView.evaluateJavascript(
                "window.__dishylinkAndroidNotificationState && window.__dishylinkAndroidNotificationState($stateJson);",
                null
            )
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun openStarlinkSignInDialog() {
        signInDialog?.dismiss()
        var settled = false

        fun finishSignIn(ok: Boolean, message: String? = null) {
            if (settled) return
            settled = true
            signInDialog?.dismiss()
            signInDialog = null
            val msgArg = if (message != null) JSONObject.quote(message) else "undefined"
            webView.evaluateJavascript(
                "window.__dishylinkAndroidSignInResult && window.__dishylinkAndroidSignInResult($ok, $msgArg);",
                null
            )
        }

        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#111111"))
            setPadding(32, 36, 32, 28)
        }
        val titleView = TextView(this).apply {
            text = "Starlink Sign In"
            setTextColor(Color.WHITE)
            textSize = 16f
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val closeView = TextView(this).apply {
            text = "✕"
            setTextColor(Color.WHITE)
            textSize = 18f
            setPadding(24, 4, 8, 4)
            setOnClickListener { finishSignIn(false, "Cancelled") }
        }
        header.addView(titleView)
        header.addView(closeView)

        val authWebView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val cookies = listOfNotNull(
                        CookieManager.getInstance().getCookie("https://www.starlink.com"),
                        CookieManager.getInstance().getCookie("https://api.starlink.com"),
                        CookieManager.getInstance().getCookie("https://starlink.com")
                    ).joinToString("; ")
                    if (cookies.contains("Starlink.Com.Sso=")) {
                        bridge.writeCloudCookie(cookies)
                        finishSignIn(true)
                    }
                }
            }
        }

        container.addView(header)
        container.addView(authWebView)
        dialog.setContentView(container)
        dialog.setOnCancelListener { finishSignIn(false, "Cancelled") }
        signInDialog = dialog
        dialog.show()
        authWebView.loadUrl(STARLINK_LOGIN_URL)
    }

    override fun onDestroy() {
        signInDialog?.dismiss()
        if (::webView.isInitialized) {
            webView.destroy()
        }
        if (::proxyServer.isInitialized) {
            proxyServer.stop()
        }
        super.onDestroy()
    }
}
