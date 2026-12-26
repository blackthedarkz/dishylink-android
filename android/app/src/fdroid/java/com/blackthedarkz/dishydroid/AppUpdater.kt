package com.blackthedarkz.dishydroid

/**
 * F-Droid distribution stub for AppUpdater.
 *
 * Updates for the F-Droid flavor are delivered exclusively through F-Droid;
 * no self-updater network requests, APK downloads, or remote JS bundles are
 * performed in this flavor.
 */
class AppUpdater(
    @Suppress("UNUSED_PARAMETER") private val activity: MainActivity,
    @Suppress("UNUSED_PARAMETER") private val onWebBundleUpdated: () -> Unit
) {
    companion object {
        const val CURRENT_VERSION = "0.8"
    }

    fun checkInBackground() {
        // Managed by F-Droid.
    }

    fun checkManually() {
        // Managed by F-Droid.
    }
}
