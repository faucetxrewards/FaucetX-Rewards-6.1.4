import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Apikey, X-Client-Info",
};

const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const reviewChannel =
  Deno.env.get("WITHDRAWAL_REVIEW_CHANNEL") ?? "@faucetx_pay";

if (!botToken || !serviceRoleKey) {
  throw new Error("Missing Telegram or Supabase service configuration.");
}

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type Payload = {
  record_type: "fcx" | "crypto";
  withdrawal_id: string;
  username: string;
  amount: string;
  value_usd: string;
  coin: string;
  network: string;
  transaction_url: string;
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(value: unknown, max = 500): string {
  return String(value ?? "Not provided")
    .slice(0, max)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function isServiceRoleRequest(req: Request): boolean {
  const authHeader = req.headers.get("Authorization") ?? "";
  const authToken = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (authToken && authToken === serviceRoleKey) return true;

  const apikey = req.headers.get("apikey") ?? "";
  if (apikey && apikey === serviceRoleKey) return true;

  const payloadPart = authToken.split(".")[1];
  if (!payloadPart) return false;

  try {
    const normalized = payloadPart.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as { role?: unknown };
    return typeof payload.role === "string" && payload.role === "service_role";
  } catch {
    return false;
  }
}

async function sendMessage(
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  const response = await fetch(
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: reviewChannel,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    },
  );
  const result = (await response.json().catch(() => null)) as {
    ok?: boolean;
    description?: string;
  } | null;
  if (response.ok && result?.ok === true) return { ok: true };
  return {
    ok: false,
    error: String(
      result?.description ?? `Telegram returned HTTP ${response.status}`,
    ).slice(0, 300),
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST")
    return json({ ok: false, error: "Method not allowed" }, 405);

  // The API server invokes this function with the service-role key, not a user
  // JWT. Accept either the raw service-role secret or a valid service_role JWT.
  if (!isServiceRoleRequest(req)) {
    return json({ ok: false, error: "Service authentication required" }, 401);
  }

  let payload: Payload;
  try {
    payload = (await req.json()) as Payload;
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const required = [
    payload.record_type,
    payload.withdrawal_id,
    payload.username,
    payload.amount,
    payload.value_usd,
    payload.coin,
    payload.network,
  ];
  if (required.some((value) => !String(value ?? "").trim())) {
    return json(
      { ok: false, error: "Incomplete withdrawal review payload" },
      400,
    );
  }

  const { data: existing, error: existingError } = await supabase
    .from("withdrawal_review_notifications")
    .select("status, attempts")
    .eq("record_type", payload.record_type)
    .eq("withdrawal_id", payload.withdrawal_id)
    .maybeSingle();
  if (existingError)
    return json(
      { ok: false, error: "Unable to check notification state" },
      500,
    );
  if (existing?.status === "sent") return json({ ok: true, duplicate: true });

  const { error: claimError } = await supabase
    .from("withdrawal_review_notifications")
    .upsert(
      {
        record_type: payload.record_type,
        withdrawal_id: payload.withdrawal_id,
        status: "pending",
        attempts: Number(existing?.attempts ?? 0) + 1,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "record_type,withdrawal_id" },
    );
  if (claimError)
    return json({ ok: false, error: "Unable to reserve notification" }, 500);

  const amountUnit = payload.record_type === "crypto" ? payload.coin : "USDT";
  const transactionUrl = String(payload.transaction_url ?? "").trim();
  const transactionLine = /^https?:\/\//i.test(transactionUrl)
    ? `<a href="${escapeHtml(transactionUrl, 512)}">🔗 View Transaction</a>`
    : "🔗 Transaction URL: Not provided";
  const text = [
    "<b>💸 WITHDRAWAL PAID</b>",
    "",
    `🎉 Congratulations ${escapeHtml(payload.username, 128)}!`,
    "",
    "You have successfully received your withdrawal.",
    "",
    `💰 Amount: ${escapeHtml(payload.amount, 80)} ${escapeHtml(amountUnit, 24)}`,
    `💵 Value: $${escapeHtml(payload.value_usd, 80)}`,
    `💳 Payment: ${escapeHtml(payload.coin, 24)}`,
    `🌐 Network: ${escapeHtml(payload.network, 40)}`,
    "",
    "✅ Status: PAID",
    "",
    transactionLine,
    "",
    "━━━━━━━━━━━━━━",
    "🚀 FaucetX Rewards",
  ].join("\n");

  try {
    const delivery = await sendMessage(text);
    if (!delivery.ok)
      throw new Error(
        delivery.error ?? "Telegram rejected the channel message",
      );
    await supabase
      .from("withdrawal_review_notifications")
      .update({
        status: "sent",
        sent_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("record_type", payload.record_type)
      .eq("withdrawal_id", payload.withdrawal_id);
    return json({ ok: true, duplicate: false });
  } catch (error) {
    const deliveryError =
      error instanceof Error
        ? error.message.slice(0, 300)
        : "Telegram channel delivery failed";
    await supabase
      .from("withdrawal_review_notifications")
      .update({
        status: "failed",
        last_error: deliveryError,
        updated_at: new Date().toISOString(),
      })
      .eq("record_type", payload.record_type)
      .eq("withdrawal_id", payload.withdrawal_id);
    return json({ ok: false, error: deliveryError }, 502);
  }
});
