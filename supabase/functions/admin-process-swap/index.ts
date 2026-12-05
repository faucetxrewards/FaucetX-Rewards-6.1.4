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
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const token = authHeader.slice(7);
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Check admin status
    const { data: adminUser } = await supabase
      .from("admin_users")
      .select("role")
      .eq("user_id", user.id)
      .maybeSingle();

    if (!adminUser) {
      return new Response(JSON.stringify({ error: "Admin access required" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const { swap_id, action } = await req.json();

    if (!swap_id || !["approve", "reject"].includes(action)) {
      return new Response(JSON.stringify({ error: "Invalid request. Requires swap_id and action (approve|reject)" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Get swap request
    const { data: swap } = await supabase
      .from("swap_requests")
      .select("*")
      .eq("id", swap_id)
      .single();

    if (!swap) {
      return new Response(JSON.stringify({ error: "Swap request not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    if (swap.status !== "pending") {
      return new Response(JSON.stringify({ error: `Swap already ${swap.status}` }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    if (action === "reject") {
      await supabase.from("swap_requests").update({ status: "rejected", processed_by: user.id, processed_at: new Date().toISOString() }).eq("id", swap_id);

      await supabase.channel("fcx-pay").send({
        type: "broadcast",
        event: "swap_rejected",
        payload: { user_id: swap.user_id, swap_id },
      });

      return new Response(JSON.stringify({ success: true, status: "rejected" }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Approve: deduct FCX and credit crypto wallet (recorded as pending credit)
    const fcxAmount = Number(swap.fcx_amount);
    const estimatedUsd = Number(swap.estimated_usd);

    // Execute atomic swap via RPC
    const { data: result, error: rpcError } = await supabase.rpc("approve_swap", {
      p_swap_id: swap_id,
      p_admin_id: user.id,
    });

    if (rpcError) {
      console.error("Swap approval RPC error:", rpcError);
      return new Response(JSON.stringify({ error: rpcError.message }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Broadcast events
    await supabase.channel("fcx-pay").send({
      type: "broadcast",
      event: "swap_approved",
      payload: {
        user_id: swap.user_id,
        swap_id,
        fcx_amount: fcxAmount,
        estimated_usd: estimatedUsd,
        target_currency: swap.target_currency,
      },
    });

    return new Response(
      JSON.stringify({ success: true, status: "approved", result }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("admin-process-swap error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
