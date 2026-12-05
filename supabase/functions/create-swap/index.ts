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

const coinGeckoIds: Record<string, string> = {
  usdt: "tether",
  usdc: "usd-coin",
  ton: "the-open-network",
};

async function getTargetPrice(currency: string): Promise<number> {
  const id = coinGeckoIds[currency];
  const headers: Record<string, string> = { Accept: "application/json" };
  const apiKey = Deno.env.get("COINGECKO_API_KEY");
  if (apiKey) headers["x-cg-demo-api-key"] = apiKey;

  try {
    const response = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd`,
      { headers, signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) throw new Error(`Price provider returned ${response.status}`);
    const body = await response.json() as Record<string, { usd?: number }>;
    const price = Number(body[id]?.usd);
    if (!Number.isFinite(price) || price <= 0) throw new Error("Invalid live price");
    return price;
  } catch (error) {
    // Stablecoin swaps can safely use their $1 peg during a brief quote outage.
    if (currency === "usdt" || currency === "usdc") return 1;
    throw error;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const token = authHeader.slice(7);
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { fcx_amount, target_currency } = await req.json();
    const amount = Number(fcx_amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return new Response(JSON.stringify({ error: "Invalid FCX amount" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const normalizedCurrency = target_currency?.toLowerCase();
    if (!["usdt", "usdc", "ton"].includes(normalizedCurrency)) {
      return new Response(
        JSON.stringify({ error: "Target currency must be USDT, USDC, or TON" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const targetPrice = await getTargetPrice(normalizedCurrency);
    const { data: result, error: swapError } = await supabase.rpc(
      "execute_fcx_crypto_swap",
      {
        p_user_id: user.id,
        p_fcx_amount: amount,
        p_target_currency: normalizedCurrency,
        p_target_price_usd: targetPrice,
      },
    );
    if (swapError) {
      return new Response(JSON.stringify({ error: swapError.message }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!result?.success || !result?.swap) {
      return new Response(JSON.stringify({ error: result?.error ?? "Swap failed" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    await supabase.channel("fcx-pay").send({
      type: "broadcast",
      event: "swap_approved",
      payload: {
        user_id: user.id,
        swap_id: result.swap.id,
        fcx_amount: amount,
        estimated_usd: result.swap.estimated_usd,
        token_amount: result.swap.token_amount,
        target_currency: normalizedCurrency,
      },
    });

    return new Response(
      JSON.stringify(result),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("create-swap error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
