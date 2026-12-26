// Android host binding for Starlink Cloud (/cloud/*).
//
// Reuses the shared, host-agnostic createCloudHandler from cloud/starlinkCloudHandler.ts.
// Outbound requests to starlink.com / api.starlink.com are routed through the
// native Kotlin local HTTP proxy at /starlink-proxy so Cookie and Set-Cookie
// headers pass cleanly without browser CORS or forbidden-header restrictions.

import { createCloudHandler } from "../../cloud/starlinkCloudHandler";
import { DishClient, type DishConfigJson } from "@core/dishClient";
import {
  encodeDishActionRequest,
  prepareDishConfigUpdate,
  readDishConfigViaGateway,
  readDishObstructionMapViaGateway,
  readDishStatusViaGateway,
  type DishRemoteAction,
} from "@core/dishConfigUpdate";
import {
  buildRouterConfigRequest,
  readRouterConfigContext,
  readRouterWifiConfig,
  type RouterConfigUpdate,
} from "@core/routerConfigUpdate";
import {
  prepareRouterClientUpdate,
  readRouterClients,
  type RouterClientUpdate,
} from "@core/routerClientUpdate";
import type { CloudReply, CloudRequest } from "@/lib/cloudHost";
import { androidBridge } from "./bridge";

const SELF_DEVICE_KEY = "dishylink-android-self-device";

export function readStoredSelfDeviceId(): number | null {
  try {
    const raw = localStorage.getItem(SELF_DEVICE_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeStoredSelfDeviceId(clientId: number | null): void {
  try {
    if (clientId === null) localStorage.removeItem(SELF_DEVICE_KEY);
    else localStorage.setItem(SELF_DEVICE_KEY, String(clientId));
  } catch {
    // Ignore storage quota errors
  }
}

/** Custom fetch that tunnels starlink.com / api.starlink.com requests through
 *  the local Kotlin proxy so Cookie and Set-Cookie headers work natively. */
const androidStarlinkFetch: typeof fetch = async (input, init) => {
  const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const headers = new Headers(init?.headers);
  const cookie = headers.get("cookie") ?? headers.get("Cookie");
  if (cookie) {
    headers.delete("cookie");
    headers.delete("Cookie");
    headers.set("X-Starlink-Cookie", cookie);
  }
  headers.set("X-Target-Url", urlStr);

  const response = await fetch("/starlink-proxy", {
    method: init?.method ?? "GET",
    headers,
    body: init?.body,
    signal: init?.signal,
  });

  // Unpack X-Starlink-Set-Cookie back into a synthetic Headers wrapper so
  // starlinkCloudHandler can rotate Access.V1 tokens automatically.
  const rawSetCookies = response.headers.get("X-Starlink-Set-Cookie");
  if (!rawSetCookies) return response;

  let setCookies: string[] = [];
  try {
    const parsed = JSON.parse(rawSetCookies);
    if (Array.isArray(parsed)) setCookies = parsed.filter((v): v is string => typeof v === "string");
  } catch {
    setCookies = [rawSetCookies];
  }

  const wrappedHeaders = new Headers(response.headers);
  const augmentedHeaders = wrappedHeaders as Headers & { getSetCookie?: () => string[] };
  augmentedHeaders.getSetCookie = () => setCookies;

  const bodyBytes = await response.arrayBuffer();
  const synthetic = new Response(bodyBytes, {
    status: response.status,
    statusText: response.statusText,
    headers: wrappedHeaders,
  });
  Object.defineProperty(synthetic, "headers", { value: augmentedHeaders });
  return synthetic;
};

let routerClientPromise: Promise<DishClient> | null = null;
let dishClientPromise: Promise<DishClient> | null = null;

function loadRouter(): Promise<DishClient> {
  return (routerClientPromise ??= DishClient.load("router"));
}

function loadDish(): Promise<DishClient> {
  return (dishClientPromise ??= DishClient.load("dish"));
}

const cloudHandler = createCloudHandler({
  fetch: androidStarlinkFetch,
  readCookie: () => {
    const raw = androidBridge()?.readCloudCookie() ?? "";
    return raw.length > 0 ? raw : null;
  },
  writeCookie: (cookie) => {
    androidBridge()?.writeCloudCookie(cookie);
  },
  clearCookie: () => {
    androidBridge()?.clearCloudCookie();
  },
  prepareDeviceUpdate: async (update: RouterClientUpdate, targetId: string, callGateway) =>
    prepareRouterClientUpdate(await loadRouter(), update, targetId, callGateway),
  prepareRouterConfigUpdate: async (update: RouterConfigUpdate, targetId: string, callGateway) => {
    const client = await loadRouter();
    const context = await readRouterConfigContext(update, client, targetId, callGateway);
    return client.encodeRequest(buildRouterConfigRequest(targetId, update, context));
  },
  readRouterClients: async (targetId: string, callGateway) =>
    readRouterClients(await loadRouter(), targetId, callGateway),
  readRouterConfig: async (targetId: string, callGateway) =>
    readRouterWifiConfig(await loadRouter(), targetId, callGateway),
  prepareDishConfigUpdate: async (changes: DishConfigJson, targetId?: string) =>
    prepareDishConfigUpdate(await loadDish(), changes, targetId),
  readDishConfig: async (targetId: string, callGateway) =>
    readDishConfigViaGateway(await loadDish(), targetId, callGateway),
  readDishStatus: async (targetId: string, callGateway) =>
    readDishStatusViaGateway(await loadDish(), targetId, callGateway),
  readDishObstructionMap: async (targetId: string, callGateway) =>
    readDishObstructionMapViaGateway(await loadDish(), targetId, callGateway),
  prepareDishAction: async (action: DishRemoteAction, targetId: string) =>
    encodeDishActionRequest(await loadDish(), targetId, action),
});

export function isAndroidCloudSignedIn(): boolean {
  const raw = androidBridge()?.readCloudCookie() ?? "";
  return raw.length > 0;
}

export async function androidCloudTransport(request: CloudRequest): Promise<CloudReply> {
  const route = new URL(request.path, "http://android.local").pathname;
  const method = request.method ?? "GET";

  if (route === "/cloud/device" && method === "POST") {
    const update = request.body as RouterClientUpdate;
    if (update?.kind === "rename") return cloudHandler.updateClient(update);
    if (update?.kind !== "pause") {
      return { status: 400, body: { error: "unsupported_update" } };
    }
    const selfId = readStoredSelfDeviceId();
    if (update.paused && selfId !== null && update.clientId === selfId) {
      return {
        status: 409,
        body: {
          error: "self_pause_refused",
          message: "errors.selfPauseRefused",
        },
      };
    }
    return cloudHandler.updateClient(update);
  }

  if (route === "/cloud/dish-config" && method === "POST") {
    return cloudHandler.updateDishConfig(request.body as DishConfigJson);
  }

  if (route === "/cloud/dish-action" && method === "POST") {
    const action = (request.body as { action?: DishRemoteAction } | null)?.action;
    if (!action) return { status: 400, body: { error: "bad_request" } };
    return cloudHandler.runDishAction(action);
  }

  if (route === "/cloud/router-config" && method === "POST") {
    return cloudHandler.updateRouterConfig(request.body as RouterConfigUpdate);
  }

  if (route === "/cloud/select-line" && method === "POST") {
    const body = (request.body ?? {}) as {
      serviceLineNumber?: string | null;
      dishId?: string | null;
      routerId?: string | null;
    };
    return cloudHandler.selectServiceLine(body);
  }

  if (route === "/cloud/session") {
    if (method === "POST") {
      const cookie =
        typeof request.body === "object" &&
        request.body !== null &&
        "cookie" in request.body &&
        typeof (request.body as { cookie?: unknown }).cookie === "string"
          ? (request.body as { cookie: string }).cookie
          : "";
      return cloudHandler.connect(cookie);
    }
    if (method === "DELETE") {
      return cloudHandler.disconnect();
    }
    return { status: isAndroidCloudSignedIn() ? 200 : 428, body: {} };
  }

  return cloudHandler.handle(route);
}

let pendingSignIn: ((result: { ok: boolean; message?: string }) => void) | null = null;

export function androidCloudSignIn(): Promise<{ ok: boolean; message?: string }> {
  const bridge = androidBridge();
  if (!bridge) return Promise.resolve({ ok: false, message: "Android bridge unavailable" });

  return new Promise((resolve) => {
    pendingSignIn = resolve;
    window.__dishylinkAndroidSignInResult = (ok: boolean, message?: string) => {
      const done = pendingSignIn;
      pendingSignIn = null;
      if (done) done({ ok, message });
    };
    bridge.startStarlinkSignIn();
  });
}
