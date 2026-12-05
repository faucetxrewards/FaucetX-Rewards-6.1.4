import { createHash, timingSafeEqual } from "node:crypto";

export interface MonetagPostback {
  ymid: string;
  zoneId: string;
  subZoneId: string;
  eventType: string;
  rewardEventType: string;
  telegramId: string;
  requestVar: string;
  taskPlacement: typeof MONETAG_DAILY_TASK_PLACEMENT;
  estimatedPrice: number;
}

export const MONETAG_DAILY_TASK_PLACEMENT = "visit_sponsored_task";
const MONETAG_EVENT_TYPES = new Set(["impression", "click"]);

export function secureEqual(
  value: string | undefined,
  expected: string | undefined,
): boolean {
  if (!value || !expected) return false;
  const receivedDigest = createHash("sha256").update(value, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(receivedDigest, expectedDigest);
}

export function isValidMonetagSecret(
  value: string | undefined,
  expected: string | undefined,
): boolean {
  return secureEqual(value, expected);
}

export function parseMonetagPostback(
  params: Record<string, unknown>,
): MonetagPostback | null {
  const ymid = typeof params["ymid"] === "string" ? params["ymid"].trim() : "";
  const zoneId =
    typeof params["zone_id"] === "string" ? params["zone_id"].trim() : "";
  const subZoneId =
    typeof params["sub_zone_id"] === "string"
      ? params["sub_zone_id"].trim()
      : undefined;
  const eventType =
    typeof params["event_type"] === "string" ? params["event_type"].trim() : "";
  const rewardEventType =
    typeof params["reward_event_type"] === "string"
      ? params["reward_event_type"].trim()
      : "";
  const telegramId =
    typeof params["telegram_id"] === "string"
      ? params["telegram_id"].trim()
      : "";
  const requestVar =
    typeof params["request_var"] === "string"
      ? params["request_var"].trim()
      : "";
  const estimatedPriceValue =
    typeof params["estimated_price"] === "string"
      ? params["estimated_price"].trim()
      : "";

  if (
    !ymid ||
    ymid.length > 128 ||
    !zoneId ||
    zoneId.length > 128 ||
    subZoneId === undefined ||
    !subZoneId ||
    subZoneId.length > 128 ||
    !eventType ||
    eventType.length > 128 ||
    !rewardEventType ||
    rewardEventType.length > 128 ||
    !telegramId ||
    !/^[1-9]\d{0,19}$/.test(telegramId) ||
    BigInt(telegramId) > 9_223_372_036_854_775_807n ||
    !MONETAG_EVENT_TYPES.has(eventType) ||
    requestVar !== `${zoneId}_${MONETAG_DAILY_TASK_PLACEMENT}` ||
    !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(estimatedPriceValue)
  ) {
    return null;
  }

  const estimatedPrice = Number(estimatedPriceValue);
  if (!Number.isFinite(estimatedPrice)) return null;
  return {
    ymid,
    zoneId,
    subZoneId,
    eventType,
    rewardEventType,
    telegramId,
    requestVar,
    taskPlacement: MONETAG_DAILY_TASK_PLACEMENT,
    estimatedPrice,
  };
}

export function isValuedMonetagRewardEvent(value: string): boolean {
  return value === "valued";
}
