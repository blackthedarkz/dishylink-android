// Remote dashboard shown when the user is away from the local Starlink LAN
// (e.g. on 4G/5G mobile data) while signed into their Starlink account.
// Polished space-minimalist layout with live cloud telemetry, visual signal
// indicators, compact 2-column mobile quick actions, and hardware/plan cards.

import { useTranslation } from "react-i18next";
import {
  RefreshCwIcon,
  WifiIcon,
  BarChart3Icon,
  SettingsIcon,
  RouterIcon,
  UserIcon,
  GlobeIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ClockIcon,
  ActivityIcon,
  RadarIcon,
  ChevronRightIcon,
  SatelliteDishIcon,
  MapPinIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StethoscopeIcon,
  LayoutGridIcon,
} from "lucide-react";
import type { DishStatusJson } from "@core/dishClient";
import { readRouterLatencyMs } from "@core/telemetry";
import {
  dishDisplayName,
  dishStatus,
  formatUptime,
  routerHardwareName,
  routerStatus,
  type CloudAccount,
  type DishTelemetry,
  type RouterTelemetry,
} from "../../lib/starlinkCloud";
import { formatRelativeTime, formatThroughput } from "../../lib/format";
import { Badge } from "../ui/badge";
import type { ToolbarItemId } from "../toolbar/AppToolbar";
import type { SettingsTab } from "../../hooks/usePanelRouting";
import { HardwareHealthCard } from "./HardwareHealthCard";

interface CloudRemoteDashboardProps {
  account: CloudAccount;
  remoteStatus: DishStatusJson | null;
  remoteClientCount: number | null;
  lastUpdatedMs: number | null;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenPanel: (panel: ToolbarItemId) => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onOpenSatelliteView: () => void;
  onOpenDiagnostics?: () => void;
  onOpenMultiDish?: () => void;
}

function findPrimaryDevices(account: CloudAccount): {
  dishTel: DishTelemetry | undefined;
  routerTel: RouterTelemetry | undefined;
} {
  let dishTel: DishTelemetry | undefined;
  let routerTel: RouterTelemetry | undefined;
  for (const device of Object.values(account.deviceTelemetry ?? {})) {
    if (device.kind === "dish") {
      if (!dishTel || device.timestampMs > dishTel.timestampMs) dishTel = device;
    } else if (device.kind === "router") {
      if (device.hops === 0 || !routerTel) routerTel = device;
    }
  }
  return { dishTel, routerTel };
}

export function CloudRemoteDashboard({
  account,
  remoteStatus,
  remoteClientCount,
  lastUpdatedMs,
  refreshing,
  onRefresh,
  onOpenPanel,
  onOpenSettings,
  onOpenSatelliteView,
  onOpenDiagnostics,
  onOpenMultiDish,
}: CloudRemoteDashboardProps) {
  const { t } = useTranslation();
  const line = account.serviceLine?.content;
  const sub = line?.subscription;
  const address = line?.serviceAddress;
  const terminal =
    line?.userTerminals?.find((u) => u.active !== false) ?? line?.userTerminals?.[0];
  const { dishTel, routerTel } = findPrimaryDevices(account);

  const dishState = terminal
    ? dishStatus(terminal, dishTel, Boolean(remoteStatus))
    : remoteStatus
      ? "online"
      : "offline";
  const isDishOnline = dishState === "online";
  const routerState = routerStatus(routerTel, dishState === "inactive", false);

  const dishName = terminal ? dishDisplayName(terminal, t) : "Starlink";
  const uptimeSeconds =
    remoteStatus?.deviceState?.uptimeS != null
      ? Number(remoteStatus.deviceState.uptimeS)
      : dishTel?.uptimeS;

  const liveLatencyMs = readRouterLatencyMs(remoteStatus?.popPingLatencyMs);
  const obstructionPct =
    remoteStatus?.obstructionStats?.fractionObstructed != null
      ? remoteStatus.obstructionStats.fractionObstructed * 100
      : dishTel?.obstructionPct != null
        ? dishTel.obstructionPct * 100
        : null;
  const signalQualityPct =
    dishTel?.signalQuality != null
      ? dishTel.signalQuality <= 1
        ? dishTel.signalQuality * 100
        : dishTel.signalQuality
      : null;

  const down =
    remoteStatus?.downlinkThroughputBps != null
      ? formatThroughput(remoteStatus.downlinkThroughputBps)
      : null;
  const up =
    remoteStatus?.uplinkThroughputBps != null
      ? formatThroughput(remoteStatus.uplinkThroughputBps)
      : null;

  const updatedAt = lastUpdatedMs ?? dishTel?.timestampMs ?? null;
  const swVersion = remoteStatus?.deviceInfo?.softwareVersion ?? dishTel?.softwareVersion;

  // Prefer the live client count from the cloud router gateway (same source as
  // the Network panel); only fall back to cached account telemetry when > 0 so
  // stale/zero telemetry never masks actually connected devices.
  const connectedDeviceCount =
    remoteClientCount ?? (routerTel?.clients && routerTel.clients > 0 ? routerTel.clients : null);

  const quickActions: {
    id: string;
    title: string;
    subtitle: string;
    Icon: typeof WifiIcon;
    accentBg: string;
    accentText: string;
    onClick: () => void;
  }[] = [
    {
      id: "network",
      title: t("navigation.network"),
      subtitle:
        connectedDeviceCount != null
          ? t("remote.connectedCount", { count: connectedDeviceCount })
          : t("remote.pauseRename"),
      Icon: WifiIcon,
      accentBg: "bg-sky-500/14 border-sky-500/20",
      accentText: "text-sky-400",
      onClick: () => onOpenPanel("network"),
    },
    {
      id: "datausage",
      title: t("navigation.dataUsage"),
      subtitle: t("remote.billingSubtitle"),
      Icon: BarChart3Icon,
      accentBg: "bg-emerald-500/14 border-emerald-500/20",
      accentText: "text-emerald-400",
      onClick: () => onOpenPanel("datausage"),
    },
    {
      id: "dish-settings",
      title: t("remote.dishTitle"),
      subtitle: t("remote.dishSubtitle"),
      Icon: SettingsIcon,
      accentBg: "bg-indigo-500/14 border-indigo-500/20",
      accentText: "text-indigo-400",
      onClick: () => onOpenSettings("starlink"),
    },
    {
      id: "router-settings",
      title: t("remote.routerTitle"),
      subtitle: t("remote.routerSubtitle"),
      Icon: RouterIcon,
      accentBg: "bg-violet-500/14 border-violet-500/20",
      accentText: "text-violet-400",
      onClick: () => onOpenSettings("router"),
    },
    {
      id: "account",
      title: t("navigation.account"),
      subtitle: sub?.productDescription ?? t("remote.planAddress"),
      Icon: UserIcon,
      accentBg: "bg-amber-500/14 border-amber-500/20",
      accentText: "text-amber-400",
      onClick: () => onOpenPanel("account"),
    },
    {
      id: "satellite",
      title: t("navigation.satelliteView"),
      subtitle: t("remote.satellitesSubtitle"),
      Icon: GlobeIcon,
      accentBg: "bg-cyan-500/14 border-cyan-500/20",
      accentText: "text-cyan-400",
      onClick: onOpenSatelliteView,
    },
  ];

  const clearSkyPct = obstructionPct != null ? Math.max(0, Math.min(100, 100 - obstructionPct)) : null;

  return (
    <main className='mx-auto flex max-w-[1400px] flex-col gap-3.5 px-3.5 sm:px-6 pt-2.5 pb-28 sm:pb-24 animate-[rise_400ms_ease_both]'>
      {/* Space-styled Remote Hero Card */}
      <section className='relative overflow-hidden rounded-[22px] border border-sky-500/20 bg-gradient-to-br from-sky-500/[0.09] via-card to-card p-4 sm:p-5 shadow-[0_8px_32px_-12px_rgba(14,165,233,0.18)]'>
        {/* Decorative orbital glow */}
        <div
          aria-hidden
          className='pointer-events-none absolute -top-14 -right-14 size-44 rounded-full bg-sky-400/15 blur-3xl'
        />
        <div
          aria-hidden
          className='pointer-events-none absolute -bottom-16 -left-10 size-36 rounded-full bg-indigo-500/10 blur-3xl'
        />

        <div className='relative flex items-start justify-between gap-3'>
          <div className='flex items-center gap-3 min-w-0'>
            {/* Orbital dish emblem */}
            <div className='relative flex size-11 flex-none items-center justify-center rounded-2xl border border-sky-400/25 bg-sky-500/12 text-sky-300 shadow-inner'>
              <SatelliteDishIcon className='size-5' />
              <span
                className={`absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-card ${
                  isDishOnline
                    ? "bg-emerald-400 animate-[status-pulse_2.2s_steps(6)_infinite]"
                    : "bg-rose-500"
                }`}
              />
            </div>

            <div className='min-w-0'>
              <div className='flex flex-wrap items-center gap-2'>
                <h1 className='text-[16px] sm:text-[18px] font-bold tracking-tight text-foreground truncate'>
                  {dishName}
                </h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] ${
                    isDishOnline
                      ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/25"
                      : "bg-rose-500/15 text-rose-400 border border-rose-500/25"
                  }`}
                >
                  {isDishOnline ? t("status.online") : "Offline"}
                </span>
              </div>
              <p className='mt-0.5 text-[12px] text-muted-foreground leading-snug'>
                {t("remote.viaAccount")}
                {updatedAt ? ` · ${formatRelativeTime(updatedAt, t)}` : ""}
              </p>
            </div>
          </div>

          <button
            type='button'
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={t("remote.refreshAria")}
            className='inline-flex size-9 flex-none items-center justify-center rounded-full border border-border/80 bg-background/60 text-foreground/90 backdrop-blur-sm transition-all hover:border-sky-400/40 hover:bg-sky-500/10 hover:text-sky-300 active:scale-95 disabled:opacity-50 cursor-pointer'
          >
            <RefreshCwIcon className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* Live telemetry strip (3 clean columns) */}
        {(down || up || liveLatencyMs != null) && (
          <div className='relative mt-4 grid grid-cols-3 gap-2 rounded-2xl border border-white/[0.06] bg-background/45 p-2.5 sm:p-3 backdrop-blur-sm'>
            <div className='flex flex-col gap-0.5'>
              <span className='inline-flex items-center gap-1 text-[10.5px] font-medium uppercase tracking-[0.05em] text-muted-foreground'>
                <ArrowDownIcon className='size-3 text-sky-400' />
                {t("remote.down")}
              </span>
              <div className='flex items-baseline gap-1'>
                <span className='font-mono text-[16px] sm:text-[18px] font-bold tabular-nums text-foreground'>
                  {down ? down.value : "—"}
                </span>
                <span className='text-[11px] text-muted-foreground'>{down?.unit ?? ""}</span>
              </div>
            </div>

            <div className='flex flex-col gap-0.5 border-l border-border/50 pl-2.5'>
              <span className='inline-flex items-center gap-1 text-[10.5px] font-medium uppercase tracking-[0.05em] text-muted-foreground'>
                <ArrowUpIcon className='size-3 text-amber-400' />
                {t("remote.up")}
              </span>
              <div className='flex items-baseline gap-1'>
                <span className='font-mono text-[16px] sm:text-[18px] font-bold tabular-nums text-foreground'>
                  {up ? up.value : "—"}
                </span>
                <span className='text-[11px] text-muted-foreground'>{up?.unit ?? ""}</span>
              </div>
            </div>

            <div className='flex flex-col gap-0.5 border-l border-border/50 pl-2.5'>
              <span className='inline-flex items-center gap-1 text-[10.5px] font-medium uppercase tracking-[0.05em] text-muted-foreground'>
                <ActivityIcon className='size-3 text-emerald-400' />
                {t("remote.ping")}
              </span>
              <div className='flex items-baseline gap-1'>
                <span className='font-mono text-[16px] sm:text-[18px] font-bold tabular-nums text-foreground'>
                  {liveLatencyMs != null ? liveLatencyMs.toFixed(0) : "—"}
                </span>
                <span className='text-[11px] text-muted-foreground'>ms</span>
              </div>
            </div>
          </div>
        )}

        {/* Quick diagnostic & multi-dish pills */}
        {(onOpenDiagnostics || onOpenMultiDish) && (
          <div className='relative mt-3 flex flex-wrap gap-2'>
            {onOpenDiagnostics && (
              <button
                type='button'
                onClick={onOpenDiagnostics}
                className='inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-500/12 px-3 py-1.5 text-[11.5px] font-semibold text-sky-300 transition-colors hover:bg-sky-500/20'
              >
                <StethoscopeIcon className='size-3.5' />
                {t("toolkit.diagButton")}
              </button>
            )}
            {onOpenMultiDish && (
              <button
                type='button'
                onClick={onOpenMultiDish}
                className='inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-background/55 px-3 py-1.5 text-[11.5px] font-semibold text-foreground/90 transition-colors hover:bg-secondary/70'
              >
                <LayoutGridIcon className='size-3.5' />
                {t("remote.allDishes")}
              </button>
            )}
          </div>
        )}
      </section>

      {/* Hardware & Cable Health Monitor */}
      <HardwareHealthCard status={remoteStatus} />

      {/* Polished 2x2 Cloud Metric Cards */}
      <section className='grid grid-cols-4 gap-2.5 sm:gap-3 max-[900px]:grid-cols-2'>
        {/* Uptime */}
        <div className='flex flex-col justify-between gap-2 rounded-2xl border border-border/80 bg-card p-3.5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-[11px] font-medium uppercase tracking-[0.05em] text-muted-foreground'>
              {t("remote.uptime")}
            </span>
            <span className='flex size-6 items-center justify-center rounded-lg bg-indigo-500/12 text-indigo-400'>
              <ClockIcon className='size-3.5' />
            </span>
          </div>
          <div>
            <div className='text-[20px] sm:text-[22px] font-bold tracking-tight tabular-nums text-foreground leading-tight'>
              {formatUptime(uptimeSeconds, t)}
            </div>
            <div className='mt-1 text-[11px] text-muted-foreground'>
              {remoteStatus ? t("remote.liveReading") : t("remote.cloudTelemetry")}
            </div>
          </div>
        </div>

        {/* Signal Quality / Latency */}
        <div className='flex flex-col justify-between gap-2 rounded-2xl border border-border/80 bg-card p-3.5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-[11px] font-medium uppercase tracking-[0.05em] text-muted-foreground'>
              {signalQualityPct != null ? t("remote.quality") : t("metrics.latency")}
            </span>
            <span className='flex size-6 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-400'>
              <SparklesIcon className='size-3.5' />
            </span>
          </div>
          <div>
            <div className='text-[20px] sm:text-[22px] font-bold tracking-tight tabular-nums text-foreground leading-tight'>
              {signalQualityPct != null
                ? `${signalQualityPct.toFixed(0)}%`
                : liveLatencyMs != null
                  ? `${liveLatencyMs.toFixed(0)} ms`
                  : "—"}
            </div>
            {signalQualityPct != null ? (
              <div className='mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-secondary'>
                <div
                  className='h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-500'
                  style={{ width: `${Math.max(4, Math.min(100, signalQualityPct))}%` }}
                />
              </div>
            ) : (
              <div className='mt-1 text-[11px] text-muted-foreground'>{t("remote.signal")}</div>
            )}
          </div>
        </div>

        {/* Sky Obstruction */}
        <div className='flex flex-col justify-between gap-2 rounded-2xl border border-border/80 bg-card p-3.5'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-[11px] font-medium uppercase tracking-[0.05em] text-muted-foreground'>
              {t("remote.obstruction")}
            </span>
            <span className='flex size-6 items-center justify-center rounded-lg bg-amber-500/12 text-amber-400'>
              <RadarIcon className='size-3.5' />
            </span>
          </div>
          <div>
            <div className='text-[20px] sm:text-[22px] font-bold tracking-tight tabular-nums text-foreground leading-tight'>
              {obstructionPct != null ? `${obstructionPct.toFixed(2)}%` : "—"}
            </div>
            {clearSkyPct != null ? (
              <div className='mt-1 text-[11px] text-muted-foreground'>
                {t("remote.clearSky", { pct: clearSkyPct.toFixed(1) })}
              </div>
            ) : (
              <div className='mt-1 text-[11px] text-muted-foreground'>{t("remote.skyMap")}</div>
            )}
          </div>
        </div>

        {/* Connected Devices (Interactive) */}
        <button
          type='button'
          onClick={() => onOpenPanel("network")}
          className='group flex flex-col justify-between gap-2 rounded-2xl border border-sky-500/25 bg-gradient-to-br from-sky-500/[0.07] to-card p-3.5 text-left transition-all hover:border-sky-400/50 active:scale-[0.98] cursor-pointer'
        >
          <div className='flex items-center justify-between gap-2 w-full'>
            <span className='text-[11px] font-medium uppercase tracking-[0.05em] text-muted-foreground'>
              {t("remote.devices")}
            </span>
            <span className='flex size-6 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400'>
              <WifiIcon className='size-3.5' />
            </span>
          </div>
          <div className='w-full'>
            <div className='text-[20px] sm:text-[22px] font-bold tracking-tight tabular-nums text-foreground leading-tight'>
              {connectedDeviceCount != null ? connectedDeviceCount : refreshing ? "…" : "—"}
            </div>
            <div className='mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-sky-400 group-hover:translate-x-0.5 transition-transform'>
              {t("remote.manageNetwork")}
              <ChevronRightIcon className='size-3' />
            </div>
          </div>
        </button>
      </section>

      {/* Compact 2-col Mobile / 3-col Desktop Remote Actions */}
      <section className='rounded-[20px] border border-border/80 bg-card p-3.5 sm:p-4'>
        <div className='mb-3 flex items-center justify-between'>
          <h2 className='text-[12.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground'>
            {t("remote.remoteControls")}
          </h2>
          <span className='text-[11px] text-muted-foreground/80'>{t("remote.accountLabel")}</span>
        </div>
        <div className='grid grid-cols-2 sm:grid-cols-3 gap-2.5'>
          {quickActions.map(({ id, title, subtitle, Icon, accentBg, accentText, onClick }) => (
            <button
              key={id}
              type='button'
              onClick={onClick}
              className='group flex flex-col gap-2.5 rounded-2xl border border-border/70 bg-secondary/35 p-3 text-left transition-all hover:border-border hover:bg-secondary/70 active:scale-[0.98] cursor-pointer'
            >
              <div className='flex items-center justify-between w-full'>
                <div
                  className={`flex size-9 items-center justify-center rounded-xl border ${accentBg} ${accentText}`}
                >
                  <Icon className='size-[18px]' />
                </div>
                <ChevronRightIcon className='size-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-muted-foreground' />
              </div>
              <div className='min-w-0'>
                <div className='text-[13.5px] font-semibold text-foreground leading-tight truncate'>
                  {title}
                </div>
                <div className='mt-0.5 text-[11px] text-muted-foreground leading-snug line-clamp-1'>
                  {subtitle}
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Hardware & Service Plan Details */}
      <section className='grid grid-cols-2 gap-3 max-[820px]:grid-cols-1'>
        <div className='rounded-[20px] border border-border/80 bg-card p-4'>
          <div className='mb-3 flex items-center gap-2'>
            <RouterIcon className='size-4 text-sky-400' />
            <h2 className='text-[12.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground'>
              {t("remote.hardware")}
            </h2>
          </div>
          <div className='divide-y divide-border/50 text-[12.5px]'>
            <div className='flex items-center justify-between gap-2 py-2 first:pt-0'>
              <span className='text-muted-foreground'>{t("remote.dishFirmware")}</span>
              <span className='font-mono text-[11.5px] text-foreground truncate max-w-[60%]'>
                {swVersion ?? "—"}
              </span>
            </div>
            <div className='flex items-center justify-between gap-2 py-2'>
              <span className='text-muted-foreground'>{t("remote.routerLabel")}</span>
              <span className='inline-flex items-center gap-1.5 text-foreground'>
                <span className='truncate max-w-[140px]'>
                  {routerHardwareName(routerTel?.hardwareVersion)}
                </span>
                <Badge variant='status' tone={routerState === "online" ? "good" : "neutral"}>
                  {routerState === "online" ? "Online" : "Offline"}
                </Badge>
              </span>
            </div>
            {routerTel?.uptimeS != null && (
              <div className='flex items-center justify-between gap-2 py-2'>
                <span className='text-muted-foreground'>{t("remote.routerUptime")}</span>
                <span className='font-mono text-[12px] tabular-nums text-foreground'>
                  {formatUptime(routerTel.uptimeS, t)}
                </span>
              </div>
            )}
            {routerTel?.isBypassed != null && (
              <div className='flex items-center justify-between gap-2 py-2 last:pb-0'>
                <span className='inline-flex items-center gap-1.5 text-muted-foreground'>
                  <ShieldCheckIcon className='size-3.5 text-muted-foreground/80' />
                  {t("remote.bypassMode")}
                </span>
                <span className='font-medium text-foreground'>
                  {routerTel.isBypassed ? t("remote.enabled") : t("remote.disabled")}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className='rounded-[20px] border border-border/80 bg-card p-4'>
          <div className='mb-3 flex items-center gap-2'>
            <MapPinIcon className='size-4 text-emerald-400' />
            <h2 className='text-[12.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground'>
              {t("remote.planLocation")}
            </h2>
          </div>
          <div className='divide-y divide-border/50 text-[12.5px]'>
            <div className='flex items-center justify-between gap-2 py-2 first:pt-0'>
              <span className='text-muted-foreground'>{t("remote.plan")}</span>
              <span className='inline-flex items-center gap-1.5 text-foreground text-right'>
                {sub?.productDescription ?? "—"}
                {sub?.active && (
                  <Badge variant='status' tone='good'>
                    {t("account.active")}
                  </Badge>
                )}
              </span>
            </div>
            <div className='flex items-center justify-between gap-2 py-2'>
              <span className='text-muted-foreground'>{t("remote.serviceLine")}</span>
              <span className='font-mono text-[11.5px] text-foreground'>
                {line?.serviceLineNumber ?? "—"}
              </span>
            </div>
            <div className='flex items-start justify-between gap-3 py-2 last:pb-0'>
              <span className='text-muted-foreground flex-none'>{t("remote.address")}</span>
              <span className='text-right text-foreground leading-snug'>
                {address?.formattedAddress ??
                  ([address?.locality, address?.region].filter(Boolean).join(", ") || "—")}
              </span>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
