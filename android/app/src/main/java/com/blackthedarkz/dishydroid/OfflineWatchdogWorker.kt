package com.blackthedarkz.dishydroid

import android.Manifest
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Periodic background watchdog (native Android JobScheduler, every 15 min)
 * that checks the user's Starlink account telemetry in the background and
 * alerts if the dish goes offline or comes back online.
 */
class OfflineWatchdogWorker : JobService() {

    companion object {
        private const val JOB_ID = 4201
        private const val PREFS_NAME = "dishylink_prefs"
        private const val KEY_CLOUD_COOKIE = "starlink_cloud_cookie"
        private const val KEY_WATCHDOG_ENABLED = "offline_watchdog_enabled"
        private const val KEY_WAS_OFFLINE = "offline_watchdog_was_offline"
        private const val NOTIF_ID = 4201
        private const val STALE_THRESHOLD_MS = 12 * 60 * 1000L
        private const val INTERVAL_MS = 15 * 60 * 1000L

        fun isEnabled(context: Context): Boolean {
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_WATCHDOG_ENABLED, false)
        }

        fun setEnabled(context: Context, enabled: Boolean) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_WATCHDOG_ENABLED, enabled)
                .apply()

            val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler
                ?: return
            if (enabled) {
                val component = ComponentName(context, OfflineWatchdogWorker::class.java)
                val info = JobInfo.Builder(JOB_ID, component)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(INTERVAL_MS)
                    .build()
                scheduler.schedule(info)
            } else {
                scheduler.cancel(JOB_ID)
            }
        }
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    override fun onStartJob(params: JobParameters?): Boolean {
        executor.execute {
            try {
                runCheck()
            } catch (_: Exception) {
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean {
        return false
    }

    private fun runCheck() {
        val prefs = applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_WATCHDOG_ENABLED, false)) return
        val cookie = prefs.getString(KEY_CLOUD_COOKIE, "")?.trim().orEmpty()
        if (cookie.isEmpty()) return

        val dishOnline = checkPrimaryDishOnline(cookie) ?: return
        val wasOffline = prefs.getBoolean(KEY_WAS_OFFLINE, false)
        if (!dishOnline && !wasOffline) {
            prefs.edit().putBoolean(KEY_WAS_OFFLINE, true).apply()
            postLocalizedNotification(isBackOnline = false)
        } else if (dishOnline && wasOffline) {
            prefs.edit().putBoolean(KEY_WAS_OFFLINE, false).apply()
            postLocalizedNotification(isBackOnline = true)
        }
    }

    private fun checkPrimaryDishOnline(cookie: String): Boolean? {
        val userReq = Request.Builder()
            .url("https://api.starlink.com/auth-rp/auth/user")
            .header("Cookie", cookie)
            .header("Accept", "application/json")
            .header("X-Requested-With", "XMLHttpRequest")
            .build()
        val accountNumber = client.newCall(userReq).execute().use { resp ->
            if (!resp.isSuccessful) return null
            val body = resp.body?.string().orEmpty()
            val json = JSONObject(body)
            json.optString("accountNumber").takeIf { it.isNotBlank() }
                ?: json.optJSONObject("account")?.optString("accountNumber")?.takeIf { it.isNotBlank() }
        } ?: return null

        val linesReq = Request.Builder()
            .url("https://starlink.com/api/webagg/v2/accounts/service-lines?accountNumber=$accountNumber&limit=10")
            .header("Cookie", cookie)
            .header("Accept", "application/json")
            .build()
        val dishId = client.newCall(linesReq).execute().use { resp ->
            if (!resp.isSuccessful) return null
            val root = JSONObject(resp.body?.string().orEmpty())
            val results = root.optJSONObject("content")?.optJSONArray("results") ?: return null
            var foundId: String? = null
            for (i in 0 until results.length()) {
                val line = results.optJSONObject(i) ?: continue
                val terminals = line.optJSONArray("userTerminals") ?: continue
                for (j in 0 until terminals.length()) {
                    val ut = terminals.optJSONObject(j) ?: continue
                    val id = ut.optString("userTerminalId")
                    if (id.isNotBlank()) {
                        foundId = if (id.startsWith("ut")) id else "ut$id"
                        if (ut.optBoolean("active", true)) break
                    }
                }
                if (foundId != null) break
            }
            foundId
        } ?: return null

        val payload = JSONObject()
            .put("deviceIds", JSONArray().put(dishId))
            .toString()
            .toRequestBody("application/json".toMediaType())
        val telReq = Request.Builder()
            .url("https://starlink.com/api/device-data/cache/v1/telemetry")
            .header("Cookie", cookie)
            .header("Accept", "application/json")
            .post(payload)
            .build()

        return client.newCall(telReq).execute().use { resp ->
            if (!resp.isSuccessful) return null
            val root = JSONObject(resp.body?.string().orEmpty())
            val values = root.optJSONObject("data")?.optJSONArray("values")
            if (values == null || values.length() == 0) return false
            val row = values.optJSONArray(0) ?: return false
            val columns = root.optJSONObject("data")?.optJSONObject("columnNamesByDeviceType")?.optJSONArray("u")
            var tsIdx = -1
            if (columns != null) {
                for (i in 0 until columns.length()) {
                    if (columns.optString(i) == "UtcTimestampNs") {
                        tsIdx = i
                        break
                    }
                }
            }
            if (tsIdx < 0 || tsIdx >= row.length()) return true
            val tsNs = row.optLong(tsIdx, 0L)
            if (tsNs <= 0L) return false
            val ageMs = System.currentTimeMillis() - (tsNs / 1_000_000L)
            ageMs <= STALE_THRESHOLD_MS
        }
    }

    private fun postLocalizedNotification(isBackOnline: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                applicationContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }
        if (!NotificationManagerCompat.from(applicationContext).areNotificationsEnabled()) return

        val lang = Locale.getDefault().language.lowercase(Locale.ROOT)
        val (title, body) = when (lang) {
            "pt" -> if (isBackOnline) {
                "Starlink voltou online" to "Sua antena Starlink está respondendo novamente."
            } else {
                "Starlink offline" to "Sua antena Starlink parou de enviar telemetria. Verifique energia ou cabos."
            }
            "es" -> if (isBackOnline) {
                "Starlink volvió en línea" to "Tu antena Starlink está respondiendo nuevamente."
            } else {
                "Starlink sin conexión" to "Tu antena Starlink dejó de enviar telemetría. Revisa la energía o los cables."
            }
            "fr" -> if (isBackOnline) {
                "Starlink de retour en ligne" to "Votre antenne Starlink répond à nouveau."
            } else {
                "Starlink hors ligne" to "Votre antenne Starlink n'envoie plus de télémétrie. Vérifiez l'alimentation ou les câbles."
            }
            "de" -> if (isBackOnline) {
                "Starlink wieder online" to "Deine Starlink-Antenne antwortet wieder."
            } else {
                "Starlink offline" to "Deine Starlink-Antenne sendet keine Telemetrie mehr. Prüfe Stromversorgung oder Kabel."
            }
            else -> if (isBackOnline) {
                "Starlink is back online" to "Your Starlink dish is reporting telemetry again."
            } else {
                "Starlink appears offline" to "Your Starlink dish stopped reporting telemetry. Check power or cables."
            }
        }

        val intent = Intent(applicationContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            applicationContext,
            NOTIF_ID,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(applicationContext, DishylinkBridge.NOTIF_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        try {
            NotificationManagerCompat.from(applicationContext).notify(NOTIF_ID, notification)
        } catch (_: SecurityException) {
        }
    }
}
