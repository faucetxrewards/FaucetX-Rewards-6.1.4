import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import {
  classifyTelegramApiResult,
  classifyTelegramNetworkFailure,
  getAdminTelegramTestEligibilityError,
  type TelegramSendResult,
  validateTelegramBroadcastDraft,
} from "../_shared/admin-telegram-broadcast.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Apikey, X-Client-Info",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL");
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
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

function safeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const result = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return result.length > 0 && result.length <= maxLength ? result : null;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function authenticateAdmin(req: Request): Promise<{ id: string }> {
  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!token || token === serviceRoleKey) throw Object.assign(new Error("Authentication required."), { status: 401 });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) throw Object.assign(new Error("Invalid or expired session."), { status: 401 });
  const { data: admin, error: adminError } = await supabase.from("admin_users")
    .select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (adminError) throw new Error("Unable to validate administrator access.");
  if (!admin) throw Object.assign(new Error("Administrator access required."), { status: 403 });
  return { id: data.user.id };
}

async function getEligibleCount(): Promise<number> {
  const { count, error } = await supabase.from("profiles")
    .select("id", { count: "exact", head: true })
    .not("telegram_id", "is", null)
    .gt("telegram_id", 0)
    .eq("is_banned", false)
    .eq("wallet_status", "active");
  if (error) throw new Error("Unable to estimate potential Telegram recipients.");
  return count ?? 0;
}

async function validateDraft(body: JsonObject) {
  const label = safeText(body.label, 120);
  if (!label) throw new Error("Enter a broadcast label between 1 and 120 characters.");
  const draft = validateTelegramBroadcastDraft(body.editor_content, body.inline_keyboard);
  return { label, draft };
}

function telegramPayload(html: string, keyboard: unknown): JsonObject {
  const replyMarkup = Array.isArray(keyboard) && keyboard.length > 0
    ? { inline_keyboard: keyboard }
    : undefined;
  return {
    text: html,
    parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };
}

async function telegramSend(chatId: number | string, html: string, keyboard: unknown) {
  if (!telegramBotToken) throw new Error("Telegram Bot API is not configured.");
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, ...telegramPayload(html, keyboard) }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    return classifyTelegramNetworkFailure(error);
  }
  const payload = await response.json().catch(() => null) as JsonObject | null;
  return classifyTelegramApiResult(response.status, payload);
}

async function recordOutcome(
  deliveryId: string,
  attempts: number,
  result: TelegramSendResult,
) {
  const retryAllowed = result.outcome === "retry" && attempts < 5;
  const { error } = await supabase.rpc("finish_admin_telegram_broadcast_delivery", {
    p_delivery_id: deliveryId,
    p_outcome: retryAllowed ? "retry" : result.outcome === "retry" ? "failed" : result.outcome,
    p_error_code: result.outcome === "sent" ? null : result.errorCode,
    p_retry_after_seconds: result.outcome === "retry" && retryAllowed
      ? Math.min(2_147_483_647, Math.max(1, Math.ceil(result.retryAfterSeconds ?? 5)))
      : null,
  });
  if (error) throw new Error("Unable to record Telegram delivery outcome.");
}

async function triggerWorker(broadcastId: string): Promise<void> {
  const endpoint = `${supabaseUrl}/functions/v1/admin-telegram-broadcast`;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey!,
      },
      body: JSON.stringify({ action: "worker", broadcast_id: broadcastId }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      console.error("telegram_broadcast_worker_continuation_rejected", {
        broadcast_id: broadcastId,
        status: response.status,
      });
    }
  } catch {
    console.error("telegram_broadcast_worker_continuation_failed", { broadcast_id: broadcastId });
  }
}

async function runWorker(broadcastId: string): Promise<void> {
  const stopAt = Date.now() + 45_000;
  while (Date.now() < stopAt) {
    const { data, error } = await supabase.rpc("claim_admin_telegram_broadcast_delivery", {
      p_broadcast_id: broadcastId,
    });
    if (error) throw new Error("Unable to claim the next broadcast delivery.");
    const claim = asObject(data);
    if (claim.state === "WAIT") {
      const waitMs = Math.max(1, Math.min(Number(claim.wait_ms) || 100, 45_000));
      if (Date.now() + waitMs >= stopAt) break;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }
    if (claim.state === "QUEUED" || claim.state === "SENDING" || claim.state === "DELIVERY") {
      if (claim.state !== "DELIVERY") continue;
    } else {
      return;
    }

    if (
      typeof claim.delivery_id !== "string" ||
      typeof claim.telegram_chat_id !== "number" ||
      typeof claim.telegram_html !== "string"
    ) {
      throw new Error("Broadcast delivery claim is malformed.");
    }
    const result = await telegramSend(
      claim.telegram_chat_id,
      claim.telegram_html,
      claim.inline_keyboard,
    );
    await recordOutcome(claim.delivery_id, Number(claim.attempts) || 1, result);
    if ("pauseBroadcast" in result && result.pauseBroadcast) {
      const { error: pauseError } = await supabase.rpc("pause_admin_telegram_broadcast_for_system_error", {
        p_broadcast_id: broadcastId,
        p_error_code: result.errorCode,
      });
      if (pauseError) throw new Error("Unable to pause the broadcast after a Telegram service error.");
      return;
    }
  }

  await triggerWorker(broadcastId);
}

async function launchWorker(broadcastId: string) {
  EdgeRuntime.waitUntil(runWorker(broadcastId).catch((error) => {
    console.error("telegram_broadcast_worker_failed", {
      broadcast_id: broadcastId,
      message: error instanceof Error ? error.message : "unknown",
    });
  }));
}

async function countsForBroadcast(adminId: string, broadcastId: string) {
  const { data, error } = await supabase.rpc("get_admin_telegram_broadcast_counts", {
    p_admin_user_id: adminId,
    p_broadcast_id: broadcastId,
  });
  if (error) throw new Error("Unable to load broadcast delivery counts.");
  return asObject(data);
}

async function recordTestFailure(
  adminId: string,
  code: string,
  status = 409,
): Promise<Response> {
  const { error } = await supabase.from("admin_telegram_broadcast_audit").insert({
    admin_user_id: adminId,
    action: "TEST_FAILED",
    metadata: { error_code: code },
  });
  if (error) {
    console.error("telegram_broadcast_test_audit_failed", { code: error.code });
    return json({
      success: false,
      error_code: "TEST_AUDIT_WRITE_FAILED",
      error: "Could not record the test delivery attempt. Contact an administrator.",
    }, 500);
  }
  return json({ success: false, error_code: code, error: "Test message could not be delivered." }, status);
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST is required." }, 405);

  const body = asObject(await req.json().catch(() => null));
  const action = safeText(body.action, 24);
  if (!action) return json({ error: "Action is required." }, 400);

  try {
    if (action === "worker") {
      if ((req.headers.get("Authorization") ?? "") !== `Bearer ${serviceRoleKey}`) {
        return json({ error: "Unauthorized." }, 401);
      }
      const broadcastId = safeText(body.broadcast_id, 64);
      if (!broadcastId) return json({ error: "Broadcast ID is required." }, 400);
      await launchWorker(broadcastId);
      return json({ success: true });
    }

    const admin = await authenticateAdmin(req);
    if (action === "estimate") {
      return json({ success: true, audience: "POTENTIAL_RECIPIENTS", recipient_count: await getEligibleCount() });
    }

    if (action === "test") {
      if (!telegramBotToken) {
        return recordTestFailure(admin.id, "MISSING_BOT_TOKEN", 503);
      }
      const { draft } = await validateDraft(body);
      const { data: profile, error } = await supabase.from("profiles")
        .select("telegram_id,telegram_bot_started_at,is_banned,wallet_status")
        .eq("id", admin.id)
        .maybeSingle();
      if (error) {
        console.error("telegram_broadcast_admin_profile_lookup_failed", { code: error.code });
        return recordTestFailure(admin.id, "ADMIN_PROFILE_LOOKUP_FAILED", 500);
      }
      if (!profile) {
        return recordTestFailure(admin.id, "TELEGRAM_PROFILE_NOT_FOUND");
      }
      if (profile.telegram_id === null || profile.telegram_id === undefined) {
        return recordTestFailure(admin.id, "TELEGRAM_ACCOUNT_NOT_LINKED");
      }
      const eligibilityError = getAdminTelegramTestEligibilityError(
        profile,
        true,
      );
      if (eligibilityError) {
        return recordTestFailure(admin.id, eligibilityError.code, eligibilityError.status);
      }
      const result = await telegramSend(Number(profile.telegram_id), draft.telegramHtml, draft.inlineKeyboard);
      const { error: auditError } = await supabase.from("admin_telegram_broadcast_audit").insert({
        admin_user_id: admin.id,
        action: result.outcome === "sent" ? "TEST_SENT" : "TEST_FAILED",
        metadata: { error_code: result.outcome === "sent" ? null : result.errorCode },
      });
      if (auditError) throw new Error("Unable to record the test message audit.");
      if (result.outcome !== "sent") {
        return json({
          success: false,
          error_code: result.errorCode,
          error: "Telegram did not confirm delivery of the administrator test message.",
        }, 502);
      }
      return json({ success: true });
    }

    if (action === "save_draft") {
      const { label, draft } = await validateDraft(body);
      const draftId = body.draft_id === null || body.draft_id === undefined
        ? null
        : safeText(body.draft_id, 36);
      const idempotencyKey = safeText(body.idempotency_key, 36);
      if ((draftId && !isUuid(draftId)) || (!draftId && (!idempotencyKey || !isUuid(idempotencyKey)))) {
        return json({ success: false, error: "Draft request identifier is invalid." }, 400);
      }
      const { data, error } = await supabase.rpc("save_admin_telegram_broadcast_draft", {
        p_admin_user_id: admin.id,
        p_draft_id: draftId,
        p_idempotency_key: idempotencyKey,
        p_label: label,
        p_editor_content: body.editor_content,
        p_telegram_html: draft.telegramHtml,
        p_inline_keyboard: draft.inlineKeyboard,
      });
      if (error) {
        if (error.message.includes("not owned")) return json({ success: false, error: "Only the creating administrator can edit this draft." }, 403);
        throw new Error("Unable to save the Telegram broadcast draft.");
      }
      const result = asObject(data);
      if (result.success !== true || typeof result.draft_id !== "string") {
        throw new Error("Draft save returned an invalid response.");
      }
      return json({ success: true, draft_id: result.draft_id, duplicate_request: result.duplicate_request === true });
    }

    if (action === "create") {
      if (!telegramBotToken) return json({ success: false, error: "Telegram broadcast delivery is not configured." }, 503);
      const { label, draft } = await validateDraft(body);
      const idempotencyKey = safeText(body.idempotency_key, 36);
      if (!idempotencyKey || !isUuid(idempotencyKey)) {
        return json({ success: false, error: "Broadcast request identifier is invalid." }, 400);
      }
      const { data, error } = await supabase.rpc("create_admin_telegram_broadcast", {
        p_admin_user_id: admin.id,
        p_idempotency_key: idempotencyKey,
        p_label: label,
        p_editor_content: body.editor_content,
        p_telegram_html: draft.telegramHtml,
        p_inline_keyboard: draft.inlineKeyboard,
      });
      if (error) {
        if (error.message.includes("No eligible Telegram recipients")) {
          return json({ success: false, error: "No potential Telegram recipients are available for this broadcast." }, 409);
        }
        throw new Error("Unable to create the broadcast queue.");
      }
      const result = asObject(data);
      if (result.success !== true || typeof result.broadcast_id !== "string") {
        throw new Error("Broadcast queue returned an invalid response.");
      }
      if (result.status !== "COMPLETED" && result.status !== "FAILED" && result.status !== "CANCELLED") {
        await launchWorker(result.broadcast_id);
      }
      return json({
        success: true,
        broadcast_id: result.broadcast_id,
        recipient_count: result.recipient_count,
        duplicate_request: result.duplicate_request === true,
      }, result.duplicate_request === true ? 200 : 202);
    }

    if (action === "launch_draft") {
      if (!telegramBotToken) return json({ success: false, error: "Telegram broadcast delivery is not configured." }, 503);
      const draftId = safeText(body.draft_id, 36);
      if (!draftId || !isUuid(draftId)) return json({ success: false, error: "Draft identifier is invalid." }, 400);
      const { data, error } = await supabase.rpc("queue_admin_telegram_broadcast_draft", {
        p_admin_user_id: admin.id,
        p_draft_id: draftId,
      });
      if (error) {
        if (error.message.includes("No eligible Telegram recipients")) {
          return json({ success: false, error: "No potential Telegram recipients are available for this broadcast." }, 409);
        }
        if (error.message.includes("not owned")) return json({ success: false, error: "Only the creating administrator can launch this draft." }, 403);
        throw new Error("Unable to queue the Telegram broadcast draft.");
      }
      const result = asObject(data);
      if (result.success !== true || typeof result.broadcast_id !== "string") {
        throw new Error("Draft queue returned an invalid response.");
      }
      if (result.status === "QUEUED" || result.status === "SENDING") await launchWorker(result.broadcast_id);
      return json({
        success: true,
        broadcast_id: result.broadcast_id,
        recipient_count: result.recipient_count,
        duplicate_request: result.duplicate_request === true,
      }, result.duplicate_request === true ? 200 : 202);
    }

    if (action === "history") {
      const { data, error } = await supabase.from("admin_telegram_broadcasts")
        .select("id,created_by,label,audience,recipient_count,status,created_at,started_at,completed_at")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw new Error("Unable to load broadcast history.");
      const creators = [...new Set((data ?? []).map((broadcast) => broadcast.created_by))];
      const { data: profiles, error: profileError } = creators.length
        ? await supabase.from("profiles").select("id,first_name,username").in("id", creators)
        : { data: [], error: null };
      if (profileError) throw new Error("Unable to load broadcast creator details.");
      const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
      const history = await Promise.all((data ?? []).map(async (broadcast) => ({
        ...broadcast,
        creator: profileById.get(broadcast.created_by) ?? null,
        counts: await countsForBroadcast(admin.id, broadcast.id),
        can_manage: broadcast.created_by === admin.id,
      })));
      return json({ success: true, history });
    }

    if (action === "details") {
      const broadcastId = safeText(body.broadcast_id, 64);
      if (!broadcastId) return json({ error: "Broadcast ID is required." }, 400);
      const { data: broadcast, error } = await supabase.from("admin_telegram_broadcasts")
        .select("id,created_by,label,audience,recipient_count,status,created_at,started_at,completed_at,editor_content,inline_keyboard")
        .eq("id", broadcastId)
        .maybeSingle();
      if (error) throw new Error("Unable to load broadcast details.");
      if (!broadcast) return json({ error: "Broadcast not found." }, 404);
      const { data: deliveries, error: deliveryError } = await supabase.from("admin_telegram_broadcast_deliveries")
        .select("status,attempts,last_error_code,sent_at,created_at,next_attempt_at")
        .eq("broadcast_id", broadcastId)
        .order("updated_at", { ascending: false })
        .limit(100);
      if (deliveryError) throw new Error("Unable to load delivery records.");
      return json({
        success: true,
        broadcast: broadcast.created_by === admin.id && broadcast.status === "DRAFT"
          ? broadcast
          : Object.fromEntries(Object.entries(broadcast).filter(([key]) => !["editor_content", "inline_keyboard"].includes(key))),
        counts: await countsForBroadcast(admin.id, broadcastId),
        deliveries: deliveries ?? [],
        can_manage: broadcast.created_by === admin.id,
      });
    }

    if (action === "manage") {
      const broadcastId = safeText(body.broadcast_id, 64);
      const managementAction = safeText(body.management_action, 16);
      if (!broadcastId || !["pause", "resume", "cancel"].includes(managementAction ?? "")) {
        return json({ error: "Broadcast and valid management action are required." }, 400);
      }
      const { data, error } = await supabase.rpc("manage_admin_telegram_broadcast", {
        p_admin_user_id: admin.id,
        p_broadcast_id: broadcastId,
        p_action: managementAction,
      });
      if (error) {
        if (error.message.includes("not owned")) return json({ error: "Only the creating administrator can manage this broadcast." }, 403);
        throw new Error("Unable to update broadcast status.");
      }
      const result = asObject(data);
      if (managementAction === "resume" && result.success === true) await launchWorker(broadcastId);
      return json(result);
    }

    return json({ error: "Unsupported action." }, 400);
  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error
      ? Number((error as { status?: unknown }).status) || 500
      : 500;
    return json({
      success: false,
      error: error instanceof Error ? error.message : "Broadcast request failed.",
    }, status);
  }
}

Deno.serve(handle);
