// One-tap "Why is it slow?" diagnostic modal: checks obstruction, latency,
// Ethernet cable speed, power/heater draw, and top bandwidth consumer, plus
// lets the user copy a clean technical report for Starlink Support.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2Icon, AlertTriangleIcon, ClipboardCopyIcon, CheckIcon } from "lucide-react";
import type { DishStatusJson } from "@core/dishClient";
import { readRouterLatencyMs, type OutageEvent } from "@core/telemetry";
import { DetailsModal } from "../ui/details-modal";
import { copySupportReport } from "../../lib/supportReport";

interface QuickDiagnosticsModalProps {
  status: DishStatusJson | null;
  livePowerW?: number;
  recentPingSuccessPercent?: number;
  outageEvents?: OutageEvent[];
  topConsumer?: { name: string; mbps: number } | null;
  onClose: () => void;
}

interface DiagCheck {
  id: string;
  ok: boolean;
  text: string;
}

export function QuickDiagnosticsModal({
  status,
  livePowerW,
  recentPingSuccessPercent,
  outageEvents = [],
  topConsumer = null,
  onClose,
}: QuickDiagnosticsModalProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const checks: DiagCheck[] = [];
  const alerts = (status?.alerts ?? {}) as Record<string, boolean | undefined>;

  // 1. Obstruction check
  const obsPct = (status?.obstructionStats?.fractionObstructed ?? 0) * 100;
  checks.push({
    id: "obs",
    ok: obsPct < 2.0,
    text:
      obsPct >= 2.0
        ? t("toolkit.diagObstructionHigh", { pct: obsPct.toFixed(2) })
        : t("toolkit.diagObstructionOk", { pct: obsPct.toFixed(2) }),
  });

  // 2. Latency check
  const lat = readRouterLatencyMs(status?.popPingLatencyMs);
  if (lat != null) {
    checks.push({
      id: "lat",
      ok: lat < 70,
      text:
        lat >= 70
          ? t("toolkit.diagLatencyHigh", { ms: lat.toFixed(0) })
          : t("toolkit.diagLatencyOk", { ms: lat.toFixed(0) }),
    });
  }

  // 3. Cable / Ethernet health check
  const slowEth = Boolean(alerts.slowEthernetSpeeds);
  checks.push({
    id: "eth",
    ok: !slowEth,
    text: slowEth ? t("toolkit.diagCableBad") : t("toolkit.diagCableOk"),
  });

  // 4. Heater / high power check
  if (livePowerW != null && livePowerW >= 95) {
    checks.push({
      id: "heater",
      ok: false,
      text: t("toolkit.diagHeaterHigh", { watts: livePowerW.toFixed(0) }),
    });
  }

  // 5. Bandwidth saturation check
  if (topConsumer && topConsumer.mbps >= 25) {
    checks.push({
      id: "hog",
      ok: false,
      text: t("toolkit.diagTopHog", {
        name: topConsumer.name,
        mbps: topConsumer.mbps.toFixed(1),
      }),
    });
  }

  const problemCount = checks.filter((c) => !c.ok).length;

  const handleCopy = async () => {
    const ok = await copySupportReport({
      status,
      livePowerW,
      recentPingSuccessPercent,
      outageEvents,
      t,
    });
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <DetailsModal title={t("toolkit.diagTitle")} onClose={onClose}>
      <div className='flex flex-col gap-3.5 pb-2'>
        <div
          className={`rounded-xl border p-3.5 text-[13.5px] font-semibold ${
            problemCount === 0
              ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
              : "border-amber-500/30 bg-amber-500/10 text-amber-200"
          }`}
        >
          {problemCount === 0
            ? t("toolkit.diagSummaryGood")
            : t("toolkit.diagSummaryWarn", { count: problemCount })}
        </div>

        <div className='flex flex-col gap-2'>
          {checks.map((c) => (
            <div
              key={c.id}
              className='flex items-start gap-2.5 rounded-xl border border-border/70 bg-secondary/35 p-3 text-[13px]'
            >
              {c.ok ? (
                <CheckCircle2Icon className='mt-0.5 size-4 flex-none text-emerald-400' />
              ) : (
                <AlertTriangleIcon className='mt-0.5 size-4 flex-none text-amber-400' />
              )}
              <span className='text-foreground leading-snug'>{c.text}</span>
            </div>
          ))}
        </div>

        <button
          type='button'
          onClick={() => void handleCopy()}
          className='mt-1 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-secondary/70 px-4 py-2.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-secondary cursor-pointer'
        >
          {copied ? (
            <>
              <CheckIcon className='size-4 text-emerald-400' />
              {t("toolkit.diagReportCopied")}
            </>
          ) : (
            <>
              <ClipboardCopyIcon className='size-4 text-sky-400' />
              {t("toolkit.diagSupportReport")}
            </>
          )}
        </button>
      </div>
    </DetailsModal>
  );
}
