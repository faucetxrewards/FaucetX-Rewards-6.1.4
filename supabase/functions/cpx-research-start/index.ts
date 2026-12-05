import { createClient } from "npm:@supabase/supabase-js@2.57.4";
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Method Not Allowed" }, 405);
  try {
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    const { data: { user } } = await supabase.auth.getUser(token ?? "");
    if (!user) return json({ error: "Unauthorized" }, 401);
    const body = await req.json();
    const surveyId = typeof body?.survey_id === "string" ? body.survey_id : "";
    if (!surveyId || surveyId.length > 128) return json({ error: "Invalid survey" }, 400);
    const { data: cache } = await supabase.from("cpx_survey_cache").select("surveys,expires_at").eq("user_id", user.id).maybeSingle();
    if (!cache || new Date(cache.expires_at).getTime() <= Date.now()) return json({ error: "This survey is no longer available." }, 410);
    const survey = (Array.isArray(cache.surveys) ? cache.surveys : []).find((item: Record<string, unknown>) => item.id === surveyId);
    if (!survey || typeof survey.url !== "string" || !/^https:\/\/([a-z0-9-]+\.)*cpx-research\.com\//i.test(survey.url)) return json({ error: "This survey is no longer available." }, 410);
    return json({ url: survey.url });
  } catch { return json({ error: "Unable to start survey." }, 500); }
});
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } }); }