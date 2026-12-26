// Host-agnostic client for the user's own starlink.com account. It holds the
// session cookie, refreshes the short-lived Access.V1 token, and serves the
// /cloud/* routes the UI reads. The transport (fetch) and the cookie store are
// injected, so each host binds its own: the dev server a file + Node fetch, the
// Electron main process the OS keychain + net.fetch, the extension chrome.cookies.
//
// This is separate from the historian on purpose: cloud data needs only the
// internet and a cookie, and must not depend on the dish poller's health.

import { GrpcWebError, grpcWebUnaryCall } from "../core/grpcWeb";
import type { DishConfigJson } from "../core/dishClient";
import type { DishRemoteAction } from "../core/dishConfigUpdate";
import type { RouterClientUpdate } from "../core/routerClientUpdate";
import {
  meshNameRefusal,
  normalizeNameservers,
  type RouterConfigUpdate,
} from "../core/routerConfigUpdate";
import { networksUpdateRefusal } from "../core/routerNetworks";
import { LocalizedError } from "../core/i18n/errors";

const AUTH_URL = "https://api.starlink.com/auth-rp/auth/user";
const API = "https://starlink.com/api";
const DEVICE_HANDLE = `${API}/SpaceX.API.Device.Device/Handle`;
const REFRESH_TTL_MS = 60_000; // the Access.V1 token is short-lived; refresh at most this often
const IDS_TTL_MS = 5 * 60_000; // account/service-line numbers change ~never; cache across routes
/** Whether a refused write may simply be sent again. A networks change carries a
 *  `networks` block read before the first try, so repeating it would write back
 *  a snapshot that is no longer current; the others name one field and nothing
 *  else, so sending the same value twice is the same as sending it once. */
function retriesWhenMissing(update: RouterConfigUpdate): boolean {
  return (
    update.kind === "bypass" ||
    update.kind === "customDns" ||
    update.kind === "factoryReset" ||
    update.kind === "reboot"
  );
}

/** The account has not named a router this write could target. Nothing is wrong
 *  with the session or the connection: the telemetry feed is momentarily empty,
 *  and it fills in again on its own — so this must not read as a fault. */
export class ControllerUnknownError extends Error {
  constructor() {
    super("Starlink has not reported a router on this account yet");
    this.name = "ControllerUnknownError";
  }
}

export class DishUnknownError extends Error {
  constructor() {
    super("Starlink has not reported a dish on this account yet");
    this.name = "DishUnknownError";
  }
}

/** The account session is gone or expired — the UI must prompt a reconnect, NOT
 *  show a generic "check your internet". Distinct from a real upstream fault. */
export class SessionExpiredError extends Error {
  constructor() {
    super("Starlink session expired or not connected");
    this.name = "SessionExpiredError";
  }
}

/** A failure raised by the write itself rather than by anything leading up to it.
 *  Carried on the error because a session miss retries the whole attempt, and a
 *  flag set by an earlier one would still be standing. */
class DispatchFailure extends Error {
  constructor(readonly reason: unknown) {
    super("router config write failed");
    this.name = "DispatchFailure";
  }
}

export interface CloudResult {
  status: number;
  body: unknown;
}

export interface CloudHandlerOptions {
  /** Injected for tests / non-Node hosts; defaults to global fetch. */
  fetch?: typeof fetch;
  /** Cookie persistence — host-wired (dev: a file; Electron: the OS keychain).
   *  Absent readCookie means "no session", so the UI reads as not connected. */
  readCookie?: () => string | null;
  writeCookie?: (cookie: string) => void;
  clearCookie?: () => void;
  /** How long to let a just-installed session settle before the one retry. On the
   *  extension the cookie rides a declarativeNetRequest rule, and a rule set
   *  microseconds earlier is not reliably applied to the very next worker fetch;
   *  the pause gives it a beat to take. Injected so tests retry without waiting. */
  retryDelayMs?: number;
  /** Maximum time for each remote router mutation attempt. */
  deviceCallTimeoutMs?: number;
  /** How long to wait for a device session to come back before trying again.
   *  Injected so tests retry without waiting. */
  deviceRetryDelayMs?: number;
  /** Drop the transport's own cached state, for hosts that keep any. */
  forgetHosts?: () => void;
  /** Trusted host callback: reads what the write must preserve — through the same
   *  gateway, against the target this handler resolved from the account — and
   *  encodes exactly one client update. Renderer-provided protobuf is never
   *  accepted. Touching no LAN is what lets a bypassed router, invisible on the
   *  local network by definition, still have its devices paused and renamed. */
  prepareDeviceUpdate?: (
    update: RouterClientUpdate,
    targetId: string,
    callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
  ) => Promise<Uint8Array>;
  /** Trusted host callback: reads the dish's identity (or uses cloud targetId)
   *  and encodes exactly one config change. Renderer-provided protobuf is never
   *  accepted. */
  prepareDishConfigUpdate?: (changes: DishConfigJson, targetId?: string) => Promise<Uint8Array>;
  /** Trusted host callback: reads dish config through the cloud gateway. */
  readDishConfig?: (
    targetId: string,
    callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
  ) => Promise<unknown>;
  /** Trusted host callback: reads live dish status through the cloud gateway. */
  readDishStatus?: (
    targetId: string,
    callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
  ) => Promise<unknown>;
  /** Trusted host callback: reads dish obstruction map through the cloud gateway. */
  readDishObstructionMap?: (
    targetId: string,
    callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
  ) => Promise<unknown>;
  /** Trusted host callback: encodes a remote dish maintenance action. */
  prepareDishAction?: (action: DishRemoteAction, targetId: string) => Promise<Uint8Array>;
  /** Trusted host callback: encodes exactly one router config change against the
   *  target this handler resolved from the account. Unlike the callbacks above it
   *  reads nothing from the LAN, which is what lets a bypassed router — invisible
   *  on the local network by definition — still be configured. */
  prepareRouterConfigUpdate?: (
    update: RouterConfigUpdate,
    targetId: string,
    /** Sends one encoded request through the same authenticated gateway and
     *  returns the raw reply. A networks change needs it: the write has to carry
     *  the network block the router currently reports. */
    callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
  ) => Promise<Uint8Array>;
  /** Trusted host callback: reads the connected-device roster through the same
   *  gateway — the one reader that answers away from home, and for a router the
   *  LAN cannot see. */
  readRouterClients?: (
    targetId: string,
    callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
  ) => Promise<unknown[]>;
  /** Trusted host callback: reads the router's whole WiFi config through the same
   *  gateway — SSIDs, mesh nodes, saved device names. */
  readRouterConfig?: (
    targetId: string,
    callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
  ) => Promise<unknown>;
}

/** The durable half of the session — without it a token refresh can't happen, so
 *  a session missing it is definitely not usable. */
const SSO_COOKIE_RE = /Starlink\.Com\.Sso=/;

/** Every Set-Cookie on a response. A browser's fetch hides them (the extension
 *  leans on the browser's own jar instead), so there this is always empty. */
function setCookiesOf(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

function isExpiredCookie(attributes: readonly string[], nowMs: number): boolean {
  let expiresMs: number | null = null;
  for (const attribute of attributes) {
    const separator = attribute.indexOf("=");
    if (separator < 0) continue;
    const key = attribute.slice(0, separator).trim().toLowerCase();
    const value = attribute.slice(separator + 1).trim();
    // Max-Age outranks Expires when both are set.
    if (key === "max-age") return Number(value) <= 0;
    if (key === "expires") expiresMs = Date.parse(value);
  }
  return expiresMs !== null && Number.isFinite(expiresMs) && expiresMs <= nowMs;
}

/**
 * Apply a response's Set-Cookies to a Cookie header the way a browser's jar would:
 * same name replaces, a new name is added, an expired one is removed. Starlink
 * splits a token too large for one cookie into a `chunks-N` marker plus
 * `…C1`…`CN` pieces, all re-sent on every refresh; keeping only the marker pairs
 * it with stale pieces, which the account API rejects.
 */
export function mergeSetCookies(
  cookieHeader: string,
  setCookies: readonly string[],
  nowMs: number = Date.now(),
): string {
  if (setCookies.length === 0) return cookieHeader;
  const jar = new Map<string, string>();
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    jar.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  for (const line of setCookies) {
    const [pair, ...attributes] = line.split(";");
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    const name = pair.slice(0, separator).trim();
    if (isExpiredCookie(attributes, nowMs)) jar.delete(name);
    else jar.set(name, pair.slice(separator + 1).trim());
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

/** Answered wherever a router has to be named, so every surface says the same
 *  waitable thing rather than reporting an outage. */
const NO_CONTROLLER: CloudResult = {
  status: 503,
  body: {
    error: "router_not_reported",
    message:
      "Starlink hasn't reported your router yet, so there's nothing to send this to. Try again once it checks in.",
  },
};

const NOT_CONNECTED: CloudResult = {
  status: 428,
  body: {
    error: "not_connected",
    message: "An authorized account is required — sign in to use this feature.",
  },
};

/** Finite number or undefined — a missing legend field yields Number(undefined)
 *  = NaN, which otherwise leaks to the UI as "NaN%"/"NaN". */
function num(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Per-device live stats from the telemetry feed, keyed by full DeviceId
 *  ("ut<uuid>" for dishes, "Router-<hex>" for routers). The service-line detail
 *  carries none of this (software/hardware version, uptime, clients, hops,
 *  bypass) nor the freshness timestamp the online/offline dot needs. Exported
 *  for direct testing of the missing-field / NaN-guard behaviour. */
export function deviceTelemetryFrom(telemetry: unknown): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  const data = (
    telemetry as {
      data?: { columnNamesByDeviceType?: Record<string, string[]>; values?: unknown[][] };
    }
  )?.data;
  if (!data?.values || !data.columnNamesByDeviceType) return out;
  for (const row of data.values) {
    const kind = row[0];
    const legend: string[] | undefined = data.columnNamesByDeviceType[kind as string];
    if (!legend) continue;
    const get = (name: string): unknown => row[legend.indexOf(name)];
    const id = String(get("DeviceId") ?? "");
    if (!id) continue;
    const timestampMs = (num(get("UtcTimestampNs")) ?? 0) / 1e6;
    if (kind === "u") {
      out[id] = {
        kind: "dish",
        timestampMs,
        softwareVersion: get("RunningSoftwareVersion"),
        uptimeS: num(get("Uptime")),
        obstructionPct: num(get("ObstructionPercentTime")),
        signalQuality: num(get("SignalQuality")),
      };
    } else if (kind === "r") {
      out[id] = {
        kind: "router",
        timestampMs,
        hardwareVersion: get("WifiHardwareVersion"),
        softwareVersion: get("WifiSoftwareVersion"),
        uptimeS: num(get("WifiUptimeS")),
        clients: num(get("Clients")),
        hops: num(get("WifiHopsFromController")),
        isRepeater: get("WifiIsRepeater") === true,
        isBypassed: get("WifiIsBypassed") === true,
      };
    }
  }
  return out;
}

interface ServiceLineResult {
  serviceLineNumber?: string;
  accountReferenceId?: string;
  nickname?: string;
  active?: boolean;
}

export interface CloudServiceLineSummary {
  serviceLineNumber: string;
  accountReferenceId: string;
  nickname?: string;
  active?: boolean;
  address?: string;
  dishId?: string;
  routerId?: string;
  online?: boolean;
}

/** Host-agnostic cloud client: holds the session cookie + short-lived-token
 *  refresh and serves the /cloud/* routes. State is per-instance so tests get a
 *  clean client each time. */
export function createCloudHandler(options: CloudHandlerOptions = {}) {
  const doFetch = options.fetch ?? fetch;
  const readCookie = options.readCookie ?? (() => null);
  const writeCookie = options.writeCookie ?? (() => {});
  const clearCookie = options.clearCookie ?? (() => {});
  const retryDelayMs = options.retryDelayMs ?? 150;
  const deviceCallTimeoutMs = options.deviceCallTimeoutMs ?? 15_000;
  // Spaces the one retry past the 6s blink measured on hardware: with a refusal's
  // own ~1.2s counted, the second and last attempt goes out at roughly 6.2s.
  const deviceRetryDelayMs = options.deviceRetryDelayMs ?? 5_000;
  const prepareDeviceUpdate = options.prepareDeviceUpdate;
  const prepareDishConfigUpdate = options.prepareDishConfigUpdate;
  const readDishConfig = options.readDishConfig;
  const readDishStatus = options.readDishStatus;
  const readDishObstructionMap = options.readDishObstructionMap;
  const prepareDishAction = options.prepareDishAction;
  const prepareRouterConfigUpdate = options.prepareRouterConfigUpdate;
  const readRouterClients = options.readRouterClients;
  const readRouterConfig = options.readRouterConfig;
  const forgetHosts = options.forgetHosts;

  let cachedCookie: string | null = null;
  let cachedAt = 0;
  let refreshInFlight: Promise<string | null> | null = null;
  let cachedIds: { acc: string; sl: string } | null = null;
  let cachedIdsAt = 0;
  let cachedControllerId: string | null = null;
  let cachedControllerIdAt = 0;
  let cachedDishId: string | null = null;
  let cachedDishIdAt = 0;
  let selectedServiceLine: string | null = null;
  let selectedDishId: string | null = null;
  let selectedRouterId: string | null = null;
  let allowedRouterIds: Set<string> | null = null;
  let cachedServiceLines: CloudServiceLineSummary[] | null = null;
  let cachedServiceLinesAt = 0;
  let deviceMutationTail: Promise<void> = Promise.resolve();

  function forgetLineCache() {
    cachedIds = null;
    cachedIdsAt = 0;
    cachedControllerId = null;
    cachedControllerIdAt = 0;
    cachedDishId = null;
    cachedDishIdAt = 0;
    allowedRouterIds = null;
  }

  function forgetSession() {
    cachedCookie = null;
    cachedAt = 0;
    forgetLineCache();
    selectedServiceLine = null;
    selectedDishId = null;
    selectedRouterId = null;
    cachedServiceLines = null;
    cachedServiceLinesAt = 0;
  }

  /** Everything a restart would drop. A device the gateway says it cannot reach
   *  is the one case where our own cached answers are the likelier fault: a
   *  target learned during a flip can name a mesh node that is never connected,
   *  and no amount of asking again fixes an id. */
  function forgetEverythingLearned(): void {
    forgetSession();
    forgetHosts?.();
  }

  /** Swap in a freshly-minted Access.V1 (the webagg/telemetryagg calls 401
   *  without it). `force` busts the 60s cache after a mid-flight token expiry.
   *  Concurrent callers share one in-flight refresh so opening a surface fires
   *  one auth/user. */
  async function freshCookie(force = false, abortSignal?: AbortSignal): Promise<string | null> {
    const base = readCookie();
    if (!base) return null;
    if (!force && cachedCookie && Date.now() - cachedAt < REFRESH_TTL_MS) return cachedCookie;
    if (!force && refreshInFlight && !abortSignal) return refreshInFlight;

    const refresh = (async () => {
      const authResponse = await doFetch(AUTH_URL, {
        headers: { cookie: base },
        signal: abortSignal,
      });
      // A dead SSO session answers the refresh itself with 401/403 — that's a
      // reconnect, not an upstream failure. Surface it as such.
      if (authResponse.status === 401 || authResponse.status === 403) {
        forgetSession();
        throw new SessionExpiredError();
      }
      const merged = mergeSetCookies(base, setCookiesOf(authResponse));
      // Persisted so the next launch starts from what Starlink last issued. A
      // store that can't be written still leaves this session working from memory.
      if (merged !== base) {
        try {
          writeCookie(merged);
        } catch {
          // keep going on the in-memory copy
        }
      }
      cachedCookie = merged;
      cachedAt = Date.now();
      return cachedCookie;
    })();

    // Bounded mutations use their own abortable refresh rather than inheriting
    // an unrelated, potentially stalled shared read request.
    if (abortSignal) return refresh;
    refreshInFlight = refresh.finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  /** Run a sequence of cloud calls with a valid token, healing one transient
   *  session miss. A SessionExpiredError is raised both when the short-lived token
   *  ages out mid-flight and when the session cookie has not yet reached this
   *  fetch — the extension delivers it via a rule that lands a beat after it is
   *  set, so a just-connected account or a just-woken worker misses the first
   *  auth/user. The recovery is the same for both: pause, force one fresh refresh,
   *  and try once more. A genuinely dead session throws again on that retry and
   *  surfaces as not-connected. The initial refresh is inside the retry because
   *  that first auth/user is exactly where the late cookie bites. */
  async function withFreshCookie<T>(
    run: (cookie: string) => Promise<T>,
    abortSignal?: AbortSignal,
  ): Promise<T> {
    const attempt = async (force: boolean): Promise<T> => {
      const cookie = await freshCookie(force, abortSignal);
      if (!cookie) throw new SessionExpiredError();
      return run(cookie);
    };
    try {
      return await attempt(false);
    } catch (error) {
      if (!(error instanceof SessionExpiredError)) throw error;
      if (retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      return attempt(true);
    }
  }

  async function apiGet(path: string, cookie: string, abortSignal?: AbortSignal): Promise<unknown> {
    const response = await doFetch(`${API}${path}`, {
      headers: { cookie, accept: "application/json" },
      signal: abortSignal,
    });
    if (response.status === 401 || response.status === 403) throw new SessionExpiredError();
    if (!response.ok) throw new Error(`GET ${path} → HTTP ${response.status}`);
    return response.json();
  }

  async function apiPost(
    path: string,
    cookie: string,
    body: unknown,
    abortSignal?: AbortSignal,
  ): Promise<unknown> {
    const response = await doFetch(`${API}${path}`, {
      method: "POST",
      headers: { cookie, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: abortSignal,
    });
    if (response.status === 401 || response.status === 403) throw new SessionExpiredError();
    if (!response.ok) throw new Error(`POST ${path} → HTTP ${response.status}`);
    return response.json();
  }

  /** Account identity lives on the auth host, not the /api proxy. */
  async function fetchIdentity(cookie: string): Promise<unknown> {
    const response = await doFetch(AUTH_URL, { headers: { cookie, accept: "application/json" } });
    if (response.status === 401 || response.status === 403) throw new SessionExpiredError();
    if (!response.ok) throw new Error(`auth/user → HTTP ${response.status}`);
    return response.json();
  }

  /** Identity is optional to the account panel — a dead session must still leave
   *  plan and address readable — but a transient miss while a just-connected
   *  session settles should heal rather than leave Name/Email blank until a manual
   *  reload. A session miss retries once behind a forced token refresh, the same
   *  recovery withFreshCookie gives the calls that aren't wrapped here; only a
   *  genuine failure degrades to null. Hosts that rotate their token out of band
   *  (the extension re-reads the cookie jar the auth call repopulates) finish this
   *  heal on their own follow-up read. */
  async function resilientIdentity(cookie: string): Promise<unknown | null> {
    try {
      return await fetchIdentity(cookie);
    } catch (error) {
      if (!(error instanceof SessionExpiredError)) return null;
      if (retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      const refreshed = await freshCookie(true).catch(() => null);
      if (!refreshed) return null;
      return fetchIdentity(refreshed).catch(() => null);
    }
  }

  /** Resolve the account number + active/selected service line the UI hangs everything
   *  off. Cached briefly so /cloud/account and /cloud/usage don't each re-list. */
  async function resolveIds(
    cookie: string,
    abortSignal?: AbortSignal,
  ): Promise<{ acc: string; sl: string }> {
    if (cachedIds && Date.now() - cachedIdsAt < IDS_TTL_MS) return cachedIds;
    const list = (await apiGet(
      "/webagg/v2/accounts/service-lines?limit=100&page=0&isConverting=false&serviceAddressId=&onlyActive=false&searchString=&onlyNoUts=false",
      cookie,
      abortSignal,
    )) as { content?: { results?: ServiceLineResult[] } };
    const results = list.content?.results ?? [];
    const chosen =
      (selectedServiceLine
        ? results.find((r) => r.serviceLineNumber === selectedServiceLine)
        : undefined) ??
      results.find((r) => r.active !== false) ??
      results[0];
    if (!chosen?.serviceLineNumber || !chosen?.accountReferenceId) {
      throw new Error("no service line on this account");
    }
    cachedIds = { acc: chosen.accountReferenceId, sl: chosen.serviceLineNumber };
    cachedIdsAt = Date.now();
    return cachedIds;
  }

  function rememberLineRouters(serviceLine: unknown): void {
    const terminals = (
      serviceLine as {
        content?: {
          userTerminals?: { userTerminalId?: string; routers?: { routerId?: string }[] }[];
        };
      }
    )?.content?.userTerminals;
    if (!Array.isArray(terminals)) return;
    const ids = new Set<string>();
    for (const ut of terminals) {
      if (selectedDishId) {
        const raw = ut.userTerminalId?.trim();
        const full = raw ? (raw.startsWith("ut") ? raw : `ut${raw}`) : "";
        if (full && full !== selectedDishId) continue;
      }
      for (const r of ut.routers ?? []) {
        if (r.routerId) ids.add(r.routerId);
      }
    }
    if (ids.size > 0) allowedRouterIds = ids;
  }

  /**
   * The router to configure, named by the account rather than by the LAN.
   */
  async function resolveControllerId(
    cookie: string,
    abortSignal?: AbortSignal,
    cached = true,
  ): Promise<string> {
    if (selectedRouterId?.startsWith("Router-")) return selectedRouterId;
    if (cached && cachedControllerId && Date.now() - cachedControllerIdAt < IDS_TTL_MS) {
      return cachedControllerId;
    }
    const { acc, sl } = await resolveIds(cookie, abortSignal);
    if (!allowedRouterIds) {
      const lineDetail = await apiGet(`/webagg/v2/accounts/service-line/${sl}`, cookie, abortSignal).catch(
        () => null,
      );
      if (lineDetail) rememberLineRouters(lineDetail);
    }
    const telemetry = await apiPost(
      "/device-data/cache/v1/telemetry",
      cookie,
      { accountNumber: acc },
      abortSignal,
    );
    if (!rememberController(telemetry, true)) throw new ControllerUnknownError();
    return cachedControllerId as string;
  }

  function rememberController(telemetry: unknown, lastResort = false): boolean {
    if (selectedRouterId?.startsWith("Router-")) {
      cachedControllerId = selectedRouterId;
      cachedControllerIdAt = Date.now();
      return true;
    }
    const allRouters = Object.entries(deviceTelemetryFrom(telemetry)).filter(
      ([, device]) => device.kind === "router",
    );
    const scoped =
      allowedRouterIds && allowedRouterIds.size > 0
        ? allRouters.filter(([id]) => allowedRouterIds!.has(id))
        : allRouters;
    const routers = scoped.length > 0 ? scoped : allRouters;
    const controller =
      routers.find(([, device]) => device.hops === 0) ??
      (lastResort && routers.length === 1 ? routers[0] : undefined);
    if (!controller) return false;
    cachedControllerId = controller[0];
    cachedControllerIdAt = Date.now();
    return true;
  }

  function rememberDish(telemetry: unknown, serviceLine?: unknown): boolean {
    if (selectedDishId?.startsWith("ut")) {
      cachedDishId = selectedDishId;
      cachedDishIdAt = Date.now();
      return true;
    }
    const terminals = (
      serviceLine as { content?: { userTerminals?: { userTerminalId?: string; active?: boolean }[] } }
    )?.content?.userTerminals;
    if (Array.isArray(terminals) && terminals.length > 0) {
      const picked = terminals.find((t) => t.active !== false) ?? terminals[0];
      const rawId = picked?.userTerminalId?.trim();
      if (rawId) {
        cachedDishId = rawId.startsWith("ut") ? rawId : `ut${rawId}`;
        cachedDishIdAt = Date.now();
        return true;
      }
    }
    const dishes = Object.entries(deviceTelemetryFrom(telemetry)).filter(
      ([id, device]) => device.kind === "dish" && id.startsWith("ut"),
    );
    if (dishes.length > 0) {
      dishes.sort(
        (a, b) => Number(b[1].timestampMs ?? 0) - Number(a[1].timestampMs ?? 0),
      );
      cachedDishId = dishes[0][0];
      cachedDishIdAt = Date.now();
      return true;
    }
    return false;
  }

  async function resolveDishId(
    cookie: string,
    abortSignal?: AbortSignal,
    cached = true,
  ): Promise<string> {
    if (selectedDishId?.startsWith("ut")) return selectedDishId;
    if (cached && cachedDishId && Date.now() - cachedDishIdAt < IDS_TTL_MS) {
      return cachedDishId;
    }
    const { acc, sl } = await resolveIds(cookie, abortSignal);
    const serviceLine = await apiGet(`/webagg/v2/accounts/service-line/${sl}`, cookie, abortSignal).catch(
      () => null,
    );
    if (serviceLine) {
      rememberLineRouters(serviceLine);
      if (rememberDish(null, serviceLine)) return cachedDishId as string;
    }
    const telemetry = await apiPost(
      "/device-data/cache/v1/telemetry",
      cookie,
      { accountNumber: acc },
      abortSignal,
    ).catch(() => null);
    if (telemetry && rememberDish(telemetry)) return cachedDishId as string;
    throw new DishUnknownError();
  }

  async function listServiceLines(
    cookie: string,
    abortSignal?: AbortSignal,
  ): Promise<CloudServiceLineSummary[]> {
    if (cachedServiceLines && Date.now() - cachedServiceLinesAt < IDS_TTL_MS) {
      return cachedServiceLines;
    }
    const list = (await apiGet(
      "/webagg/v2/accounts/service-lines?limit=100&page=0&isConverting=false&serviceAddressId=&onlyActive=false&searchString=&onlyNoUts=false",
      cookie,
      abortSignal,
    )) as { content?: { results?: ServiceLineResult[] } };
    const results = (list.content?.results ?? []).filter(
      (r): r is Required<Pick<ServiceLineResult, "serviceLineNumber" | "accountReferenceId">> &
        ServiceLineResult => Boolean(r.serviceLineNumber && r.accountReferenceId),
    );
    if (results.length === 0) return [];

    const acc = results[0].accountReferenceId;
    const telemetry = await apiPost(
      "/device-data/cache/v1/telemetry",
      cookie,
      { accountNumber: acc },
      abortSignal,
    ).catch(() => null);
    const telMap = deviceTelemetryFrom(telemetry);
    const nowMs = Date.now();
    const FRESH_MS = 10 * 60_000;

    // Fetch details for up to 12 service lines in parallel to discover terminals/routers/addresses.
    const limited = results.slice(0, 12);
    const details = await Promise.all(
      limited.map((row) =>
        apiGet(`/webagg/v2/accounts/service-line/${row.serviceLineNumber}`, cookie, abortSignal).catch(
          () => null,
        ),
      ),
    );

    const summaries: CloudServiceLineSummary[] = [];
    for (let i = 0; i < limited.length; i++) {
      const row = limited[i];
      const detail = details[i] as {
        content?: {
          nickname?: string;
          serviceAddress?: { formattedAddress?: string; locality?: string; region?: string };
          userTerminals?: {
            userTerminalId?: string;
            active?: boolean;
            routers?: { routerId?: string }[];
          }[];
        };
      } | null;
      const content = detail?.content;
      const address =
        content?.serviceAddress?.formattedAddress ??
        ([content?.serviceAddress?.locality, content?.serviceAddress?.region]
          .filter(Boolean)
          .join(", ") ||
          undefined);
      const nickname = row.nickname ?? content?.nickname;
      const terminals = content?.userTerminals ?? [];

      if (terminals.length === 0) {
        summaries.push({
          serviceLineNumber: row.serviceLineNumber,
          accountReferenceId: row.accountReferenceId,
          nickname,
          active: row.active,
          address,
        });
        continue;
      }

      for (const ut of terminals) {
        const rawUt = ut.userTerminalId?.trim();
        const dishId = rawUt ? (rawUt.startsWith("ut") ? rawUt : `ut${rawUt}`) : undefined;
        const routerId = ut.routers?.[0]?.routerId;
        const dishTel = dishId ? telMap[dishId] : undefined;
        const ts = Number(dishTel?.timestampMs ?? 0);
        const online = ts > 0 && nowMs - ts < FRESH_MS;
        summaries.push({
          serviceLineNumber: row.serviceLineNumber,
          accountReferenceId: row.accountReferenceId,
          nickname,
          active: ut.active ?? row.active,
          address,
          dishId,
          routerId,
          online,
        });
      }
    }

    cachedServiceLines = summaries;
    cachedServiceLinesAt = Date.now();
    return summaries;
  }

  async function withDishGateway<T>(
    run: (
      targetId: string,
      callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
    ) => Promise<T>,
  ): Promise<T> {
    const abortSignal = AbortSignal.timeout(deviceCallTimeoutMs);
    return withFreshCookie(async (cookie) => {
      const targetId = await resolveDishId(cookie, abortSignal);
      return run(targetId, (requestBytes) =>
        grpcWebUnaryCall(DEVICE_HANDLE, requestBytes, abortSignal, {
          fetch: doFetch,
          headers: { cookie },
        }),
      );
    }, abortSignal);
  }

  /** Run one bounded read against the account's controller: resolve the target,
   *  hand the callback a gateway bound to a fresh token, and let a session miss
   *  heal the way every other call here does. */
  async function withRouterGateway<T>(
    run: (
      targetId: string,
      callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
    ) => Promise<T>,
  ): Promise<T> {
    const abortSignal = AbortSignal.timeout(deviceCallTimeoutMs);
    return withFreshCookie(async (cookie) => {
      const targetId = await resolveControllerId(cookie, abortSignal);
      return run(targetId, (requestBytes) =>
        grpcWebUnaryCall(DEVICE_HANDLE, requestBytes, abortSignal, {
          fetch: doFetch,
          headers: { cookie },
        }),
      );
    }, abortSignal);
  }

  /** `route` is the path without query, e.g. "/cloud/account". */
  async function handle(route: string): Promise<CloudResult> {
    if (!readCookie()) return NOT_CONNECTED;
    try {
      if (route === "/cloud/service-lines") {
        const lines = await withFreshCookie((cookie) => listServiceLines(cookie));
        return {
          status: 200,
          body: {
            lines,
            selectedServiceLine,
            selectedDishId,
          },
        };
      }
      if (route === "/cloud/account") {
        const body = await withFreshCookie(async (cookie) => {
          const { acc, sl } = await resolveIds(cookie);
          const [identity, serviceLine, telemetry] = await Promise.all([
            resilientIdentity(cookie),
            apiGet(`/webagg/v2/accounts/service-line/${sl}`, cookie),
            apiPost("/device-data/cache/v1/telemetry", cookie, { accountNumber: acc }).catch(
              () => null,
            ),
          ]);
          rememberLineRouters(serviceLine);
          if (telemetry) rememberController(telemetry);
          rememberDish(telemetry, serviceLine);
          return { identity, serviceLine, deviceTelemetry: deviceTelemetryFrom(telemetry) };
        });
        return { status: 200, body };
      }
      if (route === "/cloud/usage") {
        const body = await withFreshCookie(async (cookie) => {
          const { acc, sl } = await resolveIds(cookie);
          return apiGet(
            `/telemetryagg/v1/data-usage/account/${acc}/service-line/${sl}/annotated`,
            cookie,
          );
        });
        return { status: 200, body };
      }
      if (route === "/cloud/telemetry") {
        const body = await withFreshCookie(async (cookie) => {
          const { acc } = await resolveIds(cookie);
          return apiPost("/device-data/cache/v1/telemetry", cookie, { accountNumber: acc });
        });
        return { status: 200, body };
      }
      // The roster the LAN normally serves, sourced from the account instead. It
      // is the same list — the router reports its devices to Starlink whether or
      // not this machine can reach it — so it answers the two cases the LAN read
      // cannot: away from home, and a router the local network cannot see.
      if (route === "/cloud/router-clients") {
        if (!readRouterClients)
          return { status: 503, body: { error: "router_clients_unavailable" } };
        const clients = await withRouterGateway(readRouterClients);
        return { status: 200, body: { clients } };
      }
      // GET reads the config the writes on this route change. Names, mesh nodes,
      // and SSIDs all live here, so a roster read from the account has somewhere
      // to get them from.
      if (route === "/cloud/router-config") {
        if (!readRouterConfig) return { status: 503, body: { error: "router_config_unavailable" } };
        const wifiConfig = await withRouterGateway(readRouterConfig);
        return { status: 200, body: { wifiConfig } };
      }
      if (route === "/cloud/dish-config") {
        if (!readDishConfig) return { status: 503, body: { error: "dish_config_unavailable" } };
        const dishConfig = await withDishGateway(readDishConfig);
        return { status: 200, body: { dishConfig } };
      }
      if (route === "/cloud/dish-status") {
        if (!readDishStatus) return { status: 503, body: { error: "dish_status_unavailable" } };
        const dishStatus = await withDishGateway(readDishStatus);
        return { status: 200, body: { dishStatus } };
      }
      if (route === "/cloud/dish-obstruction") {
        if (!readDishObstructionMap)
          return { status: 503, body: { error: "dish_obstruction_unavailable" } };
        const obstructionMap = await withDishGateway(readDishObstructionMap);
        return { status: 200, body: { obstructionMap } };
      }
      return { status: 404, body: { error: "unknown_cloud_route", route } };
    } catch (error) {
      // A dead session is a reconnect prompt (428), not a network fault (502).
      if (error instanceof SessionExpiredError) return NOT_CONNECTED;
      if (error instanceof ControllerUnknownError) return NO_CONTROLLER;
      if (error instanceof DishUnknownError) {
        return {
          status: 503,
          body: {
            error: "dish_not_reported",
            message: "Starlink hasn't reported your dish on this account yet.",
          },
        };
      }
      return { status: 502, body: { error: "upstream_failed", message: (error as Error).message } };
    }
  }

  /** Persist a session and confirm it actually authenticates, so a bad one gets
   *  immediate feedback rather than a broken-looking account later. */
  async function connect(cookie: string): Promise<CloudResult> {
    const trimmed = (cookie ?? "").trim();
    if (!SSO_COOKIE_RE.test(trimmed)) {
      return {
        status: 400,
        body: {
          error: "bad_cookie",
          message: "That doesn't look like a Starlink session — it must include Starlink.Com.Sso.",
        },
      };
    }
    try {
      writeCookie(trimmed);
    } catch (error) {
      return {
        status: 500,
        body: { error: "cookie_store_failed", message: (error as Error).message },
      };
    }
    forgetSession();
    try {
      await withFreshCookie((c) => resolveIds(c));
      return { status: 200, body: { ok: true } };
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        return {
          status: 428,
          body: {
            error: "not_connected",
            message: "That session didn't authenticate — sign in at starlink.com again.",
          },
        };
      }
      return { status: 502, body: { error: "upstream_failed", message: (error as Error).message } };
    }
  }

  function disconnect(): CloudResult {
    clearCookie();
    forgetSession();
    return { status: 200, body: { ok: true } };
  }

  async function applyClientUpdate(update: RouterClientUpdate): Promise<CloudResult> {
    if (!readCookie()) return NOT_CONNECTED;
    try {
      // This callback reads the full client-config list. Keep preparation and
      // the corresponding write in one serialized critical section so a later
      // mutation cannot be built from a snapshot predating an earlier write.
      if (!prepareDeviceUpdate)
        return { status: 503, body: { error: "device_update_unavailable" } };
      await withRouterGateway(async (targetId, callGateway) => {
        const requestBytes = await prepareDeviceUpdate(update, targetId, callGateway);
        try {
          await callGateway(requestBytes);
        } catch (error) {
          if (error instanceof GrpcWebError && error.grpcStatus === 16)
            throw new SessionExpiredError();
          throw error;
        }
      });
      return { status: 200, body: { ok: true } };
    } catch (error) {
      if (error instanceof SessionExpiredError) return NOT_CONNECTED;
      if (error instanceof ControllerUnknownError) return NO_CONTROLLER;
      if (error instanceof DOMException && error.name === "TimeoutError") {
        return {
          status: 504,
          body: {
            error: "device_call_timeout",
            message: "Starlink did not answer the device update in time. Try again.",
          },
        };
      }
      return {
        status: 502,
        body: { error: "device_call_failed", message: (error as Error).message },
      };
    }
  }

  /** The renderer names a device and a change, never protobuf. Anything outside
   *  these shapes is refused before the router is read. */
  function validUpdate(update: RouterClientUpdate): boolean {
    if (update?.kind === "pause")
      return (
        Number.isInteger(update.clientId) &&
        update.clientId >= 0 &&
        update.clientId <= 0xffff_ffff &&
        typeof update.paused === "boolean"
      );
    if (update?.kind === "rename")
      return (
        Number.isInteger(update.clientId) &&
        update.clientId >= 0 &&
        update.clientId <= 0xffff_ffff &&
        typeof update.givenName === "string" &&
        update.givenName.trim().length > 0 &&
        update.givenName.length <= 64
      );
    return false;
  }

  /** Every update rewrites the router's whole client list, so two in flight would
   *  each be built from a snapshot predating the other. One queue for all of them. */
  function updateClient(update: RouterClientUpdate): Promise<CloudResult> {
    if (!validUpdate(update))
      return Promise.resolve({ status: 400, body: { error: "bad_request" } });

    const mutation = deviceMutationTail.then(() => applyClientUpdate(update));
    // A rejected mutation must not poison the queue for every later device.
    deviceMutationTail = mutation.then(
      () => undefined,
      () => undefined,
    );
    return mutation;
  }

  async function applyDishConfigUpdate(changes: DishConfigJson): Promise<CloudResult> {
    if (!readCookie()) return NOT_CONNECTED;
    try {
      if (!prepareDishConfigUpdate)
        return { status: 503, body: { error: "dish_config_update_unavailable" } };
      const abortSignal = AbortSignal.timeout(deviceCallTimeoutMs);
      await withFreshCookie(async (cookie) => {
        const cloudTargetId = await resolveDishId(cookie, abortSignal).catch(() => undefined);
        const requestBytes = await prepareDishConfigUpdate(changes, cloudTargetId);
        try {
          await grpcWebUnaryCall(DEVICE_HANDLE, requestBytes, abortSignal, {
            fetch: doFetch,
            headers: { cookie },
          });
        } catch (error) {
          if (error instanceof GrpcWebError && error.grpcStatus === 16)
            throw new SessionExpiredError();
          throw error;
        }
      }, abortSignal);
      return { status: 200, body: { ok: true } };
    } catch (error) {
      if (error instanceof SessionExpiredError) return NOT_CONNECTED;
      if (error instanceof DOMException && error.name === "TimeoutError") {
        return {
          status: 504,
          body: {
            error: "device_call_timeout",
            message: "Starlink did not answer the config change in time. Try again.",
          },
        };
      }
      return {
        status: 502,
        body: { error: "device_call_failed", message: (error as Error).message },
      };
    }
  }

  const VALID_DISH_ACTIONS: ReadonlySet<string> = new Set([
    "reboot",
    "stow",
    "unstow",
    "clearObstructionMap",
    "factoryReset",
  ]);

  async function runDishAction(action: DishRemoteAction): Promise<CloudResult> {
    if (!VALID_DISH_ACTIONS.has(action)) {
      return { status: 400, body: { error: "bad_request" } };
    }
    if (!readCookie()) return NOT_CONNECTED;
    try {
      if (!prepareDishAction)
        return { status: 503, body: { error: "dish_action_unavailable" } };
      await withDishGateway(async (targetId, callGateway) => {
        const requestBytes = await prepareDishAction(action, targetId);
        try {
          await callGateway(requestBytes);
        } catch (error) {
          if (error instanceof GrpcWebError && error.grpcStatus === 16)
            throw new SessionExpiredError();
          throw error;
        }
      });
      return { status: 200, body: { ok: true } };
    } catch (error) {
      if (error instanceof SessionExpiredError) return NOT_CONNECTED;
      if (error instanceof DishUnknownError) {
        return {
          status: 503,
          body: {
            error: "dish_not_reported",
            message: "Starlink hasn't reported your dish on this account yet.",
          },
        };
      }
      if (error instanceof DOMException && error.name === "TimeoutError") {
        return {
          status: 504,
          body: {
            error: "device_call_timeout",
            message: "Starlink did not answer the dish command in time. Try again.",
          },
        };
      }
      return {
        status: 502,
        body: { error: "device_call_failed", message: (error as Error).message },
      };
    }
  }

  // The four windows the app itself offers for swupdate_reboot_hour (see
  // updateWindowFor in the settings UI) — the field is a uint32, but only these
  // values are ones a renderer should ever be allowed to send.
  const SWUPDATE_REBOOT_HOURS = [3, 9, 15, 21];

  /** The renderer names dish config fields and their new values, never protobuf.
   *  Anything outside these shapes is refused before the dish is read. */
  function validDishConfig(changes: DishConfigJson): boolean {
    if (changes === null || typeof changes !== "object") return false;
    const entries = Object.entries(changes).filter(([, value]) => value !== undefined);
    if (entries.length === 0) return false;
    return entries.every(([field, value]) => {
      switch (field) {
        case "snowMeltMode":
          return value === "AUTO" || value === "ALWAYS_ON" || value === "ALWAYS_OFF";
        case "locationRequestMode":
          return value === "NONE" || value === "LOCAL";
        case "levelDishMode":
          return value === "TILT_LIKE_NORMAL" || value === "FORCE_LEVEL";
        case "powerSaveStartMinutes":
          return Number.isInteger(value) && (value as number) >= 0 && (value as number) < 1_440;
        case "powerSaveDurationMinutes":
          return Number.isInteger(value) && (value as number) > 0 && (value as number) <= 1_440;
        case "powerSaveMode":
        case "swupdateThreeDayDeferralEnabled":
          return typeof value === "boolean";
        case "swupdateRebootHour":
          return SWUPDATE_REBOOT_HOURS.includes(value as number);
        default:
          return false;
      }
    });
  }

  function updateDishConfig(changes: DishConfigJson): Promise<CloudResult> {
    if (!validDishConfig(changes))
      return Promise.resolve({ status: 400, body: { error: "bad_request" } });
    return applyDishConfigUpdate(changes);
  }

  /**
   * A device the gateway says it cannot reach, tried once more from nothing.
   *
   * Resending the same bytes cannot help: the target id is already encoded in
   * them, and a target learned during a flip can name a mesh node that is never
   * connected. Only dropping what we learned and building the request again can
   * change the answer, which is why reloading the app worked and retrying by
   * hand did not.
   */
  async function applyRouterConfigUpdate(update: RouterConfigUpdate): Promise<CloudResult> {
    const first = await sendRouterConfigUpdate(update);
    const body = first.body as { deviceUnreachable?: boolean } | undefined;
    if (!body?.deviceUnreachable || !retriesWhenMissing(update)) return first;
    forgetEverythingLearned();
    await new Promise((resolve) => setTimeout(resolve, deviceRetryDelayMs));
    return sendRouterConfigUpdate(update);
  }

  async function sendRouterConfigUpdate(update: RouterConfigUpdate): Promise<CloudResult> {
    if (!readCookie()) return NOT_CONNECTED;
    try {
      if (!prepareRouterConfigUpdate)
        return { status: 503, body: { error: "router_config_update_unavailable" } };
      // The calls that prepare a write must not spend the window the write needs.
      const preambleSignal = AbortSignal.timeout(deviceCallTimeoutMs);
      await withFreshCookie(async (cookie) => {
        const targetId = await resolveControllerId(cookie, preambleSignal, false);
        const gatewayOn = (abortSignal: AbortSignal) => (requestBytes: Uint8Array) =>
          grpcWebUnaryCall(DEVICE_HANDLE, requestBytes, abortSignal, {
            fetch: doFetch,
            headers: { cookie },
          });
        const requestBytes = await prepareRouterConfigUpdate(
          update,
          targetId,
          gatewayOn(preambleSignal),
        );
        try {
          await gatewayOn(AbortSignal.timeout(deviceCallTimeoutMs))(requestBytes);
        } catch (failure) {
          if (failure instanceof GrpcWebError && failure.grpcStatus === 16)
            throw new SessionExpiredError();
          throw new DispatchFailure(failure);
        }
      }, preambleSignal);
      return { status: 200, body: { ok: true } };
    } catch (thrown) {
      const dispatched = thrown instanceof DispatchFailure;
      const error = dispatched ? thrown.reason : thrown;
      if (error instanceof SessionExpiredError) return NOT_CONNECTED;
      if (error instanceof ControllerUnknownError) return NO_CONTROLLER;
      // A networks change and a bypass switch both reconfigure the LAN carrying
      // them, so a write that takes effect kills its own reply. How that surfaces
      // is the host's business: a deadline where the request is left hanging, a
      // dead socket where it is not — a service worker's fetch rejects the moment
      // the network goes. Neither is the far end refusing, and only the far end
      // can refuse.
      const seversItsOwnReply =
        update.kind === "networks" ||
        update.kind === "bypass" ||
        update.kind === "factoryReset" ||
        update.kind === "reboot";
      if (seversItsOwnReply && dispatched && !(error instanceof GrpcWebError)) {
        return { status: 200, body: { ok: true, applied: true } };
      }
      if (error instanceof DOMException && error.name === "TimeoutError") {
        // A write that was never dispatched cannot be the router not answering.
        return {
          status: 504,
          body: dispatched
            ? {
                error: "device_call_timeout",
                message: "Starlink did not answer the router change in time. Try again.",
              }
            : {
                error: "prepare_call_timeout",
                message:
                  "Starlink didn't answer in time while preparing the change, so nothing was sent. Try again.",
              },
        };
      }
      return {
        status: 502,
        body: {
          error: "device_call_failed",
          message: (error as Error).message,
          // A refusal raised while preparing the write, worded by the surface
          // that shows it rather than here.
          ...(error instanceof LocalizedError ? { key: error.key, vars: error.vars } : {}),
          // The gateway had no session to the router. Nothing was applied and
          // nothing is wrong with the request, so asking again later is the only
          // thing that can succeed.
          ...(error instanceof GrpcWebError && error.grpcStatus === 5
            ? { deviceUnreachable: true }
            : {}),
        },
      };
    }
  }

  /** The renderer names a field and its new value, never protobuf. Anything
   *  outside these shapes is refused before the account is touched. */
  function validRouterConfig(update: RouterConfigUpdate): boolean {
    if (update?.kind === "networks") return networksUpdateRefusal(update) === null;
    if (update?.kind === "bypass") return typeof update.enabled === "boolean";
    if (update?.kind === "meshName") {
      if (typeof update.deviceId !== "string" || !update.deviceId.startsWith("Router-"))
        return false;
      if (typeof update.displayName !== "string") return false;
      return meshNameRefusal(update.displayName) === null;
    }
    if (update?.kind === "factoryReset" || update?.kind === "reboot") return true;
    if (update?.kind !== "customDns") return false;
    if (!Array.isArray(update.nameservers)) return false;
    if (!update.nameservers.every((server) => typeof server === "string")) return false;
    return normalizeNameservers(update.nameservers) !== null;
  }

  function updateRouterConfig(update: RouterConfigUpdate): Promise<CloudResult> {
    if (!validRouterConfig(update))
      return Promise.resolve({ status: 400, body: { error: "bad_request" } });
    return applyRouterConfigUpdate(update);
  }

  function selectServiceLine(selection: {
    serviceLineNumber?: string | null;
    dishId?: string | null;
    routerId?: string | null;
  }): CloudResult {
    selectedServiceLine = selection.serviceLineNumber?.trim() || null;
    selectedDishId = selection.dishId?.trim() || null;
    selectedRouterId = selection.routerId?.trim() || null;
    forgetLineCache();
    return {
      status: 200,
      body: {
        ok: true,
        selectedServiceLine,
        selectedDishId,
        selectedRouterId,
      },
    };
  }

  return {
    handle,
    connect,
    disconnect,
    selectServiceLine,
    updateClient,
    updateDishConfig,
    runDishAction,
    updateRouterConfig,
  };
}
