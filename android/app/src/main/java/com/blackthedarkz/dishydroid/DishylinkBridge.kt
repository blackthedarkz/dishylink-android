package com.blackthedarkz.dishydroid

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.webkit.JavascriptInterface
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.concurrent.atomic.AtomicInteger

/**
 * JavaScript bridge exposed to the Dishylink WebView as `window.dishylinkAndroid`.
 */
class DishylinkBridge(private val activity: MainActivity) {

    companion object {
        private const val PREFS_NAME = "dishylink_prefs"
        private const val KEY_CLOUD_COOKIE = "starlink_cloud_cookie"
        private const val KEY_NOTIF_WANTED = "notifications_wanted"
        const val NOTIF_CHANNEL_ID = "dishylink_alerts"
    }

    private val prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val notificationId = AtomicInteger(1000)

    init {
        ensureNotificationChannel()
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                NOTIF_CHANNEL_ID,
                "DishyDroid Alerts",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Starlink outage, thermal, and data-limit alerts"
            }
            manager.createNotificationChannel(channel)
        }
    }

    fun hasNotificationPermission(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return false
        }
        return NotificationManagerCompat.from(activity).areNotificationsEnabled()
    }

    fun buildNotificationStateJson(): String {
        val wanted = prefs.getBoolean(KEY_NOTIF_WANTED, false)
        val deliverable = hasNotificationPermission()
        val obj = JSONObject()
            .put("wanted", wanted)
            .put("deliverable", deliverable)
        if (!deliverable) {
            obj.put("reason", "Notification permission not granted in Android Settings")
        }
        return obj.toString()
    }

    @JavascriptInterface
    fun getSelfIp(): String {
        return try {
            var fallback: String? = null
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return ""
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback || iface.isVirtual) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (iface.name.startsWith("wlan", ignoreCase = true)) {
                            return ip
                        }
                        if (fallback == null) fallback = ip
                    }
                }
            }
            fallback ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    @JavascriptInterface
    fun readCloudCookie(): String {
        return prefs.getString(KEY_CLOUD_COOKIE, "") ?: ""
    }

    @JavascriptInterface
    fun writeCloudCookie(cookie: String) {
        prefs.edit().putString(KEY_CLOUD_COOKIE, cookie).apply()
    }

    @JavascriptInterface
    fun clearCloudCookie() {
        prefs.edit().remove(KEY_CLOUD_COOKIE).apply()
    }

    @JavascriptInterface
    fun startStarlinkSignIn() {
        activity.runOnUiThread {
            activity.openStarlinkSignInDialog()
        }
    }

    @JavascriptInterface
    fun getNotificationState(): String {
        return buildNotificationStateJson()
    }

    @JavascriptInterface
    fun setNotificationsWanted(wanted: Boolean): String {
        prefs.edit().putBoolean(KEY_NOTIF_WANTED, wanted).apply()
        if (wanted && !hasNotificationPermission()) {
            activity.runOnUiThread {
                activity.requestNotificationPermission()
            }
        }
        return buildNotificationStateJson()
    }

    @JavascriptInterface
    fun notify(title: String, body: String): String {
        if (!hasNotificationPermission()) {
            return JSONObject()
                .put("delivered", false)
                .put("reason", "Notification permission not granted")
                .toString()
        }
        return try {
            val intent = Intent(activity, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingIntent = PendingIntent.getActivity(
                activity,
                0,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notification = NotificationCompat.Builder(activity, NOTIF_CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .build()

            NotificationManagerCompat.from(activity)
                .notify(notificationId.incrementAndGet(), notification)
            JSONObject().put("delivered", true).toString()
        } catch (e: SecurityException) {
            JSONObject()
                .put("delivered", false)
                .put("reason", e.message ?: "Permission denied")
                .toString()
        }
    }

    @JavascriptInterface
    fun setTheme(theme: String) {
        activity.runOnUiThread {
            activity.applySystemBarTheme(theme == "light")
        }
    }

    @JavascriptInterface
    fun openExternalUrl(url: String) {
        activity.runOnUiThread {
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                activity.startActivity(intent)
            } catch (_: Exception) {
            }
        }
    }

    @JavascriptInterface
    fun isSelfUpdateEnabled(): Boolean = BuildConfig.ENABLE_SELF_UPDATE

    @JavascriptInterface
    fun checkForUpdates() {
        if (BuildConfig.ENABLE_SELF_UPDATE) {
            activity.triggerManualUpdateCheck()
        }
    }

    @JavascriptInterface
    fun isOfflineWatchdogEnabled(): Boolean {
        return OfflineWatchdogWorker.isEnabled(activity.applicationContext)
    }

    @JavascriptInterface
    fun setOfflineWatchdogEnabled(enabled: Boolean) {
        OfflineWatchdogWorker.setEnabled(activity.applicationContext, enabled)
        if (enabled && !hasNotificationPermission()) {
            activity.runOnUiThread {
                activity.requestNotificationPermission()
            }
        }
    }
}
