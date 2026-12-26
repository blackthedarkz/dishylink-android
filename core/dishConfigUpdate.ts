import {
  CONFIG_APPLY_FLAG,
  type DishClient,
  type DishConfigJson,
  type DishObstructionMapJson,
  type DishStatusJson,
} from "./dishClient";
import { LocalizedError } from "./i18n/errors";

export interface DishConfigRequestJson {
  targetId: string;
  dishSetConfig: { dishConfig: Record<string, unknown> };
}

export type DishRemoteAction =
  | "reboot"
  | "stow"
  | "unstow"
  | "clearObstructionMap"
  | "factoryReset";

function requestFor(targetId: string, changes: DishConfigJson): DishConfigRequestJson {
  if (!targetId.startsWith("ut")) throw new Error("invalid dish target id");
  const dishConfig: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    dishConfig[field] = value;
    dishConfig[CONFIG_APPLY_FLAG[field as keyof DishConfigJson]] = true;
  }
  return { targetId, dishSetConfig: { dishConfig } };
}

/** Trusted-host preparation: uses the cloud-resolved dish targetId when provided
 *  (so config updates work away from the LAN), or falls back to reading the
 *  dish's identity from the LAN. */
export async function prepareDishConfigUpdate(
  dish: DishClient,
  changes: DishConfigJson,
  cloudTargetId?: string,
): Promise<Uint8Array> {
  let targetId = cloudTargetId?.startsWith("ut") ? cloudTargetId : undefined;
  if (!targetId) {
    const deviceInfo = await dish.getDeviceInfo(AbortSignal.timeout(5_000));
    targetId = deviceInfo.id;
  }
  if (!targetId) throw new LocalizedError("errors.dishIdentityUnavailable");
  return dish.encodeRequest(requestFor(targetId, changes));
}

export async function readDishConfigViaGateway(
  dish: DishClient,
  targetId: string,
  callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
): Promise<DishConfigJson & Record<string, unknown>> {
  if (!targetId.startsWith("ut")) throw new Error("invalid dish target id");
  const requestBytes = dish.encodeRequest({ targetId, dishGetConfig: {} });
  const responseBytes = await callGateway(requestBytes);
  return dish.decodeResponse(responseBytes).dishGetConfig?.dishConfig ?? {};
}

export async function readDishStatusViaGateway(
  dish: DishClient,
  targetId: string,
  callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
): Promise<DishStatusJson> {
  if (!targetId.startsWith("ut")) throw new Error("invalid dish target id");
  const requestBytes = dish.encodeRequest({ targetId, getStatus: {} });
  const responseBytes = await callGateway(requestBytes);
  return dish.decodeResponse(responseBytes).dishGetStatus ?? {};
}

export async function readDishObstructionMapViaGateway(
  dish: DishClient,
  targetId: string,
  callGateway: (requestBytes: Uint8Array) => Promise<Uint8Array>,
): Promise<DishObstructionMapJson> {
  if (!targetId.startsWith("ut")) throw new Error("invalid dish target id");
  const requestBytes = dish.encodeRequest({ targetId, dishGetObstructionMap: {} });
  const responseBytes = await callGateway(requestBytes);
  return dish.decodeResponse(responseBytes).dishGetObstructionMap ?? {};
}

export function encodeDishActionRequest(
  dish: DishClient,
  targetId: string,
  action: DishRemoteAction,
): Uint8Array {
  if (!targetId.startsWith("ut")) throw new Error("invalid dish target id");
  switch (action) {
    case "reboot":
      return dish.encodeRequest({ targetId, reboot: {} });
    case "stow":
      return dish.encodeRequest({ targetId, dishStow: { unstow: false } });
    case "unstow":
      return dish.encodeRequest({ targetId, dishStow: { unstow: true } });
    case "clearObstructionMap":
      return dish.encodeRequest({ targetId, dishClearObstructionMap: {} });
    case "factoryReset":
      return dish.encodeRequest({ targetId, dishFactoryReset: { appReset: true } });
  }
}
