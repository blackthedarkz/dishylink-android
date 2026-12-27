import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useDishTelemetry } from "./hooks/useDishTelemetry";
import { useLanPresence } from "./hooks/useLanPresence";
import { AnimatePresence, motion } from "motion/react";
import { useSatellites } from "./hooks/useSatellites";
import { useObserverLocation } from "./hooks/useObserverLocation";
import { usePanelRouting, requestPanel } from "./hooks/usePanelRouting";
import { useCloudAccount } from "./hooks/useCloudAccount";
import { useCloudRemoteDish } from "./hooks/useCloudRemoteDish";
import { useDishSelector } from "./hooks/useDishSelector";
import { useOutageNotifications } from "./hooks/useOutageNotifications";
import { useThermalEvents } from "./hooks/useThermalEvents";
import { useDeviceAlerts } from "./hooks/useDeviceAlerts";
import { useOutageHistory, mergeOutages } from "./hooks/useOutageHistory";
import { useOutageReports } from "./hooks/useOutageReports";
import {
  notificationsOn as readNotificationsOn,
  notificationsBlockedReason as readNotificationsBlockedReason,
  subscribeToNotifications,
  toggleNotifications,
} from "./lib/notifications";
import { armAlertSoundOnFirstGesture } from "./lib/alertSound";
import { TopBar } from "./components/dashboard/TopBar";
import { AppToolbar } from "./components/toolbar/AppToolbar";
import { DashboardView } from "./components/dashboard/DashboardView";
import { windowTail } from "./lib/telemetryWindow";
import { SatelliteView } from "./components/satellite/SatelliteView";
import { DishTerminalCard } from "./components/dashboard/DishTerminalCard";
import { DetailsModal } from "./components/ui/details-modal";
import { SpeedTestPanel } from "./components/speed-test/SpeedTestCard";
import { AlignmentPanel } from "./components/alignment/AlignmentCard";
import { DataUsagePanel } from "./components/data-usage/DataUsagePanel";
import { NetworkPanel } from "./components/network/NetworkPanel";
import { AccountPanel } from "./components/account/AccountPanel";
import { UptimePanel } from "./components/uptime/UptimePanel";
import { SettingsModal } from "./components/settings/SettingsModal";
import { useRouterNetwork } from "./hooks/useRouterNetwork";
import { useRouterUnreachable } from "./hooks/useRouterUnreachable";
import { useLiveReadings } from "./hooks/useLiveReadings";
import { formatThroughput } from "./lib/format";
import { TooltipProvider } from "./components/ui/tooltip";
import { useTheme } from "./hooks/useTheme";
import { dishModelFor } from "./lib/dishMesh";
import { useTempPauseTimers } from "./hooks/useTempPauseTimers";
import { QuickDiagnosticsModal } from "./components/dashboard/QuickDiagnosticsModal";
import { MultiDishOverviewPanel } from "./components/account/MultiDishOverviewPanel";
import { displayName, isClientDevice, liveThroughputMbps } from "./components/network/networkFormat";

export default function App() {
  const { t } = useTranslation();
  const { theme, cycleTheme } = useTheme();
  const {
    openPanel,
    setOpenPanel,
    settingsTab,
    skyViewOpen,
    setSkyViewOpen,
    openNav,
    openSkyView,
  } = usePanelRouting();
  const [windowMinutes, setWindowMinutes] = useState(15);
  const [networkDeviceKey, setNetworkDeviceKey] = useState<string | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [multiDishOpen, setMultiDishOpen] = useState(false);
  useTempPauseTimers();
  const openNetworkDevice = useCallback(
    (entryKey: string) => {
      setNetworkDeviceKey(entryKey);
      setOpenPanel("network");
    },
    [setOpenPanel],
  );
  const notificationsOn = useSyncExternalStore(subscribeToNotifications, readNotificationsOn);
  const notificationsBlockedReason = useSyncExternalStore(
    subscribeToNotifications,
    readNotificationsBlockedReason,
  );
  const telemetry = useDishTelemetry();
  const awayFromLan = telemetry.connectionState === "unreachable";
  const lanDishOnline = telemetry.connectionState === "online";
  const localDishId = telemetry.deviceInfo?.id ?? telemetry.status?.deviceInfo?.id;
  const dishSelector = useDishSelector(lanDishOnline, localDishId);
  const viewingRemote = awayFromLan || dishSelector.remoteOverride;
  const cloudAccount = useCloudAccount(viewingRemote || dishSelector.lines.length > 0);
  const cloudReady = cloudAccount.status === "ready" && cloudAccount.data !== null;
  const remoteDish = useCloudRemoteDish(viewingRemote && cloudReady, dishSelector.selectionVersion);
  const effectiveStatus = dishSelector.remoteOverride
    ? remoteDish.status
    : (telemetry.status ?? remoteDish.status);
  const effectiveObstructionMap = dishSelector.remoteOverride
    ? remoteDish.obstructionMap
    : (telemetry.obstructionMap ?? remoteDish.obstructionMap);

  const { observerLocation, onLocationSaved, onClearLocation } = useObserverLocation(
    telemetry.dishLocation?.lla,
  );
  const lanOnline = useLanPresence(telemetry.status, telemetry.connectionState);
  const satellites = useSatellites(
    observerLocation,
    effectiveObstructionMap,
    dishModelFor(effectiveStatus),
    effectiveStatus?.boresightAzimuthDeg ?? 0,
  );
  useOutageNotifications(telemetry);
  const deviceAlerts = useDeviceAlerts(telemetry.status, telemetry.connectionState);
  const thermalEvents = useThermalEvents();
  const persistedOutages = useOutageHistory();
  const outageEvents = useMemo(
    () => mergeOutages(telemetry.outageEvents, persistedOutages),
    [telemetry.outageEvents, persistedOutages],
  );
  const outageReports = useOutageReports();
  const routerNetwork = useRouterNetwork(
    openPanel === "network" ||
      openPanel === "settings" ||
      (lanDishOnline && !dishSelector.remoteOverride),
    dishSelector.remoteOverride,
  );
  const routerUnreachable = useRouterUnreachable(
    routerNetwork.routerReachable,
    telemetry.status,
    telemetry.connectionState === "online" && !dishSelector.remoteOverride,
  );
  const topConsumer = useMemo(() => {
    let best: { name: string; mbps: number } | null = null;
    for (const c of routerNetwork.clients) {
      if (!isClientDevice(c)) continue;
      const mbps = liveThroughputMbps(c, routerNetwork.rates);
      if (!best || mbps > best.mbps) {
        best = { name: displayName(c, t), mbps };
      }
    }
    return best;
  }, [routerNetwork.clients, routerNetwork.rates, t]);

  useEffect(() => armAlertSoundOnFirstGesture(), []);

  const { status, samples } = telemetry;

  useEffect(() => {
    window.dishlink?.reportThroughput?.(
      status?.downlinkThroughputBps ?? 0,
      status?.uplinkThroughputBps ?? 0,
    );
  }, [status]);

  const {
    nowMs,
    livePowerW,
    powerWindowEndMs,
    averagePowerW,
    recentPingSuccessPercent,
    sparklines,
  } = useLiveReadings(samples);

  const liveDownlink = formatThroughput(status?.downlinkThroughputBps ?? 0);
  const liveUplink = formatThroughput(status?.uplinkThroughputBps ?? 0);
  const chartSamples = useMemo(
    () => windowTail(samples, windowMinutes, nowMs),
    [samples, windowMinutes, nowMs],
  );
  const powerChartSamples = useMemo(
    () => windowTail(samples, windowMinutes, powerWindowEndMs),
    [samples, windowMinutes, powerWindowEndMs],
  );
  const handleRefreshRemote = useCallback(() => {
    cloudAccount.reload();
    remoteDish.refresh();
  }, [cloudAccount, remoteDish]);

  return (
    <TooltipProvider delayDuration={200}>
      <AnimatePresence initial={false} mode='wait'>
        {!skyViewOpen && (
          <motion.div
            key='dashboard'
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          >
            <TopBar
              connectionState={telemetry.connectionState}
              cloudRemoteOnline={cloudReady}
              dishSelector={dishSelector}
              localDishId={localDishId}
              status={effectiveStatus}
              theme={theme}
              onCycleTheme={cycleTheme}
              deviceAlerts={deviceAlerts}
              notificationsOn={notificationsOn}
              notificationsBlockedReason={notificationsBlockedReason}
              onToggleNotifications={() => void toggleNotifications()}
              onOpenMultiDish={dishSelector.lines.length > 0 ? () => setMultiDishOpen(true) : undefined}
            />
            <AppToolbar activeId={openPanel} onSelect={openNav} />

            <DashboardView
              status={status}
              connectionState={telemetry.connectionState}
              stale={telemetry.stale}
              obstructionMap={effectiveObstructionMap}
              liveDownlink={liveDownlink}
              liveUplink={liveUplink}
              sparklines={sparklines}
              livePowerW={livePowerW}
              recentPingSuccessPercent={recentPingSuccessPercent}
              windowMinutes={windowMinutes}
              onWindowMinutesChange={setWindowMinutes}
              chartSamples={chartSamples}
              powerChartSamples={powerChartSamples}
              powerWindowEndMs={powerWindowEndMs}
              averagePowerW={averagePowerW}
              outageEvents={outageEvents}
              thermalEvents={thermalEvents}
              reports={outageReports}
              samples={samples}
              onOpenSatelliteView={openSkyView}
              onExpandTerminal={() => setOpenPanel("terminal")}
              onOpenDevice={openNetworkDevice}
              cloudAccount={cloudReady ? cloudAccount.data : null}
              forceRemote={dishSelector.remoteOverride}
              remoteDishStatus={remoteDish.status}
              remoteClientCount={remoteDish.clientCount}
              remoteLastUpdatedMs={remoteDish.lastUpdatedMs}
              remoteRefreshing={remoteDish.refreshing}
              onRefreshRemote={handleRefreshRemote}
              onOpenPanel={openNav}
              onOpenSettings={(tab) => requestPanel("settings", tab)}
              routerClients={routerNetwork.clients}
              routerRates={routerNetwork.rates}
              onOpenDiagnostics={() => setDiagnosticsOpen(true)}
              onOpenMultiDish={dishSelector.lines.length > 0 ? () => setMultiDishOpen(true) : undefined}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quick Diagnostics modal */}
      {diagnosticsOpen && (
        <QuickDiagnosticsModal
          status={effectiveStatus}
          livePowerW={livePowerW}
          recentPingSuccessPercent={recentPingSuccessPercent}
          outageEvents={outageEvents}
          topConsumer={topConsumer}
          onClose={() => setDiagnosticsOpen(false)}
        />
      )}

      {/* Multi-Dish Overview modal */}
      {multiDishOpen && (
        <MultiDishOverviewPanel
          dishSelector={dishSelector}
          localDishId={localDishId}
          lanOnline={lanDishOnline}
          onClose={() => setMultiDishOpen(false)}
        />
      )}

      {/* Terminal modal */}
      {openPanel === "terminal" && effectiveStatus && (
        <DetailsModal
          title={t("navigation.dishTerminal")}
          onClose={() => setOpenPanel(null)}
          size='xxl'
        >
          <DishTerminalCard status={effectiveStatus} stale={telemetry.stale && !remoteDish.status} expanded />
        </DetailsModal>
      )}
      {/* Speed test modal */}
      {openPanel === "speedtest" && (
        <DetailsModal title={t("navigation.speedTest")} onClose={() => setOpenPanel(null)}>
          <SpeedTestPanel samples={samples} status={effectiveStatus} />
        </DetailsModal>
      )}
      {/* Alignment modal */}
      {openPanel === "alignment" && (
        <DetailsModal
          title={t("navigation.alignment")}
          onClose={() => setOpenPanel(null)}
          size='wide'
        >
          <AlignmentPanel
            status={effectiveStatus}
            stale={telemetry.stale && !remoteDish.status}
            lastStatusAtMs={telemetry.lastStatusAtMs ?? remoteDish.lastUpdatedMs}
            onOpenSkyView={openSkyView}
          />
        </DetailsModal>
      )}
      {/* Data usage modal */}
      {openPanel === "datausage" && (
        <DetailsModal
          title={t("navigation.dataUsage")}
          onClose={() => setOpenPanel(null)}
          size='wide'
        >
          <DataUsagePanel defaultCloud={viewingRemote} />
        </DetailsModal>
      )}
      {/* Account modal */}
      {openPanel === "account" && (
        <DetailsModal
          title={t("navigation.starlinkAccount")}
          onClose={() => setOpenPanel(null)}
          size='wide'
        >
          <AccountPanel lanOnline={lanOnline} />
        </DetailsModal>
      )}
      {/* Uptime modal */}
      {openPanel === "uptime" && (
        <DetailsModal title={t("uptime.title")} onClose={() => setOpenPanel(null)} size='wide'>
          <UptimePanel />
        </DetailsModal>
      )}
      {/* Network modal */}
      {openPanel === "network" && (
        <NetworkPanel
          network={routerNetwork}
          unreachable={routerUnreachable}
          initialSelectedKey={networkDeviceKey}
          onClose={() => {
            setNetworkDeviceKey(null);
            setOpenPanel(null);
          }}
        />
      )}
      {/* Settings modal */}
      {openPanel === "settings" && (
        <SettingsModal
          onClose={() => setOpenPanel(null)}
          status={effectiveStatus}
          hardwareVersion={
            dishSelector.remoteOverride
              ? effectiveStatus?.deviceInfo?.hardwareVersion
              : (telemetry.deviceInfo?.hardwareVersion ?? effectiveStatus?.deviceInfo?.hardwareVersion)
          }
          wifiConfig={routerNetwork.wifiConfig}
          clients={routerNetwork.clients}
          initialTab={settingsTab}
          forceCloud={dishSelector.remoteOverride}
          routerReachable={routerNetwork.routerReachable}
          routerViaAccount={routerNetwork.wifiConfigViaAccount}
          routerUnreachable={routerUnreachable}
          onRouterConfigChanged={routerNetwork.refreshConfig}
        />
      )}
      {/* Sky view (full-viewport) */}
      <AnimatePresence>
        {skyViewOpen && (
          <motion.div
            key='skyview'
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
          >
            <SatelliteView
              obstructionMap={effectiveObstructionMap}
              obstructionStats={effectiveStatus?.obstructionStats}
              status={effectiveStatus}
              stale={telemetry.stale && !remoteDish.status}
              satellites={satellites}
              observerLocation={observerLocation}
              onLocationSaved={onLocationSaved}
              onClearLocation={onClearLocation}
              onClose={() => setSkyViewOpen(false)}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </TooltipProvider>
  );
}
