// Polls live dish status & obstruction map through the Starlink Cloud gateway
// while the user is away from the local Starlink LAN with a connected account.

import { useCallback, useEffect, useRef, useState } from "react";
import type { DishObstructionMapJson, DishStatusJson } from "@core/dishClient";
import {
  fetchCloudDishObstructionMap,
  fetchCloudDishStatus,
  fetchCloudRouterClients,
} from "../lib/starlinkCloud";
import { isClientDevice } from "../components/network/networkFormat";

const REMOTE_STATUS_POLL_MS = 15_000;

export interface CloudRemoteDish {
  status: DishStatusJson | null;
  obstructionMap: DishObstructionMapJson | null;
  clientCount: number | null;
  lastUpdatedMs: number | null;
  refreshing: boolean;
  refresh: () => void;
}

export function useCloudRemoteDish(active: boolean, selectionVersion = 0): CloudRemoteDish {
  const [status, setStatus] = useState<DishStatusJson | null>(null);
  const [obstructionMap, setObstructionMap] = useState<DishObstructionMapJson | null>(null);
  const [clientCount, setClientCount] = useState<number | null>(null);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const inFlightRef = useRef(false);
  const disposedRef = useRef(false);

  const pollNow = useCallback(async (includeObstruction: boolean) => {
    if (inFlightRef.current || document.visibilityState === "hidden") return;
    inFlightRef.current = true;
    setRefreshing(true);
    try {
      const [nextStatus, nextClients, nextObstruction] = await Promise.all([
        fetchCloudDishStatus(AbortSignal.timeout(12_000)).catch(() => null),
        fetchCloudRouterClients(AbortSignal.timeout(12_000)).catch(() => null),
        includeObstruction
          ? fetchCloudDishObstructionMap(AbortSignal.timeout(12_000)).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (disposedRef.current) return;
      if (nextStatus) {
        setStatus(nextStatus);
        setLastUpdatedMs(Date.now());
      }
      if (nextClients) {
        setClientCount(nextClients.filter(isClientDevice).length);
        setLastUpdatedMs(Date.now());
      }
      if (nextObstruction) {
        setObstructionMap(nextObstruction);
      }
    } finally {
      inFlightRef.current = false;
      if (!disposedRef.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    disposedRef.current = false;
    setStatus(null);
    setObstructionMap(null);
    setClientCount(null);
    setLastUpdatedMs(null);
    if (!active) {
      setRefreshing(false);
      return;
    }

    inFlightRef.current = false;
    void pollNow(true);
    const timerId = window.setInterval(() => {
      void pollNow(false);
    }, REMOTE_STATUS_POLL_MS);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void pollNow(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("dishydroid:resume", onVisibility);

    return () => {
      disposedRef.current = true;
      window.clearInterval(timerId);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("dishydroid:resume", onVisibility);
    };
  }, [active, selectionVersion, pollNow]);

  const refresh = useCallback(() => {
    if (!active) return;
    void pollNow(true);
  }, [active, pollNow]);

  return { status, obstructionMap, clientCount, lastUpdatedMs, refreshing, refresh };
}
