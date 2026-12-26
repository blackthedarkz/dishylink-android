// Initializes all Dishylink host bindings when running inside the Android APK.

import { setApiHost, setRecorderInProcess } from "@/lib/apiHost";
import { setCloudHost } from "@/lib/cloudHost";
import { setNotificationHost } from "@/lib/notifications";
import { setSelfDeviceHost } from "@/lib/selfDeviceHost";
import { setDishHost } from "@core/dishClient";
import type { NotificationState } from "@core/alertNotification";
import { androidBridge } from "./bridge";
import {
  androidCloudSignIn,
  androidCloudTransport,
  readStoredSelfDeviceId,
  writeStoredSelfDeviceId,
} from "./androidCloud";
import {
  androidApiTransport,
  recordAndroidSelfTraffic,
  startAndroidRecorder,
} from "./androidRecorder";

function parseNotificationState(raw: string): NotificationState {
  try {
    const parsed = JSON.parse(raw) as Partial<NotificationState>;
    return {
      wanted: typeof parsed.wanted === "boolean" ? parsed.wanted : false,
      deliverable: typeof parsed.deliverable === "boolean" ? parsed.deliverable : true,
      ...(parsed.reason ? { reason: parsed.reason } : {}),
    };
  } catch {
    return { wanted: false, deliverable: true };
  }
}

function setupBackHandler(): void {
  window.__dishylinkBack = () => {
    // 1. Close any open Radix Dialog / DetailsModal / Popover via Escape key
    const openDialog = document.querySelector(
      '[data-slot="details-modal"], [data-slot="dialog-content"], [role="dialog"]',
    );
    if (openDialog) {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }),
      );
      return true;
    }

    // 2. If a hash route is open (e.g. #satellite, #network, #settings), go back to dashboard
    if (window.location.hash && window.location.hash !== "#") {
      window.location.hash = "";
      return true;
    }

    return false;
  };
}

function syncThemeToAndroid(): void {
  const bridge = androidBridge();
  if (!bridge) return;
  const push = () => {
    const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    bridge.setTheme(theme);
  };
  push();
  const observer = new MutationObserver(push);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
}

export function initAndroidHost(): void {
  const bridge = androidBridge();
  if (!bridge) return;

  document.documentElement.dataset.host = "android";

  // Same-origin /dishy and /router paths are proxied natively by Kotlin to the
  // LAN dish (192.168.100.1:9201) and router (192.168.1.1:9001 or custom IP).
  setDishHost({ onBytes: recordAndroidSelfTraffic });

  // Recorded history runs in-process on IndexedDB.
  setApiHost({ transport: androidApiTransport });
  setRecorderInProcess(true);

  // Starlink Cloud account features + native WebView sign-in.
  setCloudHost({
    transport: androidCloudTransport,
    signIn: androidCloudSignIn,
  });

  // Self-device selection (supplementing automatic Wi-Fi IP detection via /api/whoami).
  setSelfDeviceHost({
    read: async () => readStoredSelfDeviceId(),
    write: async (clientId) => writeStoredSelfDeviceId(clientId),
    namingCorrectsUsage: true,
  });

  // Native Android OS notifications.
  const notificationListeners = new Set<(state: NotificationState) => void>();
  window.__dishylinkAndroidNotificationState = (json: string) => {
    const next = parseNotificationState(json);
    for (const listener of notificationListeners) listener(next);
  };
  setNotificationHost({
    notify: async (title, body) => {
      try {
        return JSON.parse(bridge.notify(title, body)) as { delivered: boolean; reason?: string };
      } catch {
        return { delivered: false };
      }
    },
    notificationState: async () => parseNotificationState(bridge.getNotificationState()),
    setNotificationsWanted: async (wanted) =>
      parseNotificationState(bridge.setNotificationsWanted(wanted)),
    onNotificationState: (listener) => {
      notificationListeners.add(listener);
      return () => {
        notificationListeners.delete(listener);
      };
    },
  });

  syncThemeToAndroid();
  setupBackHandler();

  const stopRecorder = startAndroidRecorder();
  window.addEventListener("pagehide", stopRecorder);
}
