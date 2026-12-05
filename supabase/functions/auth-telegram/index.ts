import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("VITE_SUPABASE_URL");
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
const riskHashSecret = Deno.env.get("RISK_HASH_SECRET") ?? supabaseServiceKey;

if (!supabaseUrl || !supabaseServiceKey || !riskHashSecret) {
  throw new Error("Missing Supabase configuration. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the function environment.");
}

const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const replyKeyboard = {
  keyboard: [["💰 Balance", "👥 Referral"]],
  resize_keyboard: true,
  is_persistent: true,
};

async function sendBotMessage(chatId: number | string, text: string): Promise<void> {
  if (!botToken) return;
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", reply_markup: replyKeyboard }),
    });
  } catch {
    // Non-fatal — don't block auth if bot message fails
  }
}

async function verifyTelegramInitData(initData: string, botTokenValue: string): Promise<boolean> {
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) return false;

  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const encoder = new TextEncoder();
  const webAppDataKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode("WebAppData"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const secretKey = await crypto.subtle.sign(
    "HMAC",
    webAppDataKey,
    encoder.encode(botTokenValue),
  );
  const checkKey = await crypto.subtle.importKey("raw", secretKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const calculatedHash = new Uint8Array(await crypto.subtle.sign("HMAC", checkKey, encoder.encode(dataCheckString)))
    .reduce((hex, byte) => hex + byte.toString(16).padStart(2, "0"), "");
  return calculatedHash === receivedHash;
}

async function hashRiskValue(value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(riskHashSecret!),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  // Validate POST method
  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: `Method ${req.method} not allowed. Use POST.` }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const { initData, deviceId } = await req.json();

    if (!initData) {
      return new Response(
        JSON.stringify({ error: "Missing Telegram initData" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const params = new URLSearchParams(initData);
    const userDataStr = params.get("user");
    const authDate = params.get("auth_date");
    const hash = params.get("hash");
    const signedStartParam = params.get("start_param");

    if (!userDataStr || !authDate || !hash) {
      return new Response(
        JSON.stringify({ error: "Invalid initData format" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let tgUser: { id?: number; username?: string; first_name?: string; last_name?: string; photo_url?: string; language_code?: string };
    try {
      tgUser = JSON.parse(userDataStr);
    } catch {
      return new Response(
        JSON.stringify({ error: "Invalid Telegram user data" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (!botToken || !tgUser.id || !(await verifyTelegramInitData(initData, botToken))) {
      return new Response(
        JSON.stringify({ error: "Invalid Telegram authentication data" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Check auth freshness (within 24 hours)
    const authTimestamp = parseInt(authDate, 10);
    const now = Math.floor(Date.now() / 1000);
    if (now - authTimestamp > 86400) {
      return new Response(
        JSON.stringify({ error: "Auth data expired" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Find or create profile
    const { data: existingProfile } = await supabase
      .from("profiles")
      .select("id, telegram_id, referral_code, is_banned")
      .eq("telegram_id", tgUser.id)
      .maybeSingle();

    let profile = existingProfile;

    if (!existingProfile) {
      // Create new auth user (passwordless, email is a placeholder)
      const fakeEmail = `tg_${tgUser.id}@faucetx.internal`;
      let resolvedUser: { id: string } | null = null;

      const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
        email: fakeEmail,
        email_confirm: true,
        user_metadata: {
          telegram_id: tgUser.id,
          username: tgUser.username,
          first_name: tgUser.first_name,
          last_name: tgUser.last_name,
          photo_url: tgUser.photo_url,
        },
      });

      if (authError || !authUser?.user) {
        // User may already exist in auth.users from a previous failed attempt —
        // look them up by email and reuse the existing auth identity.
        const alreadyExists =
          authError?.message?.toLowerCase().includes("already registered") ||
          authError?.message?.toLowerCase().includes("already been registered") ||
          authError?.message?.toLowerCase().includes("duplicate") ||
          authError?.status === 422;

        if (!alreadyExists) {
          return new Response(
            JSON.stringify({ error: "Failed to create auth user", details: authError?.message }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        // getUserByEmail doesn't exist in this sdk version — use the Auth REST API directly
        const lookupRes = await fetch(
          `${supabaseUrl}/auth/v1/admin/users?email=${encodeURIComponent(fakeEmail)}&page=1&per_page=1`,
          { headers: { Authorization: `Bearer ${supabaseServiceKey}`, apikey: supabaseServiceKey } }
        );
        const lookupData = await lookupRes.json();
        const foundUser = lookupData?.users?.[0];

        if (!foundUser?.id) {
          return new Response(
            JSON.stringify({ error: "Failed to resolve existing auth user", details: lookupData }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        resolvedUser = foundUser;
      } else {
        resolvedUser = authUser.user;
      }

      // Get settings for signup bonus
      const { data: settings } = await supabase
        .from("platform_settings")
        .select("signup_bonus, max_ads_per_session")
        .eq("id", 1)
        .maybeSingle();

      const signupBonus = settings?.signup_bonus ?? 0;
      const maxMiningAds = settings?.max_ads_per_session ?? 10;

      // Create profile
      const { data: newProfile, error: profileError } = await supabase
        .from("profiles")
        .insert({
          id: resolvedUser!.id,
          telegram_id: tgUser.id,
          username: tgUser.username ?? null,
          first_name: tgUser.first_name ?? null,
          last_name: tgUser.last_name ?? null,
          photo_url: tgUser.photo_url ?? null,
          language_code: tgUser.language_code ?? "en",
          earned_balance: 0,
          promotional_balance: signupBonus,
          wallet_balance: signupBonus,
          total_earned: 0,
        })
        .select("id, telegram_id, referral_code, is_banned")
        .single();

      if (profileError || !newProfile) {
        return new Response(
          JSON.stringify({ error: "Failed to create profile", details: profileError?.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      profile = newProfile;

      // Log signup bonus transaction
      if (signupBonus > 0) {
        await supabase.from("transactions").insert({
          user_id: resolvedUser!.id,
          type: "bonus",
          amount: signupBonus,
          balance_after: signupBonus,
          description: "Signup bonus",
                  metadata: { balance_type: "promotional", source: "signup" },
        });
      }

      // Send welcome bot message to new user
      await sendBotMessage(tgUser.id, `👋 <b>Welcome to FaucetX, ${tgUser.first_name ?? "friend"}!</b>\n\n⛏️ Start mining FCX coins and boost your rewards by watching ads.\n\n🎁 Check the Referrals tab to invite friends and earn even more!`);

      // Only use the start parameter carried inside Telegram's signed initData.
      // The JSON request field is supplied by the browser and must never decide
      // referral attribution on its own.
      const referralStartParam = signedStartParam;
      const referralIdentifier = referralStartParam?.startsWith("ref_")
        ? referralStartParam.slice(4)
        : referralStartParam && /^\d+$/.test(referralStartParam)
          ? referralStartParam
          : null;
      if (referralIdentifier) {
        const { data: refResult, error: refError } = await supabase.rpc("process_referral", {
          p_referred_id: resolvedUser!.id,
          p_referral_identifier: referralIdentifier,
        });
        if (!refError && refResult?.success) {
          await supabase.from("notifications").insert({
            user_id: resolvedUser!.id,
            title: "Welcome to FaucetX!",
            body: `You joined via a referral link. Complete all ${maxMiningAds} mining ad boosts in one session to become an active referral.`,
            type: "reward",
          });

          // Notify the referrer that attribution succeeded; reward is settled
          // only after the referred user completes every mining ad boost.
          const { data: referrerProfile } = await supabase
            .from("profiles")
            .select("telegram_id, first_name")
            .eq("id", refResult?.referrer_id ?? "")
            .maybeSingle();

          if (referrerProfile?.telegram_id) {
            await sendBotMessage(
              referrerProfile.telegram_id,
              `🎁 <b>New referral!</b>\n\n${tgUser.first_name ?? "Someone"} just joined FaucetX using your link. You will earn FCX after they complete all <b>${maxMiningAds} mining ad boosts</b> in one session.`
            );
          }
        }
      }
    } else {
      // Update profile info if changed
      await supabase
        .from("profiles")
        .update({
          username: tgUser.username ?? null,
          first_name: tgUser.first_name ?? null,
          last_name: tgUser.last_name ?? null,
          photo_url: tgUser.photo_url ?? null,
        })
        .eq("id", existingProfile.id);
    }

    if (!profile) {
      return new Response(
        JSON.stringify({ error: "Telegram profile is unavailable" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const { data: botStartEvent, error: botStartEventError } = await supabase
      .from("telegram_bot_start_events")
      .select("started_at")
      .eq("telegram_id", tgUser.id)
      .maybeSingle();
    if (botStartEventError) {
      console.warn("telegram_bot_start_profile_sync_unavailable", { code: botStartEventError.code });
    } else if (botStartEvent?.started_at) {
      const { error: botStartSyncError } = await supabase
        .from("profiles")
        .update({ telegram_bot_started_at: botStartEvent.started_at })
        .eq("id", profile.id)
        .is("telegram_bot_started_at", null);
      if (botStartSyncError) {
        console.warn("telegram_bot_start_profile_sync_failed", { code: botStartSyncError.code });
      }
    }

    const forwardedFor = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    const ipValue = forwardedFor || req.headers.get("cf-connecting-ip") || "unknown";
    const deviceValue = typeof deviceId === "string" && /^[a-f0-9-]{16,128}$/i.test(deviceId) ? deviceId : null;
    await supabase.rpc("record_account_risk_context", {
      p_user_id: profile!.id,
      p_device_hash: deviceValue ? await hashRiskValue(deviceValue) : null,
      p_ip_hash: await hashRiskValue(ipValue),
      p_event_type: existingProfile ? "auth" : "account_created",
    });

    if (profile?.is_banned) {
      return new Response(
        JSON.stringify({ error: "Account is banned" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Generate a session token for this user
    const fakeEmail = `tg_${tgUser.id}@faucetx.internal`;
    const { data: signInData, error: signInError } = await supabase.auth.admin.generateLink({
      type: "magiclink",
      email: fakeEmail,
    });

    if (signInError || !signInData) {
      return new Response(
        JSON.stringify({ error: "Failed to generate session", details: signInError?.message }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Extract the token from the magic link and exchange for a session
    const tokenUrl = signInData.properties?.action_link;
    if (!tokenUrl) {
      return new Response(
        JSON.stringify({ error: "Failed to extract token" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const tokenHash = new URL(tokenUrl).searchParams.get("token") ?? "";
    const { data: verifyData, error: verifyError } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: "magiclink",
    });

    if (verifyError || !verifyData.session) {
      return new Response(
        JSON.stringify({ error: "Failed to verify session", details: verifyError?.message }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        access_token: verifyData.session.access_token,
        refresh_token: verifyData.session.refresh_token,
        expires_at: verifyData.session.expires_at,
        user_id: profile.id,
        telegram_id: profile.telegram_id,
        referral_code: profile.referral_code,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error("Auth error:", errorMsg);
    
    // Handle JSON parsing errors
    if (errorMsg.includes("JSON")) {
      return new Response(
        JSON.stringify({ error: "Invalid JSON in request body", details: errorMsg }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ error: errorMsg || "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
