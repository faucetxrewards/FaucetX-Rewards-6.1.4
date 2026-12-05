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
    const body = await req.json();

    // Verify IPN signature
    const { data: settings } = await supabase
      .from("platform_settings")
      .select("nowpayments_ip_secret")
      .eq("id", 1)
      .maybeSingle();

    if (settings?.nowpayments_ip_secret) {
      const signature = req.headers.get("x-nowpayments-sig") || "";
      // NOWPayments IPN uses HMAC SHA512 with the IPN secret
      const crypto = globalThis.crypto;
      const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(settings.nowpayments_ip_secret),
        { name: "HMAC", hash: "SHA-512" },
        false,
        ["sign"],
      );
      const signed = await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(JSON.stringify(body)),
      );
      const expectedSig = Array.from(new Uint8Array(signed))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      if (signature !== expectedSig) {
        return new Response(JSON.stringify({ error: "Invalid signature" }), {
          status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const orderId = body.order_id;
    const paymentStatus = body.payment_status;

    if (!orderId) {
      return new Response(JSON.stringify({ error: "Missing order_id" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: deposit } = await supabase
      .from("advertiser_deposits")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();

    if (!deposit) {
      return new Response(JSON.stringify({ error: "Deposit not found" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (deposit.status === "confirmed") {
      return new Response(JSON.stringify({ success: true, message: "Already confirmed" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // NOWPayments statuses: waiting, confirming, confirmed, sending, partially_paid, finished, failed, expired
    if (paymentStatus === "finished" || paymentStatus === "confirmed") {
      // Credit advertiser wallet
      await supabase
        .from("advertiser_deposits")
        .update({
          status: "confirmed",
          confirmed_at: new Date().toISOString(),
          metadata: body,
        })
        .eq("id", deposit.id);

      await supabase.rpc("credit_advertiser_wallet", {
        p_advertiser_id: deposit.advertiser_id,
        p_amount: deposit.amount_usd,
      });

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (paymentStatus === "failed" || paymentStatus === "expired") {
      await supabase
        .from("advertiser_deposits")
        .update({ status: "failed", metadata: body })
        .eq("id", deposit.id);

      return new Response(JSON.stringify({ success: true, message: "Marked as failed" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Update metadata for intermediate statuses
    await supabase
      .from("advertiser_deposits")
      .update({ metadata: body })
      .eq("id", deposit.id);

    return new Response(JSON.stringify({ success: true, message: "Updated" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message ?? "Internal error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
