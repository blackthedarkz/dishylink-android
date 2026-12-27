// Quick timed-pause pills (30m, 1h, 2h, until tomorrow) for DeviceDetail.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TimerIcon, XIcon } from "lucide-react";
import { setRouterClientPaused } from "../../lib/routerClientUpdate";
import { readTempPauses, writeTempPause } from "../../hooks/useTempPauseTimers";

function msUntilTomorrowMorning(): number {
  const next = new Date();
  next.setDate(next.getDate() + 1);
  next.setHours(8, 0, 0, 0);
  return Math.max(30 * 60_000, next.getTime() - Date.now());
}

function formatRemaining(ms: number): string {
  const totalMin = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

export function TempPauseControl({
  clientId,
  disabled,
}: {
  clientId: number;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [resumeAtMs, setResumeAtMs] = useState<number | null>(
    () => readTempPauses()[clientId] ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const sync = () => setResumeAtMs(readTempPauses()[clientId] ?? null);
    window.addEventListener("dishydroid:temp-pauses", sync);
    const tick = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => {
      window.removeEventListener("dishydroid:temp-pauses", sync);
      window.clearInterval(tick);
    };
  }, [clientId]);

  const schedule = async (durationMs: number) => {
    setBusy(true);
    try {
      await setRouterClientPaused(clientId, true);
      const target = Date.now() + durationMs;
      writeTempPause(clientId, target);
      setResumeAtMs(target);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await setRouterClientPaused(clientId, false);
      writeTempPause(clientId, null);
      setResumeAtMs(null);
    } finally {
      setBusy(false);
    }
  };

  const active = resumeAtMs !== null && resumeAtMs > nowMs;

  return (
    <div className='mt-2.5 rounded-xl border border-border/70 bg-secondary/35 p-3'>
      <div className='mb-2 flex items-center justify-between gap-2'>
        <span className='inline-flex items-center gap-1.5 text-[12px] font-semibold text-foreground'>
          <TimerIcon className='size-3.5 text-sky-400' />
          {t("toolkit.tempPauseTitle")}
        </span>
        {active && (
          <button
            type='button'
            disabled={busy}
            onClick={() => void cancel()}
            className='inline-flex items-center gap-1 text-[11.5px] font-semibold text-amber-300 hover:underline cursor-pointer disabled:opacity-50'
          >
            <XIcon className='size-3' />
            {t("toolkit.tempPauseCancel")}
          </button>
        )}
      </div>

      {active ? (
        <div className='text-[12px] text-sky-300'>
          {t("toolkit.tempPauseActive", { remaining: formatRemaining(resumeAtMs - nowMs) })}
        </div>
      ) : (
        <div className='flex flex-wrap gap-1.5'>
          {[
            { label: t("toolkit.tempPause30m"), ms: 30 * 60_000 },
            { label: t("toolkit.tempPause1h"), ms: 60 * 60_000 },
            { label: t("toolkit.tempPause2h"), ms: 2 * 60 * 60_000 },
            { label: t("toolkit.tempPauseTomorrow"), ms: msUntilTomorrowMorning() },
          ].map((opt) => (
            <button
              key={opt.label}
              type='button'
              disabled={disabled || busy}
              onClick={() => void schedule(opt.ms)}
              className='rounded-lg border border-border bg-background/70 px-2.5 py-1 text-[11.5px] font-semibold text-foreground transition-colors hover:border-sky-500/40 hover:text-sky-300 disabled:opacity-50 cursor-pointer'
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
