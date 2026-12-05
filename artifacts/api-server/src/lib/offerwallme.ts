import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMOUNT_PATTERN = /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,8})?$/;
const OFFER_TYPES = new Set(["ptc", "task", "shortlink", "offer"]);

export class OfferwallMeError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode: number, code = "provider_api_failure") {
    super(message);
    this.name = "OfferwallMeError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface VerifiedOfferwallMePostback {
  userId: string;
  transactionId: string;
  providerReward: number;
  rewardValue: number;
  status: "credit" | "reversal";
  offerName: string | null;
  offerType: string | null;
  metadata: Record<string, string | null>;
}

function fail(message: string): never {
  throw new OfferwallMeError(message, 400);
}

function getRequiredString(
  body: Record<string, unknown>,
  name: string,
): string {
  const value = body[name];
  if (typeof value !== "string" || value.length === 0 || value.length > 512) {
    return fail(`Invalid ${name}`);
  }
  return value;
}

function getOptionalString(
  body: Record<string, unknown>,
  name: string,
  maxLength: number,
): string | null {
  const value = body[name];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > maxLength) {
    return fail(`Invalid ${name}`);
  }
  return value;
}

function parseAmount(value: string, name: string): number {
  if (!AMOUNT_PATTERN.test(value)) return fail(`Invalid ${name}`);
  const amount = Number(value);
  if (!Number.isFinite(amount)) return fail(`Invalid ${name}`);
  return amount;
}

function validSignature(received: string, userId: string, transactionId: string, reward: string, secret: string): boolean {
  if (!/^[a-f0-9]{32}$/i.test(received)) return false;
  const expected = createHash("md5")
    .update(userId + transactionId + reward + secret, "utf8")
    .digest("hex");
  const expectedBytes = Buffer.from(expected, "ascii");
  const receivedBytes = Buffer.from(received.toLowerCase(), "ascii");
  return timingSafeEqual(expectedBytes, receivedBytes);
}

export function createOfferwallMePostbackSignature(
  userId: string,
  transactionId: string,
  reward: string,
  secret: string,
): string {
  return createHash("md5")
    .update(userId + transactionId + reward + secret, "utf8")
    .digest("hex");
}

export function parseOfferwallMePostback(
  input: unknown,
  secret: string,
): VerifiedOfferwallMePostback {
  if (!secret) throw new OfferwallMeError("Postback verification is unavailable", 503);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return fail("Invalid postback body");
  }

  const body = input as Record<string, unknown>;
  const userId = getRequiredString(body, "subId");
  const transactionId = getRequiredString(body, "transId");
  const rewardRaw = getRequiredString(body, "reward");
  const statusRaw = getRequiredString(body, "status");
  const signature = getRequiredString(body, "signature");
  const rewardValueRaw = getRequiredString(body, "reward_value");

  if (!UUID_PATTERN.test(userId)) return fail("Invalid user ID");
  if (transactionId.trim() !== transactionId || transactionId.length > 256) {
    return fail("Invalid transaction ID");
  }
  if (statusRaw !== "1" && statusRaw !== "2") return fail("Invalid status");

  const providerReward = parseAmount(rewardRaw, "reward");
  const rewardValue = parseAmount(rewardValueRaw, "reward_value");
  if (providerReward === 0 || rewardValue <= 0) return fail("Invalid reward values");
  if (statusRaw === "1" && providerReward < 0) return fail("Invalid reward");
  if (!validSignature(signature, userId, transactionId, rewardRaw, secret)) {
    throw new OfferwallMeError("Invalid signature", 403);
  }

  const payoutRaw = getOptionalString(body, "payout", 40);
  if (payoutRaw !== null) {
    const payout = parseAmount(payoutRaw, "payout");
    if (statusRaw === "1" && payout < 0) return fail("Invalid payout");
  }

  const offerName = getOptionalString(body, "offer_name", 256);
  const offerTypeRaw = getOptionalString(body, "offer_type", 32);
  const offerType = offerTypeRaw?.toLowerCase() ?? null;
  if (offerType && !OFFER_TYPES.has(offerType)) return fail("Invalid offer type");

  const rewardName = getOptionalString(body, "reward_name", 32);
  if (rewardName && rewardName.toLowerCase() !== "fcx") {
    return fail("Unexpected reward currency");
  }

  const countryRaw = getOptionalString(body, "country", 2);
  const country = countryRaw?.toUpperCase() ?? null;
  if (country && !/^[A-Z]{2}$/.test(country)) return fail("Invalid country");

  return {
    userId,
    transactionId,
    providerReward: Math.abs(providerReward),
    rewardValue,
    status: statusRaw === "1" ? "credit" : "reversal",
    offerName,
    offerType,
    metadata: {
      offer_name: offerName,
      offer_type: offerType,
      country,
    },
  };
}

export function createOfferwallMeSignedUrl(
  publicApiKey: string,
  privateSecret: string,
  userId: string,
  expiryUnixSeconds: number,
  nowUnixSeconds = Math.floor(Date.now() / 1000),
): string {
  if (!publicApiKey || !privateSecret || !UUID_PATTERN.test(userId)) {
    throw new OfferwallMeError("Offerwall.me is not configured", 503);
  }
  if (
    !Number.isSafeInteger(expiryUnixSeconds) ||
    expiryUnixSeconds <= nowUnixSeconds ||
    expiryUnixSeconds > nowUnixSeconds + 24 * 60 * 60
  ) {
    throw new OfferwallMeError("Invalid signed identity expiry", 400);
  }

  const signature = createOfferwallMeIdentitySignature(
    publicApiKey,
    privateSecret,
    userId,
    expiryUnixSeconds,
  );
  const url = new URL(
    `/offerwall/${encodeURIComponent(publicApiKey)}/${encodeURIComponent(userId)}`,
    "https://offerwall.me",
  );
  url.searchParams.set("identityExpires", String(expiryUnixSeconds));
  url.searchParams.set("identitySignature", signature);
  return url.toString();
}

export function createOfferwallMeIdentitySignature(
  publicApiKey: string,
  privateSecret: string,
  userId: string,
  expiryUnixSeconds: number,
): string {
  if (
    !publicApiKey ||
    !privateSecret ||
    !UUID_PATTERN.test(userId) ||
    !Number.isSafeInteger(expiryUnixSeconds)
  ) {
    throw new OfferwallMeError("Invalid signed identity", 400);
  }
  const message = [
    "offerwall-user-v1",
    publicApiKey,
    userId,
    String(expiryUnixSeconds),
  ].join("\n");
  return createHmac("sha256", privateSecret)
    .update(message, "utf8")
    .digest("hex");
}

export function calculateOfferwallMeFcxReward(
  providerReward: number,
  providerRewardValue: number,
  userRewardShare: number,
  fcxUsdValue: number,
): number {
  if (
    !Number.isFinite(providerReward) ||
    providerReward <= 0 ||
    !Number.isFinite(providerRewardValue) ||
    providerRewardValue <= 0 ||
    !Number.isFinite(userRewardShare) ||
    userRewardShare < 0 ||
    userRewardShare > 1 ||
    !Number.isFinite(fcxUsdValue) ||
    fcxUsdValue <= 0
  ) {
    throw new RangeError("Invalid Offerwall.me reward conversion");
  }
  const calculated = ((providerReward / providerRewardValue) * userRewardShare) / fcxUsdValue;
  return Number(calculated.toFixed(4));
}

export async function settleVerifiedOfferwallMePostback(
  postback: VerifiedOfferwallMePostback,
  settle: (postback: VerifiedOfferwallMePostback) => Promise<unknown>,
): Promise<{ duplicate: boolean; reversalPending: boolean }> {
  let result: unknown;
  try {
    result = await settle(postback);
  } catch {
    throw new OfferwallMeError("Reward settlement failed", 500);
  }

  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new OfferwallMeError("Reward settlement returned an invalid response", 500);
  }

  const outcome = result as Record<string, unknown>;
  if (outcome.success !== true) {
    const message = typeof outcome.error === "string" ? outcome.error : "";
    if (message === "User not found") {
      throw new OfferwallMeError("Unknown user", 404);
    }
    if (message === "Offerwall.me disabled") {
      throw new OfferwallMeError("Offerwall.me is disabled", 503);
    }
    if (message === "Provider reward value mismatch") {
      throw new OfferwallMeError("Offerwall.me reward configuration mismatch", 400);
    }
    if (message === "User mismatch") {
      throw new OfferwallMeError("Postback user does not match transaction", 409);
    }
    if (message.startsWith("Invalid")) {
      throw new OfferwallMeError("Invalid postback", 400);
    }
    throw new OfferwallMeError("Reward settlement failed", 500);
  }

  return {
    duplicate: outcome.duplicate === true,
    reversalPending: outcome.reversal_pending === true,
  };
}
