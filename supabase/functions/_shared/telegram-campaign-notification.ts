import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.4";

type JsonObject = Record<string, unknown>;

export async function notifyTelegramCampaignBudgetPause(
  supabase: SupabaseClient,
  botToken: string | undefined,
  taskId: string,
  settlement: JsonObject,
): Promise<void> {
  if (
    settlement.paused_now !== true ||
    (settlement.pause_reason !== "budget_exhausted" &&
      settlement.error_code !== "budget_exhausted")
  ) return;
  if (!botToken) {
    console.error("Telegram campaign pause notification skipped: bot token unavailable", { taskId });
    return;
  }
  const { data: campaign, error: campaignError } = await supabase
    .from("telegram_channel_campaigns")
    .select("advertiser_id")
    .eq("task_id", taskId)
    .maybeSingle();
  if (campaignError || !campaign) {
    console.error("Unable to resolve advertiser for campaign pause notification", { taskId, campaignError });
    return;
  }
  const { data: advertiser, error: advertiserError } = await supabase
    .from("advertisers")
    .select("user_id")
    .eq("id", campaign.advertiser_id)
    .maybeSingle();
  if (advertiserError || !advertiser) {
    console.error("Unable to resolve campaign advertiser profile", { taskId, advertiserError });
    return;
  }
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("telegram_id")
    .eq("id", advertiser.user_id)
    .maybeSingle();
  if (profileError || !profile?.telegram_id) {
    console.error("Unable to resolve Telegram destination for campaign pause notification", { taskId, profileError });
    return;
  }
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: profile.telegram_id,
        text: "<b>⏸️ Campaign paused — budget needed</b>\n\n<i>Your campaign does not have enough reserved funds for another verified completion. Add funds to the campaign, then resume it manually.</i>",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [[{
            text: "💰 Add Funds",
            callback_data: `tcm:${taskId}:fund`,
          }]],
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    console.error("Telegram campaign pause notification delivery failed", {
      taskId,
      error: error instanceof Error ? error.message : "Unknown delivery error",
    });
    return;
  }
  if (!response.ok) {
    console.error("Telegram campaign pause notification delivery failed", {
      taskId,
      status: response.status,
    });
    return;
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    console.error("Telegram campaign pause notification returned invalid JSON", { taskId });
    return;
  }
  if (!result || typeof result !== "object" || (result as JsonObject).ok !== true) {
    console.error("Telegram campaign pause notification was rejected by Telegram", { taskId });
  }
}
