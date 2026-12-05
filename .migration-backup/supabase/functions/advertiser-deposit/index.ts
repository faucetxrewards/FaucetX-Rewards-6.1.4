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

const NOWPAYMENTS_API = "https://api.nowpayments.io/v1";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing auth" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: authError } = await supabase.auth.getUser(token);
    if (authError || !userData.user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const amount = Number(body.amount);
    const paymentMethod = body.paymentMethod || "crypto";
    const payCurrency = body.payCurrency || "usdt";

    if (!amount || amount < 1) {
      return new Response(JSON.stringify({ error: "Minimum deposit is $1" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Get advertiser
    const { data: advertiser } = await supabase
      .from("advertisers")
      .select("id, status")
      .eq("user_id", userData.user.id)
      .maybeSingle();

    if (!advertiser) {
      return new Response(JSON.stringify({ error: "Advertiser account not found" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (advertiser.status !== "active") {
      return new Response(JSON.stringify({ error: "Advertiser account suspended" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Check if NOWPayments is configured
    const { data: settings } = await supabase
      .from("platform_settings")
      .select("nowpayments_enabled, nowpayments_api_key, min_deposit_usd")
      .eq("id", 1)
      .maybeSingle();

    if (!settings?.nowpayments_enabled) {
      return new Response(JSON.stringify({ error: "Payments not available yet. Contact admin." }), {
        status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!settings.nowpayments_api_key) {
      return new Response(JSON.stringify({ error: "Payment provider not configured. Contact admin." }), {
        status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (amount < Number(settings.min_deposit_usd || 5)) {
      return new Response(JSON.stringify({ error: `Minimum deposit is $${settings.min_deposit_usd}` }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Create deposit record (pending)
    const { data: deposit, error: depositError } = await supabase
      .from("advertiser_deposits")
      .insert({
        advertiser_id: advertiser.id,
        amount_usd: amount,
        payment_method: paymentMethod,
        status: "pending",
      })
      .select("*")
      .single();

    if (depositError || !deposit) {
      return new Response(JSON.stringify({ error: "Failed to create deposit" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Call NOWPayments API to create an invoice
    const invoicePayload: Record<string, unknown> = {
      price_amount: amount,
      price_currency: "usd",
      order_id: deposit.id,
      order_description: `Advertiser deposit - ${advertiser.id}`,
      ipn_callback_url: `${supabaseUrl}/functions/v1/advertiser-deposit-ipn`,
      success_url: `${supabaseUrl}/functions/v1/advertiser-deposit?status=success&deposit_id=${deposit.id}`,
      cancel_url: `${supabaseUrl}/functions/v1/advertiser-deposit?status=cancel&deposit_id=${deposit.id}`,
    };

    if (paymentMethod === "crypto") {
      invoicePayload.pay_currency = payCurrency.toLowerCase();
    }

    const npResponse = await fetch(`${NOWPAYMENTS_API}/invoice`, {
      method: "POST",
      headers: {
        "x-api-key": settings.nowpayments_api_key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(invoicePayload),
    });

    const npData = await npResponse.json();

    if (!npResponse.ok || !npData?.id) {
      // Update deposit to failed
      await supabase
        .from("advertiser_deposits")
        .update({ status: "failed", metadata: npData })
        .eq("id", deposit.id);

      return new Response(JSON.stringify({
        error: npData?.message || "Failed to create payment invoice",
      }), {
        status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Update deposit with NOWPayments invoice info
    await supabase
      .from("advertiser_deposits")
      .update({
        nowpayments_id: npData.id,
        payment_url: npData.invoice_url,
        pay_currency: npData.pay_currency || payCurrency,
        pay_address: npData.pay_address || null,
        metadata: npData,
      })
      .eq("id", deposit.id);

    return new Response(JSON.stringify({
      success: true,
      deposit_id: deposit.id,
      payment_url: npData.invoice_url,
      nowpayments_id: npData.id,
      amount_usd: amount,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message ?? "Internal error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
