package com.blackthedarkz.dishydroid

import android.app.Dialog
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.zip.ZipInputStream

/**
 * Automatic in-app updater backed by GitHub Releases.
 *
 * - Displays a custom Dishylink-themed update dialog with formatted changelog,
 *   version badge, and real-time download progress bar before launching Android's
 *   native package installer via FileProvider.
 * - Falls back to silent Web OTA (`web-bundle.zip`) when a release contains only
 *   web assets and no native APK.
 */
class AppUpdater(
    private val activity: MainActivity,
    private val onWebBundleUpdated: () -> Unit
) {

    companion object {
        private const val PREFS_NAME = "dishylink_prefs"
        private const val KEY_WEB_TAG = "ota_web_tag"
        private const val KEY_REPO = "update_repo"
        private const val DEFAULT_REPO = "blackthedarkz/dishylink-android"
        const val CURRENT_VERSION = "0.1"
    }

    private val prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private var activeDialog: Dialog? = null

    fun checkInBackground() {
        runCheck(manual = false)
    }

    fun checkManually() {
        activity.runOnUiThread {
            Toast.makeText(activity, "Verificando atualizações...", Toast.LENGTH_SHORT).show()
        }
        runCheck(manual = true)
    }

    private fun runCheck(manual: Boolean) {
        Thread({
            try {
                checkOnce(manual)
            } catch (_: Exception) {
                if (manual) {
                    activity.runOnUiThread {
                        Toast.makeText(
                            activity,
                            "Não foi possível verificar atualizações agora.",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
        }, "DishylinkUpdater").apply {
            isDaemon = true
            start()
        }
    }

    private fun checkOnce(manual: Boolean) {
        val repo = prefs.getString(KEY_REPO, DEFAULT_REPO)?.takeIf { it.contains("/") } ?: DEFAULT_REPO
        val req = Request.Builder()
            .url("https://api.github.com/repos/$repo/releases/latest")
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "DishyDroid-Android/$CURRENT_VERSION")
            .build()

        val releaseJson = client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                if (manual) {
                    activity.runOnUiThread {
                        Toast.makeText(
                            activity,
                            "Nenhuma atualização encontrada (v$CURRENT_VERSION).",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
                return
            }
            val body = resp.body?.string() ?: return
            JSONObject(body)
        }

        val tag = releaseJson.optString("tag_name", "").trim()
        if (tag.isEmpty()) return
        val remoteVersion = tag.removePrefix("v")

        if (!isNewerVersion(remoteVersion, CURRENT_VERSION)) {
            if (manual) {
                activity.runOnUiThread {
                    Toast.makeText(
                        activity,
                        "Você já está na versão mais recente (v$CURRENT_VERSION).",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
            return
        }

        val assets = releaseJson.optJSONArray("assets") ?: return
        var webZipUrl: String? = null
        var apkUrl: String? = null

        for (i in 0 until assets.length()) {
            val asset = assets.optJSONObject(i) ?: continue
            val name = asset.optString("name", "")
            val url = asset.optString("browser_download_url", "")
            if (url.isEmpty()) continue
            if (name.equals("web-bundle.zip", ignoreCase = true)) {
                webZipUrl = url
            } else if (name.endsWith(".apk", ignoreCase = true)) {
                apkUrl = url
            }
        }

        // 1. Prefer native APK update so native Kotlin fixes + UI both land together
        if (apkUrl != null) {
            val rawNotes = releaseJson.optString("body", "")
            val formattedNotes = formatReleaseNotes(rawNotes)
            activity.runOnUiThread {
                showUpdateDialog(tag, formattedNotes, apkUrl)
            }
            return
        }

        // 2. Fall back to silent Web OTA if the release contains only web-bundle.zip
        val installedWebTag = prefs.getString(KEY_WEB_TAG, "") ?: ""
        if (webZipUrl != null && tag != installedWebTag) {
            if (downloadAndApplyWebBundle(webZipUrl, tag)) {
                activity.runOnUiThread {
                    Toast.makeText(
                        activity,
                        "DishyDroid atualizado para $tag",
                        Toast.LENGTH_SHORT
                    ).show()
                    onWebBundleUpdated()
                }
            }
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            activity.resources.displayMetrics
        ).toInt()
    }

    private fun roundedBg(fillColor: Int, radiusDp: Int, strokeColor: Int? = null): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(fillColor)
            if (strokeColor != null) {
                setStroke(dp(1), strokeColor)
            }
        }
    }

    private fun formatReleaseNotes(raw: String): String {
        if (raw.isBlank()) return "• Melhorias gerais de desempenho e estabilidade."
        val cleaned = raw.lines()
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("**Full Changelog**") }
            .map { line ->
                val noMd = line
                    .replace(Regex("^#{1,6}\\s*"), "")
                    .replace("**", "")
                    .replace("`", "")
                when {
                    noMd.startsWith("- ") -> "• " + noMd.removePrefix("- ")
                    noMd.startsWith("* ") -> "• " + noMd.removePrefix("* ")
                    else -> noMd
                }
            }
        return cleaned.joinToString("\n\n").ifBlank {
            "• Melhorias gerais de desempenho e estabilidade."
        }
    }

    private fun showUpdateDialog(tag: String, notes: String, apkUrl: String) {
        if (activity.isFinishing || activity.isDestroyed) return
        activeDialog?.dismiss()

        val dialog = Dialog(activity)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        dialog.setCancelable(true)
        dialog.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))

        val card = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg(Color.parseColor("#111111"), 20, Color.parseColor("#2A2A2A"))
            setPadding(dp(22), dp(22), dp(22), dp(18))
        }

        // Version badge pill: v0.2 -> v0.3
        val badge = TextView(activity).apply {
            text = "v$CURRENT_VERSION  →  $tag"
            setTextColor(Color.parseColor("#4DB450"))
            textSize = 12f
            typeface = Typeface.MONOSPACE
            background = roundedBg(Color.parseColor("#142616"), 999, Color.parseColor("#234726"))
            setPadding(dp(10), dp(4), dp(10), dp(4))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        card.addView(badge)

        // Title
        val titleView = TextView(activity).apply {
            text = "Atualização disponível"
            setTextColor(Color.WHITE)
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(12)
            }
        }
        card.addView(titleView)

        val subtitleView = TextView(activity).apply {
            text = "O que há de novo nesta versão:"
            setTextColor(Color.parseColor("#9A9A9A"))
            textSize = 13f
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(4)
                bottomMargin = dp(12)
            }
        }
        card.addView(subtitleView)

        // Scrollable changelog card
        val notesScroll = ScrollView(activity).apply {
            background = roundedBg(Color.parseColor("#1A1A1A"), 12, Color.parseColor("#262626"))
            setPadding(dp(14), dp(12), dp(14), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                // Keep dialog comfortable on small phones
                bottomMargin = dp(16)
            }
        }
        val notesView = TextView(activity).apply {
            text = notes
            setTextColor(Color.parseColor("#E0E0E0"))
            textSize = 13f
            setLineSpacing(dp(3).toFloat(), 1f)
            maxHeight = dp(240)
        }
        notesScroll.addView(notesView)
        card.addView(notesScroll)

        // Inline download progress section (visible while downloading)
        val progressBox = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(14)
            }
        }
        val progressLabel = TextView(activity).apply {
            text = "Preparando download..."
            setTextColor(Color.parseColor("#B9B9B9"))
            textSize = 12f
            typeface = Typeface.MONOSPACE
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(6)
            }
        }
        val progressBar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            max = 100
            progressTintList = ColorStateList.valueOf(Color.WHITE)
            progressBackgroundTintList = ColorStateList.valueOf(Color.parseColor("#2E2E2E"))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(6)
            )
        }
        progressBox.addView(progressLabel)
        progressBox.addView(progressBar)
        card.addView(progressBox)

        // Primary CTA button
        val updateBtn = Button(activity).apply {
            text = "Atualizar agora"
            isAllCaps = false
            setTextColor(Color.parseColor("#0A0A0A"))
            textSize = 14.5f
            setTypeface(typeface, Typeface.BOLD)
            background = roundedBg(Color.WHITE, 999)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(46)
            )
        }
        card.addView(updateBtn)

        // Secondary dismiss button
        val laterBtn = Button(activity).apply {
            text = "Mais tarde"
            isAllCaps = false
            setTextColor(Color.parseColor("#8A8A8A"))
            textSize = 13.5f
            background = ColorDrawable(Color.TRANSPARENT)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(40)
            ).apply {
                topMargin = dp(4)
            }
            setOnClickListener { dialog.dismiss() }
        }
        card.addView(laterBtn)

        updateBtn.setOnClickListener {
            updateBtn.isEnabled = false
            updateBtn.alpha = 0.6f
            updateBtn.text = "Baixando..."
            laterBtn.visibility = View.GONE
            progressBox.visibility = View.VISIBLE
            dialog.setCancelable(false)

            downloadAndInstallApk(
                apkUrl = apkUrl,
                onProgress = { percent, downloadedBytes, totalBytes ->
                    activity.runOnUiThread {
                        if (totalBytes > 0) {
                            progressBar.isIndeterminate = false
                            progressBar.progress = percent
                            val dlMb = downloadedBytes / (1024.0 * 1024.0)
                            val totMb = totalBytes / (1024.0 * 1024.0)
                            progressLabel.text = String.format(
                                Locale.US,
                                "Baixando atualização... %d%% (%.1f / %.1f MB)",
                                percent,
                                dlMb,
                                totMb
                            )
                        } else {
                            progressBar.isIndeterminate = true
                            val dlMb = downloadedBytes / (1024.0 * 1024.0)
                            progressLabel.text = String.format(
                                Locale.US,
                                "Baixando atualização... %.1f MB",
                                dlMb
                            )
                        }
                    }
                },
                onDone = { apkFile ->
                    activity.runOnUiThread {
                        dialog.dismiss()
                        launchApkInstaller(apkFile)
                    }
                },
                onError = {
                    activity.runOnUiThread {
                        dialog.setCancelable(true)
                        updateBtn.isEnabled = true
                        updateBtn.alpha = 1f
                        updateBtn.text = "Tentar novamente"
                        laterBtn.visibility = View.VISIBLE
                        progressLabel.text = "Falha ao baixar. Verifique sua conexão."
                        progressBar.isIndeterminate = false
                        progressBar.progress = 0
                    }
                }
            )
        }

        val wrapper = LinearLayout(activity).apply {
            gravity = Gravity.CENTER
            setPadding(dp(18), dp(18), dp(18), dp(18))
            addView(
                card,
                LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            )
        }

        dialog.setContentView(wrapper)
        val width = (activity.resources.displayMetrics.widthPixels * 0.94).toInt()
        dialog.window?.setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT)
        activeDialog = dialog
        dialog.show()
    }

    private fun downloadAndApplyWebBundle(zipUrl: String, tag: String): Boolean {
        return try {
            val tmpDir = File(activity.filesDir, "web-override-tmp")
            val finalDir = File(activity.filesDir, "web-override")
            if (tmpDir.exists()) tmpDir.deleteRecursively()
            tmpDir.mkdirs()

            val req = Request.Builder()
                .url(zipUrl)
                .header("User-Agent", "DishyDroid-Android/$CURRENT_VERSION")
                .build()

            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return false
                val bodyStream = resp.body?.byteStream() ?: return false
                ZipInputStream(BufferedInputStream(bodyStream)).use { zis ->
                    var entry = zis.nextEntry
                    while (entry != null) {
                        val name = entry.name.removePrefix("/")
                        if (!name.contains("..")) {
                            val outFile = File(tmpDir, name)
                            if (entry.isDirectory) {
                                outFile.mkdirs()
                            } else {
                                outFile.parentFile?.mkdirs()
                                FileOutputStream(outFile).use { fos -> zis.copyTo(fos) }
                            }
                        }
                        zis.closeEntry()
                        entry = zis.nextEntry
                    }
                }
            }

            if (!File(tmpDir, "index.html").exists()) {
                tmpDir.deleteRecursively()
                return false
            }

            if (finalDir.exists()) finalDir.deleteRecursively()
            if (!tmpDir.renameTo(finalDir)) return false
            File(finalDir, ".ready").writeText(tag)
            prefs.edit().putString(KEY_WEB_TAG, tag).apply()
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun downloadAndInstallApk(
        apkUrl: String,
        onProgress: (percent: Int, downloaded: Long, total: Long) -> Unit,
        onDone: (File) -> Unit,
        onError: () -> Unit
    ) {
        Thread({
            try {
                val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val apkFile = File(updatesDir, "dishydroid-update.apk")
                val req = Request.Builder()
                    .url(apkUrl)
                    .header("User-Agent", "DishyDroid-Android/$CURRENT_VERSION")
                    .build()

                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) throw IllegalStateException("HTTP ${resp.code}")
                    val body = resp.body ?: throw IllegalStateException("Empty body")
                    val total = body.contentLength()
                    val input = body.byteStream()
                    FileOutputStream(apkFile).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        var downloaded = 0L
                        var lastReport = 0L
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            val now = System.currentTimeMillis()
                            if (now - lastReport >= 120 || (total > 0 && downloaded >= total)) {
                                lastReport = now
                                val pct = if (total > 0) ((downloaded * 100) / total).toInt().coerceIn(0, 100) else 0
                                onProgress(pct, downloaded, total)
                            }
                        }
                    }
                }

                onDone(apkFile)
            } catch (_: Exception) {
                onError()
            }
        }, "DishylinkApkDownload").start()
    }

    private fun launchApkInstaller(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            Toast.makeText(
                activity,
                "Permita instalar atualizações do DishyDroid e toque em Verificar novamente.",
                Toast.LENGTH_LONG
            ).show()
            val settingsIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}")
            )
            activity.startActivity(settingsIntent)
            return
        }

        val uri = FileProvider.getUriForFile(
            activity,
            "${activity.packageName}.fileprovider",
            apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(installIntent)
    }

    private fun isNewerVersion(remote: String, current: String): Boolean {
        val r = remote.split(".").mapNotNull { it.filter(Char::isDigit).toIntOrNull() }
        val c = current.split(".").mapNotNull { it.filter(Char::isDigit).toIntOrNull() }
        val maxLen = maxOf(r.size, c.size)
        for (i in 0 until maxLen) {
            val rv = r.getOrElse(i) { 0 }
            val cv = c.getOrElse(i) { 0 }
            if (rv != cv) return rv > cv
        }
        return false
    }
}
