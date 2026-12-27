// Generates a clean, plain-text technical summary ready to paste into a
// Starlink Support ticket (localized via i18next).

import type { TFunction } from "i18next";
import type { DishStatusJson } from "@core/dishClient";
import { readRouterLatencyMs, type OutageEvent } from "@core/telemetry";
import { formatUptime } from "./format";

export interface SupportReportInput {
  status: DishStatusJson | null;
  livePowerW?: number;
  recentPingSuccessPercent?: number;
  outageEvents?: OutageEvent[];
  t: TFunction;
}

export function buildStarlinkSupportReport({
  status,
  livePowerW,
  recentPingSuccessPercent,
  outageEvents = [],
  t,
}: SupportReportInput): string {
  const now = new Date().toISOString();
  const info = status?.deviceInfo;
  const alerts = (status?.alerts ?? {}) as Record<string, boolean | undefined>;
  const activeAlerts = Object.entries(alerts)
    .filter(([, v]) => v === true)
    .map(([k]) => k);

  const latencyMs = readRouterLatencyMs(status?.popPingLatencyMs);
  const obstructionPct =
    status?.obstructionStats?.fractionObstructed != null
      ? `${(status.obstructionStats.fractionObstructed * 100).toFixed(2)}%`
      : "—";
  const uptime =
    status?.deviceState?.uptimeS != null
      ? formatUptime(Number(status.deviceState.uptimeS), t)
      : "—";

  const lines = [
    `=== DishyDroid — ${t("toolkit.supportReportTitle")} ===`,
    `Captured: ${now}`,
    `Dish ID: ${info?.id ?? "—"}`,
    `Hardware: ${info?.hardwareVersion ?? "—"}`,
    `Firmware: ${info?.softwareVersion ?? "—"}`,
    `Country: ${info?.countryCode ?? "—"}`,
    `Uptime: ${uptime}`,
    `Latency (PoP): ${latencyMs != null ? `${latencyMs.toFixed(1)} ms` : "—"}`,
    `Ping success (1m): ${recentPingSuccessPercent != null ? `${recentPingSuccessPercent.toFixed(1)}%` : "—"}`,
    `Power draw: ${livePowerW != null && livePowerW > 0 ? `${livePowerW.toFixed(0)} W` : "—"}`,
    `Sky obstructed: ${obstructionPct}`,
    `Recent outages recorded: ${outageEvents.length}`,
    `Slow Ethernet (100 Mbps): ${alerts.slowEthernetSpeeds ? "YES" : "No"}`,
    `Thermal throttle / shutdown: ${alerts.thermalThrottle || alerts.thermalShutdown ? "YES" : "No"}`,
    `Active hardware alerts: ${activeAlerts.length > 0 ? activeAlerts.join(", ") : "None"}`,
  ];
  return lines.join("\n");
}

export async function copySupportReport(input: SupportReportInput): Promise<boolean> {
  try {
    const text = buildStarlinkSupportReport(input);
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
