// Compact Dashboard card showing the Top 3 devices consuming bandwidth right
// now, with 1-tap Pause / Resume or drill-in to the Network panel.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIcon, PauseIcon, PlayIcon } from "lucide-react";
import type { WifiClientJson } from "@core/dishClient";
import type { ThroughputRates } from "@core/throughputTracker";
import {
  clientEntryKey,
  displayName,
  isClientDevice,
  liveThroughputMbps,
} from "../network/networkFormat";
import { setRouterClientPaused } from "../../lib/routerClientUpdate";

interface TopConsumersCardProps {
  clients: WifiClientJson[];
  rates: Map<string, ThroughputRates>;
  onOpenDevice: (entryKey: string) => void;
}

export function TopConsumersCard({ clients, rates, onOpenDevice }: TopConsumersCardProps) {
  const { t } = useTranslation();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [pausedOverride, setPausedOverride] = useState<Record<number, boolean>>({});

  const ranked = clients
    .filter(isClientDevice)
    .map((c) => ({ client: c, mbps: liveThroughputMbps(c, rates) }))
    .filter((item) => item.mbps >= 0.1 || item.client.blocked)
    .sort((a, b) => b.mbps - a.mbps)
    .slice(0, 3);

  if (ranked.length === 0) return null;

  const togglePause = async (client: WifiClientJson, currentlyPaused: boolean) => {
    if (client.clientId == null) return;
    setBusyId(client.clientId);
    try {
      await setRouterClientPaused(client.clientId, !currentlyPaused);
      setPausedOverride((prev) => ({ ...prev, [client.clientId!]: !currentlyPaused }));
    } catch {
      // If account not connected or self-pause refused, open device detail so user sees why
      const key = clientEntryKey(client);
      if (key) onOpenDevice(key);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className='rounded-2xl border border-border/80 bg-card p-3.5 sm:p-4'>
      <div className='mb-2.5 flex items-center gap-2'>
        <ActivityIcon className='size-4 text-sky-400' />
        <h2 className='text-[12.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground'>
          {t("toolkit.topConsumersTitle")}
        </h2>
      </div>
      <div className='flex flex-col gap-2'>
        {ranked.map(({ client, mbps }, idx) => {
          const id = client.clientId;
          const entryKey = clientEntryKey(client);
          const isPaused =
            id != null && id in pausedOverride ? pausedOverride[id] : Boolean(client.blocked);
          const name = displayName(client, t);
          return (
            <div
              key={entryKey ?? idx}
              className='flex items-center justify-between gap-2.5 rounded-xl border border-border/60 bg-secondary/35 px-3 py-2'
            >
              <button
                type='button'
                onClick={() => entryKey && onOpenDevice(entryKey)}
                className='min-w-0 flex-1 text-left cursor-pointer'
              >
                <div className='truncate text-[13px] font-semibold text-foreground'>{name}</div>
                <div className='font-mono text-[11.5px] tabular-nums text-muted-foreground'>
                  {isPaused ? t("toolkit.paused") : `${mbps.toFixed(1)} Mbps`}
                </div>
              </button>
              {id != null && (
                <button
                  type='button'
                  disabled={busyId === id}
                  onClick={() => void togglePause(client, isPaused)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    isPaused
                      ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                      : "border-border bg-background/70 text-foreground hover:border-amber-500/40 hover:text-amber-300"
                  }`}
                >
                  {isPaused ? (
                    <>
                      <PlayIcon className='size-3' />
                      {t("toolkit.unpauseNow")}
                    </>
                  ) : (
                    <>
                      <PauseIcon className='size-3' />
                      {t("toolkit.pauseNow")}
                    </>
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
