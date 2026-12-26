// In-process IndexedDB history recorder and /api/* router for Android.
//
// Reuses the exact same IndexedDB schema, drain logic, alert engine, outage
// postmortem reports, obstruction time-lapse, client throughput tracker, and
// meter rule enforcement as the Dishylink browser extension — with zero
// browser-extension API dependencies.
//
// Hardware safety: NEVER calls get_ping (1009) on the router. Uses only the
// safe RPCs (get_status, get_history, wifi_get_clients, get_radio_stats,
// dish_get_obstruction_map).

import { DishClient, throughputMbps, type WifiClientJson } from "@core/dishClient";
import { routerPresence } from "@core/routerPresence";
import {
  decodeHistoryWindow,
  decodeOutageEvents,
  decodeRadioReadings,
  decodeWifiHistoryEvents,
  isStarlinkOutage,
} from "@core/telemetry";
import {
  AlertEngine,
  type AlertObservation,
  type AlertTransition,
  type DeviceReading,
  type DishReading,
} from "@core/alertEngine";
import { describeTransition, NotificationThrottle } from "@core/alertNotification";
import { ClientTotalsCore, migrateSnapshot } from "@core/clientTotals";
import { usageKey } from "@core/clientUsage";
import { foldDishCheck } from "@core/postmortem";
import { ThroughputTracker } from "@core/throughputTracker";
import { routeApiRequest } from "../../extension/lib/apiRouter";
import {
  applyDrain,
  IndexedDbHistory,
  type AlertEpisode,
  type ClientMinuteRow,
  type ClientSampleRow,
  type HistoryStore,
} from "../../extension/lib/history";
import { recordOutageReports } from "../../extension/lib/outageReports";
import { packObstructionCells } from "../../extension/lib/obstruction";
import { runMeters } from "../../extension/lib/meterEnforcement";
import type { MeterHost } from "../../extension/lib/meterHost";
import { buildSamples } from "../../extension/lib/clientSampler";
import type { ApiTransport } from "@/lib/apiHost";
import i18n from "@/i18n";
import { androidBridge } from "./bridge";
import {
  androidCloudTransport,
  isAndroidCloudSignedIn,
  readStoredSelfDeviceId,
} from "./androidCloud";

const DRAIN_INTERVAL_MS = 30_000;
const DRAIN_TIMEOUT_MS = 8_000;
const OBSTRUCTION_INTERVAL_MS = 3_600_000;
const CLIENT_MAX_GAP_MS = 5 * 60_000;
const DISH_CHECK_MAX_GAP_MS = 2 * 60_000;
const SAMPLER_POLL_MS = 200;
const SAMPLER_POLL_TIMEOUT_MS = 4_000;
const SAMPLER_RECORD_MS = 1_000;

let storePromise: Promise<IndexedDbHistory> | null = null;
let pendingSelfTraffic = { receivedBytes: 0, sentBytes: 0 };
const notificationThrottle = new NotificationThrottle();

function getStore(): Promise<IndexedDbHistory> {
  return (storePromise ??= IndexedDbHistory.open());
}

export function recordAndroidSelfTraffic(bytes: {
  requestBytes: number;
  responseBytes: number;
}): void {
  pendingSelfTraffic.receivedBytes += bytes.responseBytes;
  pendingSelfTraffic.sentBytes += bytes.requestBytes;
}

function takePendingSelfTraffic(): { receivedBytes: number; sentBytes: number } {
  const taken = pendingSelfTraffic;
  pendingSelfTraffic = { receivedBytes: 0, sentBytes: 0 };
  return taken;
}

function chargeToSelf(client: DishClient): DishClient {
  client.onBytes = recordAndroidSelfTraffic;
  return client;
}

const androidMeterHost: MeterHost = {
  signedIn: () => isAndroidCloudSignedIn(),
  setPaused: async (clientId: number, paused: boolean) => {
    const selfId = readStoredSelfDeviceId();
    if (paused && selfId !== null && clientId === selfId) {
      throw new Error("Cannot pause this device");
    }
    const reply = await androidCloudTransport({
      path: "/cloud/device",
      method: "POST",
      body: { kind: "pause", clientId, paused },
    });
    if (reply.status < 200 || reply.status >= 300) {
      const msg =
        typeof reply.body === "object" &&
        reply.body !== null &&
        "message" in reply.body &&
        typeof (reply.body as { message?: unknown }).message === "string"
          ? (reply.body as { message: string }).message
          : "Could not update device pause state";
      throw new Error(msg);
    }
  },
};

async function loadOdometer(store: HistoryStore): Promise<ClientTotalsCore> {
  const odometer = new ClientTotalsCore(CLIENT_MAX_GAP_MS);
  const snapshot = migrateSnapshot(await store.readTotalsSnapshot());
  if (snapshot) odometer.loadSnapshot(snapshot);
  return odometer;
}

async function readDishAlerts(dish: DishClient): Promise<DishReading> {
  try {
    const status = await dish.getStatus(AbortSignal.timeout(DRAIN_TIMEOUT_MS));
    return {
      alerts: status.alerts ?? {},
      ethSpeedMbps: status.ethSpeedMbps,
      routerPresence: routerPresence(status),
      atMs: Date.now(),
    };
  } catch {
    return { alerts: null, atMs: Date.now() };
  }
}

async function drainObstruction(store: HistoryStore, dish: DishClient): Promise<void> {
  const snapshots = await store.readObstructionSnapshots();
  const newest = snapshots[snapshots.length - 1];
  if (newest && Date.now() - newest.takenAtMs < OBSTRUCTION_INTERVAL_MS) return;
  const map = await dish.getObstructionMap(AbortSignal.timeout(DRAIN_TIMEOUT_MS));
  if (!map.snr?.length || !map.numRows || map.numRows !== map.numCols) return;
  await store.putObstruction({
    takenAtMs: Date.now(),
    gridSize: map.numRows,
    packedCells: packObstructionCells(map.snr),
    maxThetaDeg: map.maxThetaDeg,
  });
}

async function blockedByKey(
  store: HistoryStore,
  clients: WifiClientJson[],
): Promise<Map<string, boolean>> {
  const odometer = await loadOdometer(store);
  return new Map(
    clients.map((client) => [
      odometer.resolveKey(usageKey(client.clientId, client.macAddress)),
      client.blocked === true,
    ]),
  );
}

async function recordClients(
  store: HistoryStore,
  clients: WifiClientJson[],
  now: number,
): Promise<void> {
  const identified = clients.filter((c) => c.clientId !== undefined || c.macAddress);
  const minute = Math.floor(now / 60_000) * 60;
  const selfClientId = readStoredSelfDeviceId();

  const rxOf = (c: WifiClientJson) => Number(c.rxStats?.bytes ?? 0);
  const txOf = (c: WifiClientJson) => Number(c.txStats?.bytes ?? 0);
  const rows: ClientMinuteRow[] = identified.map((c) => ({
    minute,
    key: usageKey(c.clientId, c.macAddress),
    macAddress: c.macAddress ?? "",
    name: c.givenName ?? c.name,
    downMbps: throughputMbps(c.rxStats),
    upMbps: throughputMbps(c.txStats),
    rxBytes: rxOf(c),
    txBytes: txOf(c),
  }));
  await store.putClientMinutes(rows, now);

  const odometer = await loadOdometer(store);
  const liveKeys = odometer.notePoll(
    identified.map((c) => ({ clientId: c.clientId, macAddress: c.macAddress ?? "" })),
  );
  const selfRow =
    selfClientId === null ? undefined : identified.find((c) => c.clientId === selfClientId);
  const selfTraffic = takePendingSelfTraffic();
  for (const c of identified) {
    odometer.observe(
      c.clientId,
      c.macAddress ?? "",
      rxOf(c),
      txOf(c),
      now,
      c.givenName ?? c.name,
      liveKeys,
      c.captiveClientId,
      c === selfRow ? selfTraffic : undefined,
      c.ipAddress,
    );
  }
  odometer.compact(now);
  await store.writeTotalsSnapshot(odometer.toSnapshot());
}

async function readRouterAlerts(
  store: HistoryStore,
): Promise<{ reading: DeviceReading; blocked: Map<string, boolean> }> {
  try {
    const router = chargeToSelf(await DishClient.load("router"));
    const [stats, status, clients, history] = await Promise.allSettled([
      router.getRadioStats(AbortSignal.timeout(DRAIN_TIMEOUT_MS)),
      router.getRouterStatus(AbortSignal.timeout(DRAIN_TIMEOUT_MS)),
      router.getWifiClients(AbortSignal.timeout(DRAIN_TIMEOUT_MS)),
      router.getWifiHistory(AbortSignal.timeout(DRAIN_TIMEOUT_MS)),
    ]);
    const now = Date.now();
    if (stats.status === "fulfilled") await store.putRadio(decodeRadioReadings(stats.value), now);
    if (clients.status === "fulfilled") await recordClients(store, clients.value, now);
    if (history.status === "fulfilled")
      await store.putOutages(decodeWifiHistoryEvents(history.value), now);
    return {
      reading: {
        alerts: status.status === "fulfilled" ? (status.value.alerts ?? {}) : null,
        atMs: Date.now(),
      },
      blocked:
        clients.status === "fulfilled" ? await blockedByKey(store, clients.value) : new Map(),
    };
  } catch {
    return { reading: { alerts: null, atMs: Date.now() }, blocked: new Map() };
  }
}

async function recordAlerts(
  store: HistoryStore,
  observation: AlertObservation,
  nowMs: number,
): Promise<{ transitions: AlertTransition[]; open: AlertEpisode[] }> {
  const open = (await store.readAlerts(nowMs)).filter((episode) => episode.endMs === null);
  const engine = new AlertEngine(open.map((e) => ({ source: e.source, key: e.key })));
  const transitions = engine.update(observation);
  if (transitions.length > 0) await store.applyAlertTransitions(transitions, nowMs);
  return { transitions, open };
}

function maybeNotifyTransitions(transitions: AlertTransition[]): void {
  const bridge = androidBridge();
  if (!bridge || transitions.length === 0) return;
  try {
    const state = JSON.parse(bridge.getNotificationState()) as {
      wanted: boolean;
      deliverable: boolean;
    };
    if (!state.wanted || !state.deliverable) return;
  } catch {
    return;
  }
  const t = i18n.t.bind(i18n);
  const nowMs = Date.now();
  for (const transition of transitions) {
    const formatted = describeTransition(transition, t);
    if (formatted && notificationThrottle.allow(formatted.key, nowMs)) {
      bridge.notify(formatted.title, formatted.body);
    }
  }
}

let drainInFlight = false;

async function drainOnce(): Promise<void> {
  if (drainInFlight) return;
  drainInFlight = true;
  try {
    const [store, client] = await Promise.all([
      getStore(),
      DishClient.load("dish").then(chargeToSelf),
    ]);

    let starlinkOutage: boolean | null = null;
    try {
      const history = await client.getHistory(AbortSignal.timeout(DRAIN_TIMEOUT_MS));
      const now = Date.now();
      const window = decodeHistoryWindow(history, now);
      await applyDrain(store, window, now);
      await store.putOutages(decodeOutageEvents(history));
      starlinkOutage = isStarlinkOutage(window.samples);
    } catch {
      // Dish unreachable or timed out — alert engine still runs below.
    }

    const now = Date.now();
    const dish = await readDishAlerts(client);
    const silence = foldDishCheck(
      await store.readDishSilence(),
      dish.alerts !== null,
      dish.atMs,
      DISH_CHECK_MAX_GAP_MS,
    );
    await store.writeDishSilence(silence.silence);
    const router = await readRouterAlerts(store);
    const observation: AlertObservation = {
      dish,
      router: router.reading,
      ...(starlinkOutage === null ? {} : { system: { alerts: { starlinkOutage }, atMs: now } }),
    };
    await drainObstruction(store, client).catch(() => {});
    const { transitions, open } = await recordAlerts(store, observation, now);
    await recordOutageReports(store, open, transitions, now, silence.endedWatchedMs).catch(
      () => {},
    );
    const meters = await runMeters(store, await loadOdometer(store), androidMeterHost, now, router.blocked);
    maybeNotifyTransitions([...transitions, ...meters.transitions]);
  } catch {
    // Best-effort periodic drain
  } finally {
    drainInFlight = false;
  }
}

/** Handles all /api/* requests in-process against IndexedDB + native Wi-Fi IP. */
export const androidApiTransport: ApiTransport = async (path, init) => {
  const url = new URL(path, "http://android.local");
  if (url.pathname === "/api/whoami") {
    const ip = androidBridge()?.getSelfIp() ?? "";
    return new Response(JSON.stringify({ ip: ip || null }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  const store = await getStore();
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? init.body : undefined;
  const reply = await routeApiRequest(store, path, new Date(), method, body, androidMeterHost);
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { "content-type": "application/json" },
  });
};

/** Starts the periodic 30s historian drain and 1 Hz live client sampler. */
export function startAndroidRecorder(): () => void {
  void drainOnce();
  const drainTimer = setInterval(() => {
    void drainOnce();
  }, DRAIN_INTERVAL_MS);

  // Live 1 Hz client sampler (same as extension/lib/clientSampler.ts) with
  // automatic backoff when the router is unreachable (e.g. on mobile data).
  const tracker = new ThroughputTracker();
  const routerPromise = DishClient.load("router").then(chargeToSelf);
  let pollInFlight = false;
  let routerBackoffUntilMs = 0;
  let latest: ClientSampleRow[] = [];

  const pollTimer = setInterval(() => {
    if (pollInFlight || document.visibilityState !== "visible") return;
    if (Date.now() < routerBackoffUntilMs) return;
    pollInFlight = true;
    void routerPromise
      .then((router) => router.getWifiClients(AbortSignal.timeout(SAMPLER_POLL_TIMEOUT_MS)))
      .then((clients) => {
        routerBackoffUntilMs = 0;
        latest = buildSamples(clients, tracker, Date.now());
      })
      .catch(() => {
        routerBackoffUntilMs = Date.now() + 10_000;
      })
      .finally(() => {
        pollInFlight = false;
      });
  }, SAMPLER_POLL_MS);

  const recordTimer = setInterval(() => {
    if (latest.length === 0) return;
    const batch = latest;
    latest = [];
    void getStore()
      .then((store) => store.putClientSamples(batch, Date.now()))
      .catch(() => {});
  }, SAMPLER_RECORD_MS);

  const handleResume = () => {
    if (document.visibilityState === "hidden") return;
    routerBackoffUntilMs = 0;
    void drainOnce();
  };
  document.addEventListener("visibilitychange", handleResume);
  window.addEventListener("dishydroid:resume", handleResume);

  return () => {
    document.removeEventListener("visibilitychange", handleResume);
    window.removeEventListener("dishydroid:resume", handleResume);
    clearInterval(drainTimer);
    clearInterval(pollTimer);
    clearInterval(recordTimer);
  };
}
