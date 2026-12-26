// Manages multi-antenna selection across the user's Starlink account while
// always defaulting to the locally connected Starlink Wi-Fi dish whenever
// one is reachable on the LAN.

import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeCloudSession } from "../lib/cloudHost";
import {
  fetchCloudServiceLines,
  selectCloudServiceLine,
  type CloudServiceLineSummary,
} from "../lib/starlinkCloud";

const STORAGE_KEY = "dishydroid-last-remote-line";

function readSavedLine(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveLine(serviceLineNumber: string | null): void {
  try {
    if (serviceLineNumber) localStorage.setItem(STORAGE_KEY, serviceLineNumber);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function dishShortLabel(
  line: Pick<CloudServiceLineSummary, "nickname" | "dishId" | "serviceLineNumber">,
): string {
  if (line.nickname?.trim()) return line.nickname.trim();
  if (line.dishId) {
    const tail = line.dishId.split("-").pop() ?? line.dishId;
    const hex = tail.slice(-6).toUpperCase();
    if (hex) return `STARLINK ${hex}`;
  }
  return line.serviceLineNumber;
}

export interface DishSelectorState {
  lines: CloudServiceLineSummary[];
  /** Currently active cloud line (for remote mode or account queries). */
  activeCloudLine: CloudServiceLineSummary | null;
  /** True when the user explicitly chose another account dish while on a local
   *  Starlink Wi-Fi, so the app should display the remote view for that dish. */
  remoteOverride: boolean;
  /** Monotonic counter bumped on every manual antenna switch so remote hooks refresh. */
  selectionVersion: number;
  switching: boolean;
  selectLocal: () => void;
  selectLine: (line: CloudServiceLineSummary) => Promise<void>;
}

export function useDishSelector(
  lanOnline: boolean,
  localDishId: string | undefined,
): DishSelectorState {
  const [lines, setLines] = useState<CloudServiceLineSummary[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [remoteOverride, setRemoteOverride] = useState(false);
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [sessionTick, setSessionTick] = useState(0);
  const syncedLocalRef = useRef<string | null>(null);
  const restoredSavedRef = useRef(false);

  const lineKey = (line: CloudServiceLineSummary) =>
    `${line.serviceLineNumber}::${line.dishId ?? ""}`;

  useEffect(() => subscribeCloudSession(() => setSessionTick((n) => n + 1)), []);

  // Load all service lines / antennas from the connected Starlink account.
  useEffect(() => {
    let disposed = false;
    fetchCloudServiceLines(AbortSignal.timeout(12_000))
      .then((res) => {
        if (disposed) return;
        const list = res.lines ?? [];
        setLines(list);
        if (list.length === 0) return;

        // If a line is already selected on the handler, reflect it.
        if (res.selectedServiceLine) {
          const match = list.find(
            (l) =>
              l.serviceLineNumber === res.selectedServiceLine &&
              (!res.selectedDishId || l.dishId === res.selectedDishId),
          );
          if (match) {
            setActiveKey(lineKey(match));
            return;
          }
        }

        // Away from LAN on initial load: restore last manually picked remote line.
        if (!lanOnline && !restoredSavedRef.current) {
          restoredSavedRef.current = true;
          const saved = readSavedLine();
          const savedMatch = saved
            ? list.find((l) => l.serviceLineNumber === saved)
            : undefined;
          const initial = savedMatch ?? list.find((l) => l.active !== false) ?? list[0];
          setActiveKey(lineKey(initial));
          if (savedMatch && savedMatch !== list[0]) {
            void selectCloudServiceLine({
              serviceLineNumber: savedMatch.serviceLineNumber,
              dishId: savedMatch.dishId ?? null,
              routerId: savedMatch.routerId ?? null,
            }).catch(() => {});
          }
          return;
        }

        const first = list.find((l) => l.active !== false) ?? list[0];
        setActiveKey((prev) => prev ?? lineKey(first));
      })
      .catch(() => {
        if (!disposed) setLines([]);
      });
    return () => {
      disposed = true;
    };
  }, [sessionTick, lanOnline]);

  // When connected to a local Starlink Wi-Fi and NOT manually overriding to
  // another account antenna, automatically align the cloud target with the
  // local dish so Billing / Cloud Settings match the Wi-Fi we are on.
  useEffect(() => {
    if (!lanOnline || remoteOverride || !localDishId || lines.length === 0) return;
    if (syncedLocalRef.current === localDishId) return;
    const match = lines.find((l) => l.dishId === localDishId);
    if (!match) return;
    syncedLocalRef.current = localDishId;
    setActiveKey(lineKey(match));
    void selectCloudServiceLine({
      serviceLineNumber: match.serviceLineNumber,
      dishId: match.dishId ?? null,
      routerId: match.routerId ?? null,
    }).catch(() => {});
  }, [lanOnline, remoteOverride, localDishId, lines]);

  const activeCloudLine =
    lines.find((l) => lineKey(l) === activeKey) ?? lines[0] ?? null;

  const selectLocal = useCallback(() => {
    setRemoteOverride(false);
    syncedLocalRef.current = null;
    if (localDishId) {
      const match = lines.find((l) => l.dishId === localDishId);
      if (match) {
        setActiveKey(lineKey(match));
        void selectCloudServiceLine({
          serviceLineNumber: match.serviceLineNumber,
          dishId: match.dishId ?? null,
          routerId: match.routerId ?? null,
        }).catch(() => {});
      }
    }
  }, [localDishId, lines]);

  const selectLine = useCallback(
    async (line: CloudServiceLineSummary) => {
      // If user clicked the exact dish they are already locally connected to,
      // return seamlessly to live local Wi-Fi mode.
      if (lanOnline && localDishId && line.dishId === localDishId) {
        selectLocal();
        return;
      }
      setSwitching(true);
      try {
        await selectCloudServiceLine({
          serviceLineNumber: line.serviceLineNumber,
          dishId: line.dishId ?? null,
          routerId: line.routerId ?? null,
        });
        setActiveKey(lineKey(line));
        saveLine(line.serviceLineNumber);
        setRemoteOverride(lanOnline);
        setSelectionVersion((v) => v + 1);
      } finally {
        setSwitching(false);
      }
    },
    [lanOnline, localDishId, selectLocal],
  );

  return {
    lines,
    activeCloudLine,
    remoteOverride,
    selectionVersion,
    switching,
    selectLocal,
    selectLine,
  };
}
