// Typed bridge to the native Android WebView host (DishylinkBridge in Kotlin).
// Present only when running inside the Dishylink Android APK.

export interface AndroidNotificationStateJson {
  wanted: boolean;
  deliverable: boolean;
  reason?: string;
}

export interface AndroidBridge {
  /** Returns the phone's current Wi-Fi IPv4 address (empty string if unavailable). */
  getSelfIp(): string;
  /** Returns the stored Starlink cloud session cookie (empty string if none). */
  readCloudCookie(): string;
  /** Persists the Starlink cloud session cookie in Android SharedPreferences. */
  writeCloudCookie(cookie: string): void;
  /** Clears the stored Starlink cloud session cookie. */
  clearCloudCookie(): void;
  /** Opens a native Android WebView sheet to sign into starlink.com; resolves via callback. */
  startStarlinkSignIn(): void;
  /** Returns JSON-encoded AndroidNotificationStateJson. */
  getNotificationState(): string;
  /** Updates whether notifications are wanted and requests runtime permission if needed. */
  setNotificationsWanted(wanted: boolean): string;
  /** Posts a native Android notification; returns JSON `{ delivered, reason? }`. */
  notify(title: string, body: string): string;
  /** Syncs Android status bar & navigation bar appearance with the app theme ("dark" | "light"). */
  setTheme(theme: string): void;
  /** Opens an external URL in the device's default browser. */
  openExternalUrl(url: string): void;
  /** Returns false on F-Droid builds where updates are managed by F-Droid. */
  isSelfUpdateEnabled?: () => boolean;
  /** Manually checks GitHub Releases for a newer version. */
  checkForUpdates?: () => void;
  /** Returns true if the background offline watchdog worker is enabled. */
  isOfflineWatchdogEnabled?: () => boolean;
  /** Enables or disables the background offline watchdog worker. */
  setOfflineWatchdogEnabled?: (enabled: boolean) => void;
}

declare global {
  interface Window {
    dishylinkAndroid?: AndroidBridge;
    __dishylinkAndroidSignInResult?: (ok: boolean, message?: string) => void;
    __dishylinkAndroidNotificationState?: (json: string) => void;
    __dishylinkBack?: () => boolean;
  }
}

export function androidBridge(): AndroidBridge | null {
  return window.dishylinkAndroid ?? null;
}
