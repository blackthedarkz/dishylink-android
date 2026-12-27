// Detects brand-new unknown devices joining the Starlink Wi-Fi network,
// posts a localized Android notification, and exposes a trust/dismiss action.

import { useCallback, useEffect, useState } from "react";
import i18n from "../i18n";
import type { WifiClientJson } from "@core/dishClient";
import { isClientDevice } from "../components/network/networkFormat";
import { androidBridge } from "../android/bridge";

const KNOWN_MACS_KEY = "dishydroid-known-macs";

function readKnownMacs(): Set<string> | null {
  try {
    const raw = localStorage.getItem(KNOWN_MACS_KEY);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((v): v is string => typeof v === "string")) : null;
  } catch {
    return null;
  }
}

function writeKnownMacs(set: Set<string>): void {
  try {
    localStorage.setItem(KNOWN_MACS_KEY, JSON.stringify([...set]));
  } catch {}
}

export function useUnknownDeviceAlert(clients: WifiClientJson[]) {
  const [unknownDevices, setUnknownDevices] = useState<WifiClientJson[]>([]);

  useEffect(() => {
    const active = clients.filter((c) => isClientDevice(c) && Boolean(c.macAddress));
    if (active.length === 0) return;

    const stored = readKnownMacs();
    // First ever scan: seed silently so existing household devices don't trigger alerts.
    if (stored === null) {
      const initial = new Set(active.map((c) => c.macAddress!.toUpperCase()));
      writeKnownMacs(initial);
      return;
    }

    const newlyFound = active.filter((c) => !stored.has(c.macAddress!.toUpperCase()));
    if (newlyFound.length === 0) return;

    setUnknownDevices((prev) => {
      const prevMacs = new Set(prev.map((d) => d.macAddress?.toUpperCase()));
      const additions = newlyFound.filter((d) => !prevMacs.has(d.macAddress!.toUpperCase()));
      if (additions.length === 0) return prev;
      for (const dev of additions) {
        const name = dev.givenName || dev.name || dev.macAddress || "Device";
        androidBridge()?.notify(
          i18n.t("toolkit.unknownDeviceTitle"),
          i18n.t("toolkit.unknownDeviceBody", { name, mac: dev.macAddress ?? "" }),
        );
      }
      return [...prev, ...additions];
    });
  }, [clients]);

  const trustDevice = useCallback((mac: string) => {
    const upper = mac.toUpperCase();
    const stored = readKnownMacs() ?? new Set<string>();
    stored.add(upper);
    writeKnownMacs(stored);
    setUnknownDevices((prev) => prev.filter((d) => d.macAddress?.toUpperCase() !== upper));
  }, []);

  return { unknownDevices, trustDevice };
}
