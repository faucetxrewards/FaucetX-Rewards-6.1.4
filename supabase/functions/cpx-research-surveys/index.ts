import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { createHash } from "node:crypto";

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "GET") return json({ error: "Method Not Allowed" }, 405);
  try {
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    const { data: { user } } = await supabase.auth.getUser(token ?? "");
    if (!user) return json({ error: "Unauthorized" }, 401);
    const { data: settings } = await supabase.from("platform_settings").select("cpx_enabled,cpx_reward_share,cpx_cache_seconds,exchange_rate_fcx_usd").eq("id", 1).single();
    if (!settings?.cpx_enabled) return json({ surveys: [] });
    const now = Date.now();
    const { data: cached } = await supabase.from("cpx_survey_cache").select("surveys,expires_at").eq("user_id", user.id).maybeSingle();
    if (cached && new Date(cached.expires_at).getTime() > now) return json({ surveys: safeSurveys(cached.surveys) });
    const appId = Deno.env.get("CPX_APP_ID");
    const secret = Deno.env.get("CPX_SECURE_HASH") ?? Deno.env.get("CPX_SECURITY_HASH");
    if (!appId || !secret) return json({ error: "CPX Research is temporarily unavailable." }, 503);
    const extUserId = user.id;
    const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
    const agent = req.headers.get("user-agent") ?? "";
    const secureHash = createHash("md5").update(appId + extUserId + secret).digest("hex");
    const apiBase = (Deno.env.get("CPX_API_BASE_URL") ?? "https://live-api.cpx-research.com").replace(/\/$/, "");
    const apiUrl = new URL(`${apiBase}/api/get-surveys.php`);
    for (const [key, value] of Object.entries({ app_id: appId, ext_user_id: extUserId, output_method: "api", ip_user: ip, user_agent: agent, secure_hash: secureHash })) apiUrl.searchParams.set(key, value);
    const response = await fetch(apiUrl);
    if (!response.ok) return json({ error: "CPX Research is temporarily unavailable." }, 503);
    const payload = await response.json();
    const raw = Array.isArray(payload) ? payload : (Array.isArray(payload?.surveys) ? payload.surveys : []);
    const rate = Number(settings.exchange_rate_fcx_usd) || 0;
    const share = Number(settings.cpx_reward_share) || 0;
    const surveys = raw.map((item: Record<string, unknown>) => {
      const payout = Number(item.payout ?? item.amount_usd ?? item.reward ?? 0);
      const id = String(item.id ?? item.survey_id ?? "");
      const surveyUrl = String(item.mobile_url ?? item.survey_url ?? item.url ?? "");
      return { id, title: String(item.title ?? item.name ?? "Consumer survey"), type: item.type ? String(item.type) : null, minutes: Number.isFinite(Number(item.loi ?? item.minutes)) ? Number(item.loi ?? item.minutes) : null, reward: rate > 0 ? Math.floor((payout * share) / rate * 100) / 100 : 0, rating: Number.isFinite(Number(item.rating ?? item.score)) ? Number(item.rating ?? item.score) : null, conversionRate: Number.isFinite(Number(item.conversion_rate ?? item.conversionRate)) ? Number(item.conversion_rate ?? item.conversionRate) : null, payout_usd: payout, url: surveyUrl };
    }).filter((item: { id: string; url: string; reward: number }) => item.id && item.url && item.reward > 0);
    const seconds = Math.min(120, Math.max(0, Number(settings.cpx_cache_seconds) || 120));
    await supabase.from("cpx_survey_cache").upsert({ user_id: user.id, ext_user_id: extUserId, surveys, fetched_at: new Date().toISOString(), expires_at: new Date(now + seconds * 1000).toISOString(), updated_at: new Date().toISOString() });
    return json({ surveys: safeSurveys(surveys) });
  } catch (error) { console.error("cpx-research-surveys error", error); return json({ error: "Unable to load surveys right now." }, 500); }
});

function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } }); }
function safeSurveys(value: unknown) {
  return (Array.isArray(value) ? value : []).map(({ payout_usd, url: _url, ...safe }: Record<string, unknown>) => safe);
}