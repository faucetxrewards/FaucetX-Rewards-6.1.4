import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const API_ORIGIN = "https://offerwall.me";
const LAUNCH_TICKET_LIFETIME_SECONDS = 5 * 60;

export type OfferwallMeApiCategory = "offers" | "ptc" | "shortlinks" | "tasks";

export const OFFERWALLME_API_ENDPOINTS: Record<OfferwallMeApiCategory, string> = {
  offers: "offerapi.php",
  ptc: "api.php",
  shortlinks: "slapi.php",
  tasks: "taskapi.php",
};

export interface OfferwallMeApiItem {
  id: string;
  title: string;
  provider: string | null;
  image: string | null;
  description: string | null;
  instructions: string | null;
  rewardUnits: number | null;
  rewardAmount: string | null;
  duration: number | null;
  status: string | null;
  devices: string[];
  countries: string[];
  countriesProvided: boolean;
  remainingViews: number | null;
  dailyLimit: number | null;
  createdAt: string | null;
  startUrl: string | null;
}

export type OfferwallMeCountryEligibility =
  | "explicitly_eligible"
  | "provider_filtered"
  | "unsupported"
  | "unknown";

export type OfferwallMeTaskStartEligibility =
  | "eligible"
  | "task_unavailable"
  | "country_not_supported"
  | "invalid_task_configuration"
  | "device_not_supported";

export function checkOfferwallMeCountryEligibility(
  countries: string[],
  country: string,
  providerFilteredFeed: boolean,
  countriesProvided: boolean,
): OfferwallMeCountryEligibility {
  if (!/^[A-Z]{2}$/.test(country)) return "unknown";
  if (!countriesProvided) return "unknown";
  const targets = countries.map((target) => target.trim().toUpperCase()).filter(Boolean);
  if (targets.length === 0) return providerFilteredFeed ? "provider_filtered" : "unknown";
  return targets.includes("ALL") || targets.includes(country)
    ? "explicitly_eligible"
    : "unsupported";
}

export function evaluateOfferwallMeTaskStart(
  item: null,
  country: string,
  userAgent: string,
  providerFilteredFeed: boolean,
): "task_unavailable";
export function evaluateOfferwallMeTaskStart(
  item: Pick<OfferwallMeApiItem, "countries" | "countriesProvided" | "devices">,
  country: string,
  userAgent: string,
  providerFilteredFeed: boolean,
): Exclude<OfferwallMeTaskStartEligibility, "task_unavailable">;
export function evaluateOfferwallMeTaskStart(
  item: Pick<OfferwallMeApiItem, "countries" | "countriesProvided" | "devices"> | null,
  country: string,
  userAgent: string,
  providerFilteredFeed: boolean,
): OfferwallMeTaskStartEligibility {
  if (!item) return "task_unavailable";
  const countryEligibility = checkOfferwallMeCountryEligibility(
    item.countries,
    country,
    providerFilteredFeed,
    item.countriesProvided,
  );
  if (countryEligibility === "unsupported") return "country_not_supported";
  if (countryEligibility === "unknown") return "invalid_task_configuration";
  if (!isOfferwallMeDeviceEligible(item.devices, userAgent)) return "device_not_supported";
  return "eligible";
}

export async function createOfferwallMeTaskSessionAfterEligibility<T>(
  item: Pick<OfferwallMeApiItem, "countries" | "countriesProvided" | "devices">,
  country: string,
  userAgent: string,
  providerFilteredFeed: boolean,
  createSession: () => Promise<T>,
): Promise<
  | { eligible: true; value: T }
  | {
    eligible: false;
    reason: Exclude<OfferwallMeTaskStartEligibility, "eligible" | "task_unavailable">;
  }
> {
  const eligibility = evaluateOfferwallMeTaskStart(
    item,
    country,
    userAgent,
    providerFilteredFeed,
  );
  if (eligibility !== "eligible") return { eligible: false, reason: eligibility };
  return { eligible: true, value: await createSession() };
}

export function offerwallMeProviderFailureCode(httpStatus: number): "provider_timeout" | "provider_api_failure" {
  return httpStatus === 408 || httpStatus === 504 ? "provider_timeout" : "provider_api_failure";
}

export function isOfferwallMeDeviceEligible(devices: string[], userAgent: string): boolean {
  if (devices.length === 0) return true;
  const ua = userAgent.toLowerCase();
  return devices.some((device) => {
    const target = device.trim().toLowerCase();
    if (target === "all" || target === "any") return true;
    if (target.includes("android")) return ua.includes("android");
    if (target === "ios" || target.includes("iphone") || target.includes("ipad")) {
      return /iphone|ipad|ipod/.test(ua);
    }
    if (target.includes("mobile") || target.includes("phone")) {
      return /mobi|android|iphone|ipod/.test(ua);
    }
    if (target.includes("tablet")) return /ipad|tablet/.test(ua);
    if (target.includes("desktop") || target.includes("computer")) {
      return !/mobi|android|iphone|ipod|ipad|tablet/.test(ua);
    }
    return false;
  });
}

function optionalText(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && value.length <= maxLength ? value : null;
}

function optionalAmount(value: unknown): number | null {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,8})?$/.test(value))
  ) {
    return null;
  }
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function optionalAmountText(value: unknown): string | null {
  if (typeof value === "string") {
    return /^(?:0|[1-9]\d{0,11})(?:\.\d{1,8})?$/.test(value)
      ? value
      : null;
  }
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? String(value)
    : null;
}

function optionalStringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100) return [];
  return value.filter((item): item is string =>
    typeof item === "string" && item.length <= 64,
  ).map((item) => item.trim().toUpperCase()).filter(Boolean);
}

function safeProviderUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === API_ORIGIN
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function safeImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function parseOfferwallMeApiList(
  input: unknown,
  category: OfferwallMeApiCategory,
): OfferwallMeApiItem[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid Offerwall.me API response");
  }
  const response = input as Record<string, unknown>;
  if (response.status !== 200 || !Array.isArray(response.data) || response.data.length > 200) {
    throw new Error("Invalid Offerwall.me API response");
  }

  return response.data.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Invalid Offerwall.me API item");
    }
    const item = value as Record<string, unknown>;
    const rawId = item.id;
    const id = typeof rawId === "string" || typeof rawId === "number"
      ? String(rawId)
      : "";
    if (!id || id.length > 128) throw new Error("Invalid Offerwall.me API item");

    const title = optionalText(item.title, 256) ?? optionalText(item.name, 256);
    const createdAtRaw = optionalText(item.created_at, 64);
    const createdAt = createdAtRaw && Number.isFinite(Date.parse(createdAtRaw))
      ? new Date(createdAtRaw).toISOString()
      : null;
    const taskInstructions = category === "tasks"
      ? optionalText(item.instructions, 4000)
      : null;
    const duration = optionalAmount(item.duration);
    return {
      id,
      title: title ?? `Offerwall.me ${category === "ptc" ? "ad" : category.slice(0, -1)}`,
      provider: optionalText(item.provider, 64),
      image: safeImageUrl(item.image),
      description: taskInstructions ?? optionalText(item.description, 4000),
      instructions: taskInstructions,
      rewardUnits: optionalAmount(item.reward),
      rewardAmount: optionalAmountText(item.reward),
      duration,
      status: optionalText(item.status, 64),
      devices: optionalStringArray(item.devices),
      countries: optionalStringArray(item.countries),
      countriesProvided: Array.isArray(item.countries),
      remainingViews: optionalAmount(item.remaining_views),
      dailyLimit: optionalAmount(item.daily_limit),
      createdAt,
      startUrl: safeProviderUrl(item.url),
    };
  });
}

export interface OfferwallMeLaunchTicket {
  userId: string;
  url: string;
  expiresAt: number;
}

function ticketKey(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

export function createOfferwallMeLaunchTicket(
  userId: string,
  url: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  if (!secret || !/^[0-9a-f-]{36}$/i.test(userId) || !safeProviderUrl(url)) {
    throw new Error("Invalid Offerwall.me launch ticket input");
  }
  const payload = Buffer.from(JSON.stringify({
    userId,
    url,
    expiresAt: nowSeconds + LAUNCH_TICKET_LIFETIME_SECONDS,
  }));
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ticketKey(secret), nonce);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function readOfferwallMeLaunchTicket(
  ticket: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): OfferwallMeLaunchTicket {
  if (!secret || !/^[A-Za-z0-9_-]{40,4096}$/.test(ticket)) {
    throw new Error("Invalid or expired Offerwall.me launch ticket");
  }
  try {
    const bytes = Buffer.from(ticket, "base64url");
    if (bytes.length < 29) throw new Error("Malformed ticket");
    const nonce = bytes.subarray(0, 12);
    const tag = bytes.subarray(12, 28);
    const encrypted = bytes.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", ticketKey(secret), nonce);
    decipher.setAuthTag(tag);
    const payload = JSON.parse(
      Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8"),
    ) as Partial<OfferwallMeLaunchTicket>;
    if (
      typeof payload.userId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(payload.userId) ||
      typeof payload.url !== "string" ||
      !safeProviderUrl(payload.url) ||
      typeof payload.expiresAt !== "number" ||
      payload.expiresAt <= nowSeconds ||
      payload.expiresAt > nowSeconds + LAUNCH_TICKET_LIFETIME_SECONDS
    ) {
      throw new Error("Expired ticket");
    }
    return payload as OfferwallMeLaunchTicket;
  } catch {
    throw new Error("Invalid or expired Offerwall.me launch ticket");
  }
}

export function calculateEstimatedOfferwallMeReward(
  providerReward: number | null,
  providerRewardValue: number,
  userRewardShare: number,
  fcxUsdValue: number,
): number | null {
  if (
    providerReward === null ||
    !Number.isFinite(providerReward) ||
    providerReward < 0 ||
    !Number.isFinite(providerRewardValue) ||
    providerRewardValue <= 0 ||
    !Number.isFinite(userRewardShare) ||
    userRewardShare < 0 ||
    userRewardShare > 1 ||
    !Number.isFinite(fcxUsdValue) ||
    fcxUsdValue <= 0
  ) {
    return null;
  }
  return Number(
    ((providerReward / providerRewardValue) * userRewardShare / fcxUsdValue).toFixed(4),
  );
}
