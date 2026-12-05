import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const supabase = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const { initData, startParam } = await req.json();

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

    if (!userDataStr || !authDate || !hash) {
      return new Response(
        JSON.stringify({ error: "Invalid initData format" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const tgUser = JSON.parse(userDataStr);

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

      if (authError || !authUser.user) {
        return new Response(
          JSON.stringify({ error: "Failed to create auth user", details: authError?.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Get settings for signup bonus
      const { data: settings } = await supabase
        .from("platform_settings")
        .select("signup_bonus")
        .eq("id", 1)
        .maybeSingle();

      const signupBonus = settings?.signup_bonus ?? 0;

      // Create profile
      const { data: newProfile, error: profileError } = await supabase
        .from("profiles")
        .insert({
          id: authUser.user.id,
          telegram_id: tgUser.id,
          username: tgUser.username ?? null,
          first_name: tgUser.first_name ?? null,
          last_name: tgUser.last_name ?? null,
          photo_url: tgUser.photo_url ?? null,
          language_code: tgUser.language_code ?? "en",
          wallet_balance: signupBonus,
          total_earned: signupBonus,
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
          user_id: authUser.user.id,
          type: "bonus",
          amount: signupBonus,
          balance_after: signupBonus,
          description: "Signup bonus",
        });
      }

      // Process referral if start_param contains a referral code
      if (startParam && startParam.startsWith("ref_")) {
        const referralCode = startParam.slice(4);
        const { error: refError } = await supabase.rpc("process_referral", {
          p_referred_id: authUser.user.id,
          p_referral_code: referralCode,
        });
        if (!refError) {
          await supabase.from("notifications").insert({
            user_id: authUser.user.id,
            title: "Welcome to FaucetX!",
            body: "You joined via a referral link. A signup bonus has been credited to your wallet.",
            type: "reward",
          });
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
    return new Response(
      JSON.stringify({ error: err.message ?? "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
