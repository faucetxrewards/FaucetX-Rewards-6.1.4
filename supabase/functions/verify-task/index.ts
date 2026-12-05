import { createClient } from "npm:@supabase/supabase-js@2.57.4";

// Deploy this function with verify_jwt = false. It validates user JWTs itself
// and provider postbacks use their per-task shared secret.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, X-Task-Postback-Secret",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("VITE_SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const telegramBotToken = Deno.env.get("TELEGRAM_BOT_TOKEN");

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type JsonObject = Record<string, unknown>;

function json(body: JsonObject, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function text(value: unknown, maxLength = 160): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maxLength);
  return clean || null;
}

function configOf(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

function telegramChatId(taskUrl: unknown, verification: JsonObject): string | null {
  const configured = text(verification.telegram_chat_id, 128);
  if (configured && (/^-?\d+$/.test(configured) || /^@[A-Za-z0-9_]{5,}$/.test(configured))) {
    return configured;
  }

  const rawUrl = text(taskUrl, 2048);
  if (!rawUrl) return null;
  let url: URL;
  try {
    url = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`);
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() !== "t.me") return null;
  const path = url.pathname.replace(/^\/+|\/+$/g, "");
  // Invite links are not stable public identifiers and cannot be checked by
  // getChatMember without disclosing/guessing a private chat id.
  if (!/^[A-Za-z0-9_]{5,}$/.test(path)) return null;
  return `@${path}`;
}

async function loadSession(sessionId: string) {
  return await supabase.from("task_sessions")
    .select("id, user_id, task_id")
    .eq("id", sessionId)
    .maybeSingle();
}

async function saveVerification(
  sessionId: string,
  userId: string,
  verified: boolean,
  method: string,
  evidence: JsonObject,
  error: string | null,
) {
  return await supabase.rpc("verify_external_task_session", {
    p_session_id: sessionId,
    p_user_id: userId,
    p_verified: verified,
    p_method: method,
    p_evidence: evidence,
    p_error: error,
  });
}

function rpcJson(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : { success: value === true, value: value ?? null };
}

function sanitizePayload(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (typeof value === "string") return text(value, 512);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizePayload(item, depth + 1));
  if (!value || typeof value !== "object") return null;
  const clean: JsonObject = {};
  for (const [key, item] of Object.entries(value as JsonObject).slice(0, 30)) {
    // Do not persist credentials if a provider also submits them in its JSON.
    if (/secret|authorization|password/i.test(key)) continue;
    clean[text(key, 64) ?? "field"] = sanitizePayload(item, depth + 1);
  }
  return clean;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed" }, 405);

  let body: JsonObject;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
    body = parsed as JsonObject;
  } catch {
    return json({ success: false, error: "Invalid JSON request body" }, 400);
  }

  const action = text(body.action, 32);
  const sessionId = text(body.session_id, 128);
  if (!action || !sessionId) return json({ success: false, error: "action and session_id are required" }, 400);

  if (action === "verify") {
    const authorization = req.headers.get("Authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (!match) return json({ success: false, error: "Bearer authentication is required" }, 401);

    const { data: authData, error: authError } = await supabase.auth.getUser(match[1]);
    if (authError || !authData.user) return json({ success: false, error: "Invalid or expired authentication token" }, 401);
    const userId = authData.user.id;

    const { data: session, error: sessionError } = await loadSession(sessionId);
    if (sessionError) return json({ success: false, error: "Unable to load task session" }, 500);
    if (!session) return json({ success: false, error: "Task session not found" }, 404);
    if (session.user_id !== userId) return json({ success: false, error: "Task session does not belong to caller" }, 403);

    const { data: task, error: taskError } = await supabase.from("sponsored_tasks")
      .select("id, url, category, verification_method, task_config")
      .eq("id", session.task_id)
      .maybeSingle();
    if (taskError) return json({ success: false, error: "Unable to load task" }, 500);
    if (!task) return json({ success: false, error: "Task not found" }, 404);

    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("telegram_id")
      .eq("id", userId)
      .maybeSingle();
    if (profileError) return json({ success: false, error: "Unable to load profile" }, 500);

    const taskConfig = configOf(task.task_config);
    const verification = configOf(taskConfig.verification);
    const channelTask = task.category === "telegram_join" ||
      text(taskConfig.platform, 32) === "telegram" ||
      text(verification.channel, 32) === "telegram" ||
      typeof verification.telegram_chat_id === "string";
    if (configOf(taskConfig.channel_campaign).version === 1) {
      return json({
        success: false,
        verified: false,
        error_code: "channel_campaign_flow_required",
        error: "Telegram Channel campaigns require initial membership and retention verification.",
      }, 409);
    }
    const verificationMethod = text(verification.method, 48) ?? text(task.verification_method, 48);
    const subcategory = text(taskConfig.subcategory, 64)?.toLowerCase();
    const persistUnavailable = async (method: string, error: string, evidence: JsonObject) => {
      const { data, error: rpcError } = await saveVerification(sessionId, userId, false, method, evidence, error);
      if (rpcError) return json({ success: false, error: "Unable to record verification result" }, 500);
      return json({ ...rpcJson(data), verified: false, error, can_submit_proof: true });
    };

    if (subcategory === "bot interaction") {
      return await persistUnavailable(
        "telegram_bot_interaction",
        "Telegram bot interaction cannot be verified automatically; submit proof instead",
        { provider: "telegram", verification: "bot_interaction", available: false },
      );
    }
    if (!channelTask || verificationMethod !== "automatic") {
      return json({ success: false, verified: false, error: "automatic_unavailable", can_submit_proof: true });
    }

    const chatId = telegramChatId(task.url, verification);
    if (!telegramBotToken || !chatId || profile?.telegram_id === null || profile?.telegram_id === undefined) {
      return await persistUnavailable(
        "telegram_membership",
        "Telegram membership verification is unavailable; submit proof instead",
        { provider: "telegram", verification: "membership", available: false },
      );
    }

    let member: JsonObject | null = null;
    try {
      const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/getChatMember`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, user_id: profile.telegram_id }),
      });
      const payload = await response.json().catch(() => null);
      if (response.ok && payload?.ok && payload.result && typeof payload.result === "object") member = payload.result;
    } catch {
      member = null;
    }
    if (!member) {
      return await persistUnavailable(
        "telegram_membership",
        "Telegram membership could not be verified; submit proof instead",
        { provider: "telegram", verification: "membership", chat_id: chatId, available: false },
      );
    }

    const status = text(member.status, 32);
    
    // Check membership status against configured requirements
    const membershipStatus = text(verification.telegram_membership_status, 32) ?? "any_member";
    let verified = false;
    
    if (membershipStatus === "any_member") {
      // Accept: creator, administrator, member, or restricted (if is_member)
      verified = status === "creator" || status === "administrator" || status === "member" ||
        (status === "restricted" && member.is_member === true);
    } else if (membershipStatus === "member_only") {
      // Accept: only member, administrator, or creator (more strict)
      verified = status === "creator" || status === "administrator" || status === "member";
    }
    
    const evidence = {
      provider: "telegram",
      chat_id: chatId,
      membership_status: status ?? "unknown",
      verified_at: new Date().toISOString(),
    };
    const verificationError = verified ? null : `We couldn't verify that you've joined the Telegram ${taskConfig.platform === "telegram" ? "channel/group" : "chat"} yet. Please join and try again.`;
    
    // Record verification attempt before saving result
    const { error: attemptError } = await supabase.from("task_verification_attempts").insert({
      session_id: sessionId,
      user_id: userId,
      method: "telegram_membership",
      submitted_data: {
        chat_id: chatId,
        telegram_user_id: profile.telegram_id,
      },
      success: verified,
      status: verified ? "verified" : "not_joined",
      error_code: verified ? null : "not_joined",
      error: verificationError,
    });
    
    if (attemptError) {
      return json({ success: false, error: "Unable to record verification attempt" }, 500);
    }
    
    const { data: result, error: rpcError } = await saveVerification(
      sessionId,
      userId,
      verified,
      "telegram_membership",
      evidence,
      verificationError,
    );
    if (rpcError) return json({ success: false, error: "Unable to record verification result" }, 500);
    return json({
      ...rpcJson(result),
      verified,
      method: "telegram_membership",
      ...(verified ? {} : { error: verificationError, can_submit_proof: true }),
    });
  }

  if (action === "postback") {
    const eventId = text(body.external_event_id, 256);
    const suppliedSecret = req.headers.get("x-task-postback-secret");
    if (!eventId || !suppliedSecret) return json({ success: false, error: "Missing postback credentials" }, 400);
    const { data: session, error: sessionError } = await loadSession(sessionId);
    if (sessionError) return json({ success: false, error: "Unable to load task session" }, 500);
    if (!session) return json({ success: false, error: "Task session not found" }, 404);
    const { data: secretMatches, error: secretError } = await supabase.rpc("verify_task_postback_secret", {
      p_session_id: session.id,
      p_secret: suppliedSecret,
    });
    if (secretError || secretMatches !== true) {
      return json({ success: false, error: "Invalid postback credentials" }, 401);
    }
    const { data: result, error: rpcError } = await supabase.rpc("confirm_task_postback", {
      p_session_id: sessionId,
      p_external_event_id: eventId,
      p_payload: sanitizePayload(body),
    });
    if (rpcError) return json({ success: false, error: "Unable to confirm postback" }, 500);
    return json(rpcJson(result));
  }

  return json({ success: false, error: "Unsupported action" }, 400);
});