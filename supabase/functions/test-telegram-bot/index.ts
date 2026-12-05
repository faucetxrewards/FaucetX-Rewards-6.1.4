const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const telegramBotToken = Deno.env.get("TELEGRAM_BOT_TOKEN");

function json(body: Record<string, unknown>, status = 200): Response {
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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed", ok: false }, 405);

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid JSON request body", ok: false }, 400);
  }

  const chatId = text(body.chat_id, 128);
  if (!chatId) return json({ error: "chat_id is required", ok: false }, 400);

  if (!telegramBotToken) {
    return json({
      error: "Telegram bot token not configured",
      ok: false,
      available: false,
    }, 500);
  }

  try {
    const getChatResponse = await fetch(`https://api.telegram.org/bot${telegramBotToken}/getChat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId }),
    });

    const chatResult = await getChatResponse.json().catch(() => null);

    if (!getChatResponse.ok || !chatResult?.ok) {
      return json({
        error: "Telegram could not find this chat.",
        ok: false,
        available: false,
        details: chatResult?.description ?? "Unknown error",
      }, 200);
    }

    const getMeResponse = await fetch(`https://api.telegram.org/bot${telegramBotToken}/getMe`);
    const meResult = await getMeResponse.json().catch(() => null);
    const botUserId = meResult?.ok && Number.isInteger(meResult.result?.id) ? meResult.result.id : null;
    if (!getMeResponse.ok || !botUserId) {
      return json({
        error: "Telegram bot identity could not be verified.",
        ok: false,
        available: false,
        details: meResult?.description ?? "The bot token is invalid or unavailable.",
      }, 200);
    }

    const memberResponse = await fetch(`https://api.telegram.org/bot${telegramBotToken}/getChatMember`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, user_id: botUserId }),
    });
    const memberResult = await memberResponse.json().catch(() => null);
    const memberStatus = memberResult?.ok ? memberResult.result?.status : null;
    const activeStatuses = new Set(["member", "administrator", "creator"]);
    if (!memberResponse.ok || !memberResult?.ok || !activeStatuses.has(memberStatus)) {
      return json({
        error: "The verification bot does not have access to this chat.",
        ok: false,
        available: false,
        details: memberResult?.description ?? `Bot membership status is ${memberStatus ?? "unknown"}. Add the bot to the chat and grant the required permissions.`,
        bot_status: memberStatus ?? "unknown",
      }, 200);
    }

    return json({
      ok: true,
      available: true,
      chat_id: chatId,
      chat_type: chatResult.result?.type ?? "unknown",
      chat_title: chatResult.result?.title ?? chatResult.result?.username ?? null,
      bot_status: memberStatus,
      message: "Bot has access to this chat",
    }, 200);
  } catch (error) {
    return json({
      error: `Connection test failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      ok: false,
      available: false,
    }, 200);
  }
});
