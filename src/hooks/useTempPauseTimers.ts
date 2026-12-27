// Manages timed temporary device pauses (30m, 1h, 2h, until tomorrow) persisted
// in localStorage and automatically resumes devices when their timer expires.

import { useEffect } from "react";
import { setRouterClientPaused } from "../lib/routerClientUpdate";

const STORAGE_KEY = "dishydroid-temp-pauses";

export interface TempPauseEntry {
  clientId: number;
  resumeAtMs: number;
}

export function readTempPauses(): Record<number, number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<number, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const id = Number(k);
      const ms = Number(v);
      if (Number.isInteger(id) && Number.isFinite(ms)) out[id] = ms;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeTempPause(clientId: number, resumeAtMs: number | null): void {
  const map = readTempPauses();
  if (resumeAtMs === null) delete map[clientId];
  else map[clientId] = resumeAtMs;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {}
  window.dispatchEvent(new Event("dishydroid:temp-pauses"));
}

/** Background hook mounted in App.tsx that checks every 30s for expired timers
 *  and unpauses those devices automatically via the Starlink account. */
export function useTempPauseTimers(): void {
  useEffect(() => {
    const check = async () => {
      const map = readTempPauses();
      const now = Date.now();
      for (const [idStr, resumeAt] of Object.entries(map)) {
        if (resumeAt <= now) {
          const clientId = Number(idStr);
          try {
            await setRouterClientPaused(clientId, false);
            writeTempPause(clientId, null);
          } catch {
            // Will retry on the next 30s tick if offline
          }
        }
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 30_000);
    return () => window.clearInterval(timer);
  }, []);
}
