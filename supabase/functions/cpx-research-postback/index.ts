import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { createHash, timingSafeEqual } from "node:crypto";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });

Deno.serve(async (req) => {
  if (req.method !== "GET") return new Response("Method Not Allowed", { status: 405 });
  try {
    const p = new URL(req.url).searchParams;
    const transactionId = p.get("transaction_id") ?? "";
    const extUserId = p.get("user_id") ?? "";
    const amountLocal = p.get("amount_local") ?? "";
    const amountUsd = p.get("amount_usd") ?? "";
    const payout = Number(amountUsd);
    const surveyId = p.get("survey_id") ?? "";
    const receivedHash = p.get("hash_key") ?? "";
    const callbackStatus = p.get("status") ?? "";

    if (
      !transactionId ||
      transactionId.length > 256 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(extUserId) ||
      !amountLocal ||
      !Number.isFinite(Number(amountLocal)) ||
      surveyId.length > 128 ||
      !/^[a-f0-9]{32}$/i.test(receivedHash) ||
      !["1", "2"].includes(callbackStatus)
    ) {
      return new Response("0", { status: 400 });
    }

    const secret = Deno.env.get("CPX_POSTBACK_SECRET");
    if (!secret) return new Response("0", { status: 503 });
    const expectedHash = createHash("md5").update(`${transactionId}-${secret}`).digest("hex");
    const expectedHashBytes = new TextEncoder().encode(expectedHash);
    const receivedHashBytes = new TextEncoder().encode(receivedHash.toLowerCase());
    if (!timingSafeEqual(expectedHashBytes, receivedHashBytes)) return new Response("0", { status: 403 });

    const status = callbackStatus === "2" ? "reversal" : "complete";
    if (status === "complete" && (!Number.isFinite(payout) || payout <= 0)) {
      return new Response("0", { status: 400 });
    }

    const { data: settings } = await supabase.from("platform_settings").select("exchange_rate_fcx_usd,cpx_reward_share,cpx_min_reward,cpx_max_reward").eq("id", 1).single();
    if (!settings) return new Response("0", { status: 503 });
    const share = Number(settings.cpx_reward_share);
    const rate = Number(settings.exchange_rate_fcx_usd);
    const estimated = rate > 0 ? Math.floor((payout * share) / rate * 10000) / 10000 : 0;
    if (status === "complete" && (rate <= 0 || estimated < Number(settings.cpx_min_reward ?? 0) || (Number(settings.cpx_max_reward) > 0 && estimated > Number(settings.cpx_max_reward)))) return new Response("0", { status: 400 });
    const { data, error } = await supabase.rpc("settle_cpx_reward", {
      p_transaction_id: transactionId, p_ext_user_id: extUserId, p_survey_id: surveyId,
      p_publisher_payout_usd: status === "complete" ? payout : 0, p_reward_share: share, p_fcx_value: rate,
      p_status: status,
      p_provider_metadata: {
        callback_status: callbackStatus,
        amount_local: amountLocal,
        amount_usd: amountUsd,
      },
    });
    if (error || !data?.success) { console.error("CPX settlement failed", error?.message ?? data?.error); return new Response("0", { status: 500 }); }
    return new Response("1");
  } catch (error) { console.error("cpx-research-postback error", error); return new Response("0", { status: 500 }); }
});