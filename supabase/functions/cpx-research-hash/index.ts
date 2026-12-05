/**
 * cpx-research-hash
 * ─────────────────
 * Called by authenticated FaucetX clients to retrieve the CPX Research
 * secure_hash for the current user's widget session.
 *
 * The hash is: MD5(app_id + ext_user_id + CPX_HASH_KEY)
 * Keeping CPX_HASH_KEY server-side prevents exposure in client bundles.
 */

import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { createHash } from "node:crypto";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey",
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
    // ── Auth ────────────────────────────────────────────────────────────────
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "Unauthorized" }, 401);
    }

    const token = authHeader.slice(7);
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return json({ error: "Invalid token" }, 401);
    }

    // ── Fetch user's telegram_id from profile ────────────────────────────
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError || !profile?.id) {
      return json({ error: "Profile not found" }, 404);
    }

    // ── Read CPX credentials from env ────────────────────────────────────
    const appId = Deno.env.get("CPX_APP_ID");
    // CPX Research uses a single "Security Hash" for both widget signing
    // and postback verification.
    const securityHash = Deno.env.get("CPX_SECURE_HASH") ?? Deno.env.get("CPX_SECURITY_HASH");

    if (!appId || !securityHash) {
      console.warn("CPX_APP_ID or CPX_SECURITY_HASH not configured");
      return json({ error: "CPX Research not configured" }, 503);
    }

    // ── Compute secure hash ──────────────────────────────────────────────
    // CPX Research: MD5(app_id + ext_user_id + security_hash)
    const extUserId = profile.id;
    const secureHash = createHash("md5")
      .update(appId + extUserId + securityHash)
      .digest("hex");

    return json({ app_id: appId, ext_user_id: extUserId, secure_hash: secureHash });
  } catch (err) {
    console.error("cpx-research-hash error:", err);
    return json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      500,
    );
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
