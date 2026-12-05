import assert from "node:assert/strict";
import test from "node:test";
import { validateTelegramChannelCampaignSettings } from "../src/lib/telegram-channel-campaign-settings.ts";

const defaults = {
  telegram_channel_global_cpc_usd: 0.00799,
  telegram_channel_user_reward_usd: 0.0056,
  telegram_channel_base_commission_usd: 0.00239,
  telegram_channel_geography_surcharge_usd: 0.0015,
  telegram_channel_default_retention_hours: 48,
  telegram_channel_min_budget_usd: 0.799,
  telegram_channel_max_budget_usd: 10000,
  telegram_channel_min_participants: 100,
  telegram_channel_max_participants: 1_000_000,
  telegram_channel_min_retention_hours: 1,
  telegram_channel_max_retention_hours: 720,
};

test("accepts consistent default Telegram Channel pricing and limits", () => {
  assert.equal(validateTelegramChannelCampaignSettings(defaults), null);
});

test("rejects CPC values that do not equal reward plus commission", () => {
  assert.match(
    validateTelegramChannelCampaignSettings({
      ...defaults,
      telegram_channel_base_commission_usd: 0.0024,
    }) ?? "",
    /Worldwide CPC must equal/,
  );
});

test("rejects prices with unsupported precision and invalid retention limits", () => {
  assert.match(
    validateTelegramChannelCampaignSettings({
      ...defaults,
      telegram_channel_geography_surcharge_usd: 0.001501,
    }) ?? "",
    /at most five decimal places/,
  );
  assert.match(
    validateTelegramChannelCampaignSettings({
      ...defaults,
      telegram_channel_default_retention_hours: 721,
    }) ?? "",
    /Default retention must be inside/,
  );
});
