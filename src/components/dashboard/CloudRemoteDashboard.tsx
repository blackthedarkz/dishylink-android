// Remote dashboard shown when the user is away from the local Starlink LAN
// (e.g. on 4G/5G mobile data) while signed into their Starlink account.
// Surfaces cloud telemetry, live remote dish status (when the gateway answers),
// and one-tap access to every feature available remotely via the account.

import { useTranslation } from "react-i18next";
import {
  CloudIcon,
  RefreshCwIcon,
  WifiIcon,
  BarChart3Icon,
  SettingsIcon,
  RouterIcon,
  UserIcon,
  GlobeIcon,
  ArrowDownIcon,
  ArrowUpIcon,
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
import { SectionCard } from "../ui/section-card";
import type { ToolbarItemId } from "../toolbar/AppToolbar";
import type { SettingsTab } from "../../hooks/usePanelRouting";

interface CloudRemoteDashboardProps {
  account: CloudAccount;
  remoteStatus: DishStatusJson | null;
  lastUpdatedMs: number | null;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenPanel: (panel: ToolbarItemId) => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onOpenSatelliteView: () => void;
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
  lastUpdatedMs,
  refreshing,
  onRefresh,
  onOpenPanel,
  onOpenSettings,
  onOpenSatelliteView,
}: CloudRemoteDashboardProps) {
  const { t } = useTranslation();
  const line = account.serviceLine?.content;
  const sub = line?.subscription;
  const address = line?.serviceAddress;
  const terminal = line?.userTerminals?.find((u) => u.active !== false) ?? line?.userTerminals?.[0];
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

  const quickActions: {
    id: string;
    title: string;
    subtitle: string;
    Icon: typeof WifiIcon;
    onClick: () => void;
  }[] = [
    {
      id: "network",
      title: t("navigation.network"),
      subtitle:
        routerTel?.clients != null
          ? `${routerTel.clients} dispositivos · pausar/renomear`
          : "Ver dispositivos, pausar e renomear",
      Icon: WifiIcon,
      onClick: () => onOpenPanel("network"),
    },
    {
      id: "datausage",
      title: t("navigation.dataUsage"),
      subtitle: "Consumo mensal e diário Starlink",
      Icon: BarChart3Icon,
      onClick: () => onOpenPanel("datausage"),
    },
    {
      id: "dish-settings",
      title: "Config. da Antena",
      subtitle: "Neve, suspensão, reiniciar e guardar",
      Icon: SettingsIcon,
      onClick: () => onOpenSettings("starlink"),
    },
    {
      id: "router-settings",
      title: "Config. do Roteador",
      subtitle: "Wi-Fi, DNS, bypass e reiniciar",
      Icon: RouterIcon,
      onClick: () => onOpenSettings("router"),
    },
    {
      id: "account",
      title: t("navigation.account"),
      subtitle: sub?.productDescription ?? "Plano, endereço e equipamentos",
      Icon: UserIcon,
      onClick: () => onOpenPanel("account"),
    },
    {
      id: "satellite",
      title: t("navigation.satelliteView"),
      subtitle: "Mapa 3D de satélites ao vivo",
      Icon: GlobeIcon,
      onClick: onOpenSatelliteView,
    },
  ];

  return (
    <main className='mx-auto flex max-w-[1400px] flex-col gap-3.5 px-3.5 sm:px-6 pt-3.5 pb-24 sm:pb-20 animate-[rise_400ms_ease_both]'>
      {/* Remote mode header banner */}
      <section className='rounded-2xl border border-border bg-card p-4 sm:p-5'>
        <div className='flex flex-wrap items-start justify-between gap-3'>
          <div className='flex items-start gap-3 min-w-0'>
            <div className='flex size-10 flex-none items-center justify-center rounded-xl bg-sky-500/15 text-sky-400'>
              <CloudIcon className='size-5' />
            </div>
            <div className='min-w-0'>
              <div className='flex flex-wrap items-center gap-2'>
                <h1 className='text-[16px] sm:text-[18px] font-semibold tracking-tight text-foreground truncate'>
                  {dishName}
                </h1>
                <Badge variant='status' tone={isDishOnline ? "good" : "critical"}>
                  {isDishOnline ? t("status.online") : "Offline"}
                </Badge>
                <Badge tone='neutral'>Modo Remoto</Badge>
              </div>
              <p className='mt-1 text-[12.5px] text-muted-foreground leading-snug'>
                Fora da rede local Starlink · Monitorando e controlando pela sua conta Starlink.
                {updatedAt ? ` Atualizado ${formatRelativeTime(updatedAt, t)}.` : ""}
              </p>
            </div>
          </div>
          <button
            type='button'
            onClick={onRefresh}
            disabled={refreshing}
            className='inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/70 px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-60 cursor-pointer'
          >
            <RefreshCwIcon className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Atualizando…" : "Atualizar"}
          </button>
        </div>

        {/* Live throughput strip when the cloud gateway returns live DishStatus */}
        {down && up && (
          <div className='mt-3.5 flex flex-wrap items-center gap-4 border-t border-border/70 pt-3 text-[12.5px]'>
            <span className='inline-flex items-center gap-1.5 font-medium text-foreground'>
              <ArrowDownIcon className='size-3.5 text-sky-400' />
              <span className='tabular-nums font-mono'>{down.value}</span>
              <span className='text-muted-foreground'>{down.unit}</span>
            </span>
            <span className='inline-flex items-center gap-1.5 font-medium text-foreground'>
              <ArrowUpIcon className='size-3.5 text-amber-400' />
              <span className='tabular-nums font-mono'>{up.value}</span>
              <span className='text-muted-foreground'>{up.unit}</span>
            </span>
            {liveLatencyMs != null && (
              <span className='text-muted-foreground'>
                Latência:{" "}
                <strong className='font-mono tabular-nums text-foreground'>
                  {liveLatencyMs.toFixed(0)} ms
                </strong>
              </span>
            )}
          </div>
        )}
      </section>

      {/* Cloud telemetry metric tiles */}
      <section className='grid grid-cols-4 gap-3 max-[900px]:grid-cols-2 max-[560px]:gap-2.5'>
        <div className='flex flex-col gap-1 rounded-2xl border border-border bg-card p-3.5 sm:p-4'>
          <span className='text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground'>
            Tempo ligada
          </span>
          <span className='text-[20px] sm:text-[22px] font-semibold tabular-nums text-foreground'>
            {formatUptime(uptimeSeconds, t)}
          </span>
          <span className='text-[11.5px] text-muted-foreground'>
            {remoteStatus ? "Leitura ao vivo (nuvem)" : "Telemetria da conta"}
          </span>
        </div>

        <div className='flex flex-col gap-1 rounded-2xl border border-border bg-card p-3.5 sm:p-4'>
          <span className='text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground'>
            {liveLatencyMs != null ? t("metrics.latency") : "Qualidade do sinal"}
          </span>
          <span className='text-[20px] sm:text-[22px] font-semibold tabular-nums text-foreground'>
            {liveLatencyMs != null
              ? `${liveLatencyMs.toFixed(0)} ms`
              : signalQualityPct != null
                ? `${signalQualityPct.toFixed(0)}%`
                : "—"}
          </span>
          <span className='text-[11.5px] text-muted-foreground'>
            {liveLatencyMs != null ? "Ping PoP remoto" : "Último relato Starlink"}
          </span>
        </div>

        <div className='flex flex-col gap-1 rounded-2xl border border-border bg-card p-3.5 sm:p-4'>
          <span className='text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground'>
            {t("metrics.skyObstructed")}
          </span>
          <span className='text-[20px] sm:text-[22px] font-semibold tabular-nums text-foreground'>
            {obstructionPct != null ? `${obstructionPct.toFixed(2)}%` : "—"}
          </span>
          <span className='text-[11.5px] text-muted-foreground'>Obstrução reportada</span>
        </div>

        <button
          type='button'
          onClick={() => onOpenPanel("network")}
          className='flex flex-col gap-1 rounded-2xl border border-border bg-card p-3.5 sm:p-4 text-left transition-colors hover:border-sky-500/40 hover:bg-card/80 cursor-pointer'
        >
          <span className='text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground'>
            Dispositivos
          </span>
          <span className='text-[20px] sm:text-[22px] font-semibold tabular-nums text-foreground'>
            {routerTel?.clients != null ? routerTel.clients : "—"}
          </span>
          <span className='text-[11.5px] text-sky-400'>Toque para gerenciar →</span>
        </button>
      </section>

      {/* Quick remote actions */}
      <SectionCard title='Acessível pela conta Starlink'>
        <div className='grid grid-cols-3 gap-2.5 max-[820px]:grid-cols-2 max-[420px]:grid-cols-1'>
          {quickActions.map(({ id, title, subtitle, Icon, onClick }) => (
            <button
              key={id}
              type='button'
              onClick={onClick}
              className='flex items-start gap-3 rounded-xl border border-border/80 bg-secondary/40 p-3 text-left transition-colors hover:border-sky-500/40 hover:bg-secondary/75 cursor-pointer'
            >
              <div className='flex size-8 flex-none items-center justify-center rounded-lg bg-background/80 text-foreground'>
                <Icon className='size-4' />
              </div>
              <div className='min-w-0'>
                <div className='text-[13.5px] font-semibold text-foreground leading-tight'>
                  {title}
                </div>
                <div className='mt-0.5 text-[11.5px] text-muted-foreground leading-snug'>
                  {subtitle}
                </div>
              </div>
            </button>
          ))}
        </div>
      </SectionCard>

      {/* Hardware & plan summary */}
      <section className='grid grid-cols-2 gap-3.5 max-[820px]:grid-cols-1'>
        <SectionCard title='Equipamentos'>
          <div className='flex flex-col gap-2.5 text-[12.5px]'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>Antena</span>
              <span className='font-mono text-[12px] text-foreground truncate max-w-[65%]'>
                {swVersion ?? "—"}
              </span>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>Roteador</span>
              <span className='inline-flex items-center gap-1.5 text-foreground'>
                {routerHardwareName(routerTel?.hardwareVersion)}
                <Badge variant='status' tone={routerState === "online" ? "good" : "neutral"}>
                  {routerState === "online" ? "Online" : "Offline"}
                </Badge>
              </span>
            </div>
            {routerTel?.uptimeS != null && (
              <div className='flex items-center justify-between gap-2'>
                <span className='text-muted-foreground'>Uptime do roteador</span>
                <span className='font-mono text-[12px] tabular-nums text-foreground'>
                  {formatUptime(routerTel.uptimeS, t)}
                </span>
              </div>
            )}
            {routerTel?.isBypassed != null && (
              <div className='flex items-center justify-between gap-2'>
                <span className='text-muted-foreground'>Modo Bypass</span>
                <span className='text-foreground'>
                  {routerTel.isBypassed ? "Ativado" : "Desativado"}
                </span>
              </div>
            )}
          </div>
        </SectionCard>

        <SectionCard title='Plano e Localização'>
          <div className='flex flex-col gap-2.5 text-[12.5px]'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>Plano</span>
              <span className='inline-flex items-center gap-1.5 text-foreground text-right'>
                {sub?.productDescription ?? "—"}
                {sub?.active && (
                  <Badge variant='status' tone='good'>
                    {t("account.active")}
                  </Badge>
                )}
              </span>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>Linha de serviço</span>
              <span className='font-mono text-[12px] text-foreground'>
                {line?.serviceLineNumber ?? "—"}
              </span>
            </div>
            <div className='flex items-start justify-between gap-3'>
              <span className='text-muted-foreground flex-none'>Endereço</span>
              <span className='text-right text-foreground leading-snug'>
                {address?.formattedAddress ??
                  ([address?.locality, address?.region].filter(Boolean).join(", ") || "—")}
              </span>
            </div>
          </div>
        </SectionCard>
      </section>
    </main>
  );
}
