import { Router, type IRouter, type Request, type Response } from "express";
import { getAdminClient, requireAdmin, verifyToken } from "../lib/supabaseAdmin.js";
import { logger } from "../lib/logger.js";
import {
  createOfferwallMeIdentitySignature,
  createOfferwallMeSignedUrl,
  OfferwallMeError,
  parseOfferwallMePostback,
  settleVerifiedOfferwallMePostback,
} from "../lib/offerwallme.js";
import {
  calculateEstimatedOfferwallMeReward,
  checkOfferwallMeCountryEligibility,
  createOfferwallMeTaskSessionAfterEligibility,
  createOfferwallMeLaunchTicket,
  offerwallMeProviderFailureCode,
  OFFERWALLME_API_ENDPOINTS,
  parseOfferwallMeApiList,
  readOfferwallMeLaunchTicket,
  type OfferwallMeApiCategory,
  type OfferwallMeApiItem,
} from "../lib/offerwallme-api.js";

const router: IRouter = Router();
const CALLBACK_URL = "https://faucetx-rewards-60.vercel.app/api/offerwallme-postback";

interface OfferwallMeApiContext {
  userId: string;
  publicApiKey: string;
  privateSecret: string;
  apiToken: string;
  country: string;
  ip: string;
  rewardValue: number;
  rewardShare: number;
  fcxUsdValue: number;
}

function errorStatus(error: unknown): number {
  return error instanceof OfferwallMeError ? error.statusCode : 500;
}

function errorMessage(error: unknown): string {
  return error instanceof OfferwallMeError ? error.message : "Offerwall.me request failed";
}

function errorCode(error: unknown): string {
  return error instanceof OfferwallMeError ? error.code : "provider_api_failure";
}

function providerErrorDetails(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { status: null, code: null, message: null };
  }
  const response = input as Record<string, unknown>;
  const status = typeof response.status === "string" || typeof response.status === "number"
    ? String(response.status).slice(0, 32)
    : null;
  const rawCode = response.error_code ?? response.code;
  const code = typeof rawCode === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(rawCode)
    ? rawCode
    : null;
  const rawMessage = response.message ?? response.error;
  const message = typeof rawMessage === "string"
    ? rawMessage
      .replace(/https?:\/\/\S+/gi, "[url]")
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
      .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted]")
      .slice(0, 200)
    : null;
  return { status, code, message };
}

function isNoDataFound(details: ReturnType<typeof providerErrorDetails>): boolean {
  return /no data found/i.test(details.message ?? "");
}

function parseCategory(value: string): OfferwallMeApiCategory | null {
  return value === "offers" || value === "ptc" || value === "shortlinks" || value === "tasks"
    ? value
    : null;
}

async function getOfferwallMeApiContext(req: Request): Promise<OfferwallMeApiContext> {
  const user = await verifyToken(req.headers.authorization);
  const admin = getAdminClient();
  const [{ data: profile, error: profileError }, { data: settings, error: settingsError }] =
    await Promise.all([
      admin.from("profiles").select("id,is_banned,wallet_status").eq("id", user.id).maybeSingle(),
      admin
        .from("platform_settings")
        .select("offerwallme_enabled,offerwallme_reward_value,offerwallme_reward_share,exchange_rate_fcx_usd")
        .eq("id", 1)
        .maybeSingle(),
    ]);

  if (profileError || settingsError) {
    throw new OfferwallMeError("Offerwall.me is temporarily unavailable", 503);
  }
  if (!profile || profile.is_banned || profile.wallet_status !== "active") {
    throw new OfferwallMeError("This account cannot access Offerwall.me", 403);
  }
  if (!settings?.offerwallme_enabled) {
    throw new OfferwallMeError("Offerwall.me is temporarily unavailable", 503);
  }

  const publicApiKey = process.env["OFFERWALLME_PUBLIC_API_KEY"];
  const privateSecret = process.env["OFFERWALLME_SECRET_KEY"];
  const apiToken = process.env["OFFERWALLME_API_TOKEN"];
  const country = req.get("x-vercel-ip-country")?.toUpperCase();
  const ip = req.ip;
  const rewardValue = Number(settings.offerwallme_reward_value);
  const rewardShare = Number(settings.offerwallme_reward_share);
  const fcxUsdValue = Number(settings.exchange_rate_fcx_usd);
  if (!publicApiKey || !privateSecret || !apiToken) {
    throw new OfferwallMeError("Offerwall.me is not configured", 503);
  }
  if (!country || !/^[A-Z]{2}$/.test(country) || !ip) {
    throw new OfferwallMeError(
      "We could not verify your country for Offerwall.me.",
      503,
      "country_unavailable",
    );
  }
  if (
    !Number.isFinite(rewardValue) || rewardValue <= 0 ||
    !Number.isFinite(rewardShare) || rewardShare < 0 || rewardShare > 1 ||
    !Number.isFinite(fcxUsdValue) || fcxUsdValue <= 0
  ) {
    throw new OfferwallMeError("Offerwall.me reward settings are invalid", 503);
  }

  return {
    userId: profile.id,
    publicApiKey,
    privateSecret,
    apiToken,
    country,
    ip,
    rewardValue,
    rewardShare,
    fcxUsdValue,
  };
}

function getSignedIdentity(context: OfferwallMeApiContext) {
  const identityExpires = Math.floor(Date.now() / 1000) + 15 * 60;
  const identitySignature = createOfferwallMeIdentitySignature(
    context.publicApiKey,
    context.privateSecret,
    context.userId,
    identityExpires,
  );
  return { identityExpires: String(identityExpires), identitySignature };
}

async function fetchOfferwallMeItems(
  context: OfferwallMeApiContext,
  category: OfferwallMeApiCategory,
  requestedTaskId?: string,
): Promise<OfferwallMeApiItem[]> {
  const query = new URLSearchParams({
    api: context.publicApiKey,
    id: context.userId,
    ip: context.ip,
    token: context.apiToken,
    country: context.country,
    ...getSignedIdentity(context),
  });
  let response: globalThis.Response;
  try {
    response = await fetch(`https://offerwall.me/${OFFERWALLME_API_ENDPOINTS[category]}?${query}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      logger.warn(
        { category, requestCountry: context.country, taskId: requestedTaskId ?? null },
        "Offerwall.me API request timed out",
      );
      throw new OfferwallMeError(
        "Offerwall.me took too long to respond. Please try again.",
        504,
        "provider_timeout",
      );
    }
    logger.warn(
      {
        category,
        requestCountry: context.country,
        taskId: requestedTaskId ?? null,
        networkError: error instanceof Error ? error.name.slice(0, 40) : "UnknownError",
      },
      "Offerwall.me API request failed before receiving a response",
    );
    throw new OfferwallMeError(
      "Offerwall.me is temporarily unavailable. Please try again.",
      502,
      "provider_api_failure",
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    logger.warn(
      { category, country: context.country, httpStatus: response.status },
      "Offerwall.me returned a non-JSON API response",
    );
    throw new OfferwallMeError(
      "Offerwall.me returned an invalid response. Please try again later.",
      502,
      "provider_api_failure",
    );
  }

  const providerError = providerErrorDetails(body);
  if (!response.ok || providerError.status !== "200") {
    logger.warn(
      {
        category,
        requestCountry: context.country,
        taskId: requestedTaskId ?? null,
        httpStatus: response.status,
        providerStatus: providerError.status,
        providerCode: providerError.code,
        providerMessage: providerError.message,
      },
      "Offerwall.me API response rejected",
    );
    if (
      category === "tasks" &&
      (response.status === 404 || providerError.status === "404") &&
      isNoDataFound(providerError)
    ) {
      return [];
    }
    const failureCode = offerwallMeProviderFailureCode(response.status);
    const timedOut = failureCode === "provider_timeout";
    throw new OfferwallMeError(
      timedOut
        ? "Offerwall.me took too long to respond. Please try again."
        : "Offerwall.me is temporarily unavailable. Please try again.",
      timedOut ? 504 : 502,
      failureCode,
    );
  }

  try {
    return parseOfferwallMeApiList(body, category);
  } catch (error) {
    const details = providerErrorDetails(body);
    logger.warn(
      {
        category,
        requestCountry: context.country,
        taskId: requestedTaskId ?? null,
        httpStatus: response.status,
        providerStatus: details.status,
        providerCode: details.code,
        providerMessage: details.message,
      },
      "Offerwall.me returned an unsupported list response",
    );
    throw new OfferwallMeError(
      "Offerwall.me returned an invalid response. Please try again later.",
      502,
      "provider_api_failure",
    );
  }
}

function publicApiItem(item: OfferwallMeApiItem, context: OfferwallMeApiContext, category: OfferwallMeApiCategory) {
  return {
    id: item.id,
    title: item.title,
    provider: item.provider,
    image: item.image,
    description: item.description,
    instructions: item.instructions,
    rewardUnits: item.rewardUnits,
    rewardAmount: item.rewardAmount,
    estimatedFcx: calculateEstimatedOfferwallMeReward(
      item.rewardUnits,
      context.rewardValue,
      context.rewardShare,
      context.fcxUsdValue,
    ),
    duration: item.duration,
    status: item.status,
    devices: item.devices,
    countries: item.countries,
    remainingViews: item.remainingViews,
    dailyLimit: item.dailyLimit,
    createdAt: item.createdAt,
    launchTicket: item.startUrl
      ? createOfferwallMeLaunchTicket(
          context.userId,
          item.startUrl,
          context.privateSecret,
        )
      : null,
    category,
  };
}

async function getTaskSessionUser(req: Request) {
  const user = await verifyToken(req.headers.authorization);
  return { user, admin: getAdminClient() };
}

router.get("/offerwallme/session", async (req: Request, res: Response) => {
  try {
    const user = await verifyToken(req.headers.authorization);
    const admin = getAdminClient();
    const [{ data: profile, error: profileError }, { data: settings, error: settingsError }] =
      await Promise.all([
        admin.from("profiles").select("id,is_banned,wallet_status").eq("id", user.id).maybeSingle(),
        admin.from("platform_settings").select("offerwallme_enabled").eq("id", 1).maybeSingle(),
      ]);

    if (profileError || settingsError) {
      logger.error("Offerwall.me session configuration lookup failed");
      res.status(503).json({ error: "Offerwall.me is temporarily unavailable" });
      return;
    }
    if (!profile || profile.is_banned || profile.wallet_status !== "active") {
      res.status(403).json({ error: "This account cannot access Offerwall.me" });
      return;
    }
    if (!settings?.offerwallme_enabled) {
      res.status(503).json({ error: "Offerwall.me is temporarily unavailable" });
      return;
    }

    const publicApiKey = process.env["OFFERWALLME_PUBLIC_API_KEY"];
    const privateSecret = process.env["OFFERWALLME_SECRET_KEY"];
    if (!publicApiKey || !privateSecret) {
      logger.error("Offerwall.me placement credentials are not configured");
      res.status(503).json({ error: "Offerwall.me is not configured" });
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    const url = createOfferwallMeSignedUrl(
      publicApiKey,
      privateSecret,
      profile.id,
      now + 60 * 60,
      now,
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({ url });
  } catch (error) {
    if (errorStatus(error) >= 500 && !(error instanceof OfferwallMeError)) {
      logger.error("Offerwall.me session creation failed");
    }
    res.status(errorStatus(error)).json({ error: errorMessage(error) });
  }
});

router.get("/offerwallme/api/launch", (req: Request, res: Response) => {
  try {
    const ticket = typeof req.query["ticket"] === "string" ? req.query["ticket"] : "";
    const privateSecret = process.env["OFFERWALLME_SECRET_KEY"];
    if (!privateSecret) throw new OfferwallMeError("Offerwall.me is not configured", 503);
    let launch: ReturnType<typeof readOfferwallMeLaunchTicket>;
    try {
      launch = readOfferwallMeLaunchTicket(ticket, privateSecret);
    } catch {
      throw new OfferwallMeError("Invalid or expired Offerwall.me launch link", 400);
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.redirect(302, launch.url);
  } catch (error) {
    const status = errorStatus(error);
    res.status(status).type("text/plain").send(errorMessage(error));
  }
});

router.get("/offerwallme/api/:category", async (req: Request, res: Response) => {
  const requestedCategory = req.params["category"];
  const categoryName = typeof requestedCategory === "string" ? requestedCategory : "";
  const category = parseCategory(categoryName);
  try {
    if (!category) {
      res.status(404).json({ error: "Unknown Offerwall.me category" });
      return;
    }
    const context = await getOfferwallMeApiContext(req);
    const items = await fetchOfferwallMeItems(context, category);
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ data: items.map((item) => publicApiItem(item, context, category)) });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500 && !(error instanceof OfferwallMeError)) {
      logger.error({ category: categoryName }, "Offerwall.me API list failed");
    }
    res.status(status).json({ error: errorMessage(error) });
  }
});

router.get("/offerwallme/api/tasks/sessions", async (req: Request, res: Response) => {
  try {
    const { user, admin } = await getTaskSessionUser(req);
    const { data, error } = await admin
      .from("offerwallme_task_sessions")
      .select("id,provider_task_id,title,provider,image_url,instructions,provider_reward,estimated_fcx,estimated_usd,devices,countries,status,proof_text,provider_status,provider_message,started_at,expires_at,submitted_at,created_at,updated_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ sessions: data ?? [], serverNow: new Date().toISOString() });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500 && !(error instanceof OfferwallMeError)) {
      logger.error("Offerwall.me task session lookup failed");
    }
    res.status(status).json({ error: errorMessage(error) });
  }
});

router.post("/offerwallme/api/tasks/start", async (req: Request, res: Response) => {
  try {
    const taskId = typeof req.body?.taskId === "string" ? req.body.taskId : "";
    if (!taskId || taskId.length > 128) {
      throw new OfferwallMeError(
        "This Offerwall.me task has invalid configuration.",
        400,
        "invalid_task_configuration",
      );
    }
    const context = await getOfferwallMeApiContext(req);
    const admin = getAdminClient();
    const { data: previous, error: previousError } = await admin
      .from("offerwallme_task_sessions")
      .select("id,provider_task_id,title,provider,image_url,instructions,provider_reward,estimated_fcx,estimated_usd,devices,countries,status,proof_text,provider_status,provider_message,started_at,expires_at,submitted_at,created_at,updated_at")
      .eq("user_id", context.userId)
      .eq("provider_task_id", taskId)
      .maybeSingle();
    if (previousError) throw previousError;
    if (previous) {
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ session: previous, duplicate: true, serverNow: new Date().toISOString() });
      return;
    }

    const items = await fetchOfferwallMeItems(context, "tasks", taskId);
    const item = items.find((candidate) => candidate.id === taskId);
    if (!item) {
      logger.info(
        {
          category: "tasks",
          taskId,
          requestCountry: context.country,
          providerHttpStatus: 200,
          providerStatus: 200,
          providerTaskFound: false,
        },
        "Offerwall.me task was not present in the country-scoped feed",
      );
      throw new OfferwallMeError(
        "This task is no longer available or has expired.",
        404,
        "task_unavailable",
      );
    }
    const countryEligibility = checkOfferwallMeCountryEligibility(
      item.countries,
      context.country,
      true,
      item.countriesProvided,
    );
    logger.info(
      {
        category: "tasks",
        taskId,
        requestCountry: context.country,
        providerHttpStatus: 200,
        providerStatus: 200,
        providerCountriesProvided: item.countriesProvided,
        providerCountries: item.countries,
        countryEligibility,
      },
      "Offerwall.me task country eligibility checked",
    );
    const estimatedFcx = calculateEstimatedOfferwallMeReward(
      item.rewardUnits,
      context.rewardValue,
      context.rewardShare,
      context.fcxUsdValue,
    );
    const startAttempt = await createOfferwallMeTaskSessionAfterEligibility(
      item,
      context.country,
      req.get("user-agent") ?? "",
      true,
      async () => await admin
        .from("offerwallme_task_sessions")
        .insert({
          user_id: context.userId,
          provider_task_id: item.id,
          title: item.title,
          provider: item.provider,
          image_url: item.image,
          instructions: item.instructions ?? item.description,
          provider_reward: item.rewardAmount,
          estimated_fcx: estimatedFcx,
          estimated_usd: estimatedFcx === null ? null : estimatedFcx * context.fcxUsdValue,
          devices: item.devices,
          countries: item.countries,
        })
        .select("id,provider_task_id,title,provider,image_url,instructions,provider_reward,estimated_fcx,estimated_usd,devices,countries,status,proof_text,provider_status,provider_message,started_at,expires_at,submitted_at,created_at,updated_at")
        .single(),
    );
    if (!startAttempt.eligible) {
      switch (startAttempt.reason) {
        case "country_not_supported":
          throw new OfferwallMeError(
            "This task is not available in your country.",
            403,
            "country_not_supported",
          );
        case "invalid_task_configuration":
          throw new OfferwallMeError(
            "Offerwall.me could not verify this task's country eligibility.",
            503,
            "invalid_task_configuration",
          );
        case "device_not_supported":
          throw new OfferwallMeError(
            "This task is not available on your device.",
            403,
            "device_not_supported",
          );
      }
    }
    const { data: created, error: createError } = startAttempt.value;
    if (createError?.code === "23505") {
      const { data: raced, error: raceError } = await admin
        .from("offerwallme_task_sessions")
        .select("id,provider_task_id,title,provider,image_url,instructions,provider_reward,estimated_fcx,estimated_usd,devices,countries,status,proof_text,provider_status,provider_message,started_at,expires_at,submitted_at,created_at,updated_at")
        .eq("user_id", context.userId)
        .eq("provider_task_id", taskId)
        .maybeSingle();
      if (raceError) throw raceError;
      if (raced) {
        res.setHeader("Cache-Control", "private, no-store");
        res.json({ session: raced, duplicate: true, serverNow: new Date().toISOString() });
        return;
      }
    }
    if (createError) throw createError;
    res.setHeader("Cache-Control", "private, no-store");
    res.status(201).json({
      session: created,
      launchTicket: item.startUrl
        ? createOfferwallMeLaunchTicket(context.userId, item.startUrl, context.privateSecret)
        : null,
      serverNow: new Date().toISOString(),
    });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500 && !(error instanceof OfferwallMeError)) {
      logger.error("Offerwall.me task start failed");
    }
    res.status(status).json({ error: errorMessage(error), code: errorCode(error) });
  }
});

router.post("/offerwallme/api/tasks/launch", async (req: Request, res: Response) => {
  try {
    const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) {
      throw new OfferwallMeError("Invalid Offerwall.me task session", 400);
    }
    const context = await getOfferwallMeApiContext(req);
    const admin = getAdminClient();
    const { data: session, error } = await admin
      .from("offerwallme_task_sessions")
      .select("provider_task_id,status,expires_at")
      .eq("id", sessionId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw error;
    if (!session) throw new OfferwallMeError("Task session not found", 404);
    if (session.status !== "started" || Date.parse(session.expires_at) <= Date.now()) {
      throw new OfferwallMeError("This task session is no longer active", 409);
    }
    const item = (await fetchOfferwallMeItems(context, "tasks"))
      .find((candidate) => candidate.id === session.provider_task_id);
    if (!item?.startUrl) throw new OfferwallMeError("This task has no current provider start link", 404);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      launchTicket: createOfferwallMeLaunchTicket(context.userId, item.startUrl, context.privateSecret),
    });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500 && !(error instanceof OfferwallMeError)) {
      logger.error("Offerwall.me task launch failed");
    }
    res.status(status).json({ error: errorMessage(error) });
  }
});

router.post("/offerwallme/api/tasks/submit", async (req: Request, res: Response) => {
  try {
    const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : "";
    const proof = typeof req.body?.proof === "string" ? req.body.proof.trim() : "";
    if (!/^[0-9a-f-]{36}$/i.test(sessionId) || !proof || proof.length > 4000) {
      throw new OfferwallMeError("Enter valid task proof before submitting", 400);
    }

    const context = await getOfferwallMeApiContext(req);
    const admin = getAdminClient();
    const { data: session, error: sessionError } = await admin
      .from("offerwallme_task_sessions")
      .select("id,provider_task_id,status,expires_at,provider_status,provider_message")
      .eq("id", sessionId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) throw new OfferwallMeError("Task session not found", 404);
    if (session.status === "submitted") {
      res.setHeader("Cache-Control", "private, no-store");
      res.json({
        status: session.provider_status,
        message: session.provider_message,
        duplicate: true,
      });
      return;
    }

    const items = await fetchOfferwallMeItems(context, "tasks");
    if (!items.some((item) => item.id === session.provider_task_id)) {
      throw new OfferwallMeError("That task is no longer available", 404);
    }

    const { data: submitting, error: beginError } = await admin.rpc(
      "begin_offerwallme_task_submission",
      {
        p_session_id: sessionId,
        p_user_id: context.userId,
        p_proof_text: proof,
      },
    );
    if (beginError) throw beginError;
    if (!submitting || typeof submitting !== "object" || !("success" in submitting) || submitting.success !== true) {
      const error = submitting && typeof submitting === "object" && "error" in submitting && typeof submitting.error === "string"
        ? submitting.error
        : "This task session cannot accept proof";
      throw new OfferwallMeError(error, error === "Task session expired" ? 410 : 409);
    }

    let response: globalThis.Response;
    try {
      response = await fetch("https://offerwall.me/tasksubmit.php", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          api: context.publicApiKey,
          token: context.apiToken,
          id: context.userId,
          ...getSignedIdentity(context),
          country: context.country,
          task_id: session.provider_task_id,
          proof,
        }),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      logger.warn("Offerwall.me task proof request timed out or failed");
      throw new OfferwallMeError("Offerwall.me did not confirm receipt. Check the provider task before retrying.", 502);
    }
    if (!response.ok) {
      await admin.rpc("finish_offerwallme_task_submission", {
        p_session_id: sessionId,
        p_user_id: context.userId,
        p_accepted: false,
        p_provider_status: String(response.status),
        p_provider_message: "Offerwall.me rejected the proof request",
      });
      logger.warn({ status: response.status }, "Offerwall.me task submission failed");
      throw new OfferwallMeError("Offerwall.me could not accept the submission", 502);
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new OfferwallMeError("Offerwall.me returned an invalid task response", 502);
    }
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new OfferwallMeError("Offerwall.me returned an invalid task response", 502);
    }
    const providerResult = result as Record<string, unknown>;
    const providerStatus = typeof providerResult.status === "string" || typeof providerResult.status === "number"
      ? String(providerResult.status).slice(0, 64)
      : null;
    const providerMessage = typeof providerResult.message === "string"
      ? providerResult.message.slice(0, 500)
      : null;
    const { error: finishError } = await admin.rpc("finish_offerwallme_task_submission", {
      p_session_id: sessionId,
      p_user_id: context.userId,
      p_accepted: true,
      p_provider_status: providerStatus,
      p_provider_message: providerMessage,
    });
    if (finishError) throw finishError;
    res.setHeader("Cache-Control", "no-store");
    res.json({ status: providerStatus, message: providerMessage, duplicate: false });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500 && !(error instanceof OfferwallMeError)) {
      logger.error("Offerwall.me task submission failed");
    }
    res.status(status).json({ error: errorMessage(error) });
  }
});

router.get("/offerwallme/rewards", async (req: Request, res: Response) => {
  try {
    const { user, admin } = await getTaskSessionUser(req);
    const pageValue = typeof req.query["page"] === "string" ? Number(req.query["page"]) : 0;
    const page = Number.isInteger(pageValue) && pageValue >= 0 ? pageValue : 0;
    const pageSize = 50;
    const { data, error } = await admin
      .from("offerwallme_rewards")
      .select("id,provider_reward,provider_reward_value,fcx_reward,status,offer_name,offer_type,completed_at,reversed_at,created_at", { count: "exact" })
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .range(page * pageSize, page * pageSize + pageSize - 1);
    if (error) throw error;
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ rewards: data ?? [], page, pageSize });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500 && !(error instanceof OfferwallMeError)) {
      logger.error("Offerwall.me reward history lookup failed");
    }
    res.status(status).json({ error: errorMessage(error) });
  }
});

router.post("/offerwallme-postback", async (req: Request, res: Response) => {
  const secret = process.env["OFFERWALLME_SECRET_KEY"];
  if (!secret) {
    res.status(503).type("text/plain").send("temporarily unavailable");
    return;
  }

  try {
    const postback = parseOfferwallMePostback(req.body, secret);
    const admin = getAdminClient();
    await settleVerifiedOfferwallMePostback(postback, async (verified) => {
      const { data, error } = await admin.rpc("settle_offerwallme_reward", {
        p_sub_id: verified.userId,
        p_transaction_id: verified.transactionId,
        p_provider_reward: verified.providerReward,
        p_reward_value: verified.rewardValue,
        p_status: verified.status,
        p_offer_name: verified.offerName,
        p_offer_type: verified.offerType,
        p_provider_metadata: verified.metadata,
      });
      if (error) {
        const dbErrorCode = typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
          ? error.code
          : "unknown";
        logger.error({ dbErrorCode }, "Offerwall.me settlement RPC failed");
        throw error;
      }
      return data;
    });
    res.status(200).type("text/plain").send("ok");
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500) logger.error("Offerwall.me postback settlement failed");
    res.status(status).type("text/plain").send(errorMessage(error));
  }
});

router.get("/offerwallme/admin-status", async (req: Request, res: Response) => {
  try {
    const user = await verifyToken(req.headers.authorization);
    await requireAdmin(user.id);
    const admin = getAdminClient();
    const [{ data: settings, error: settingsError }, { count, error: reversalsError }] =
      await Promise.all([
        admin
          .from("platform_settings")
          .select("offerwallme_enabled,offerwallme_reward_share,offerwallme_reward_value,exchange_rate_fcx_usd")
          .eq("id", 1)
          .maybeSingle(),
        admin
          .from("offerwallme_rewards")
          .select("id", { count: "exact", head: true })
          .eq("status", "reversal_pending"),
      ]);

    if (settingsError || reversalsError || !settings) {
      logger.error("Offerwall.me admin status lookup failed");
      res.status(503).json({ error: "Offerwall.me status is unavailable" });
      return;
    }

    const publicKeyConfigured = Boolean(process.env["OFFERWALLME_PUBLIC_API_KEY"]);
    const secretConfigured = Boolean(process.env["OFFERWALLME_SECRET_KEY"]);
    const apiConfigured = Boolean(process.env["OFFERWALLME_API_TOKEN"]);
    const databaseConfigured = Boolean(process.env["SUPABASE_URL"] && process.env["SUPABASE_SERVICE_ROLE_KEY"]);
    const credentialsConfigured = publicKeyConfigured && secretConfigured && apiConfigured;
    const configured = databaseConfigured && credentialsConfigured && Number(settings.offerwallme_reward_value) > 0;

    res.json({
      enabled: settings.offerwallme_enabled,
      credentialsConfigured,
      apiConfigured,
      callbackVerificationConfigured: secretConfigured,
      databaseConfigured,
      integrationReady: configured,
      providerRewardValue: Number(settings.offerwallme_reward_value),
      userRewardShare: Number(settings.offerwallme_reward_share),
      fcxUsdValue: Number(settings.exchange_rate_fcx_usd),
      callbackUrl: CALLBACK_URL,
      pendingReversals: count ?? 0,
    });
  } catch (error) {
    const status = errorStatus(error);
    if (status >= 500) logger.error("Offerwall.me admin status request failed");
    res.status(status).json({ error: errorMessage(error) });
  }
});

export default router;
