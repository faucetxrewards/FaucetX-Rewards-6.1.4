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

    const { query, exact } = await req.json();

    if (!query || typeof query !== "string") {
      return new Response(JSON.stringify({ error: "Search query required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    let searchQuery = query.trim();
    let isHandle = false;

    if (searchQuery.startsWith("$")) {
      searchQuery = searchQuery.slice(1);
      isHandle = true;
    }

    const isTelegramId = /^\d+$/.test(searchQuery);

    let results: any[] = [];

    if (exact) {
      // Exact match - find one user
      if (isHandle) {
        const { data } = await supabase
          .from("profiles")
          .select("id, telegram_id, username, first_name, last_name, photo_url, faucetx_handle, is_verified, wallet_balance")
          .ilike("faucetx_handle", searchQuery)
          .limit(1);

        if (data) results = data;
      } else if (isTelegramId) {
        const { data } = await supabase
          .from("profiles")
          .select("id, telegram_id, username, first_name, last_name, photo_url, faucetx_handle, is_verified, wallet_balance")
          .eq("telegram_id", parseInt(searchQuery))
          .limit(1);

        if (data) results = data;
      } else {
        // Try username
        const { data } = await supabase
          .from("profiles")
          .select("id, telegram_id, username, first_name, last_name, photo_url, faucetx_handle, is_verified, wallet_balance")
          .ilike("username", searchQuery)
          .limit(1);

        if (data) results = data;
      }
    } else {
      // Fuzzy search - return multiple results
      const { data } = await supabase
        .from("profiles")
        .select("id, telegram_id, username, first_name, last_name, photo_url, faucetx_handle, is_verified, wallet_balance")
        .or(
          `faucetx_handle.ilike.%${searchQuery}%,username.ilike.%${searchQuery}%,first_name.ilike.%${searchQuery}%,last_name.ilike.%${searchQuery}%`
        )
        .neq("id", user.id)
        .limit(20);

      if (data) results = data;
    }

    // Map results to safe output
    const safeResults = results
      .filter((r: any) => r.id !== user.id)
      .map((r: any) => ({
        id: r.id,
        telegram_id: r.telegram_id,
        username: r.username,
        display_name: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.username || "User",
        photo_url: r.photo_url,
        faucetx_handle: r.faucetx_handle,
        is_verified: r.is_verified || false,
      }));

    return new Response(
      JSON.stringify({ results: safeResults }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("search-user error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
