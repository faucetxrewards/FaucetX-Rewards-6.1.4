ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS telegram_official_channel_url text NOT NULL DEFAULT 'https://t.me/FaucetX_officials',
  ADD COLUMN IF NOT EXISTS telegram_payment_channel_url text NOT NULL DEFAULT 'https://t.me/faucetx_pay';

CREATE OR REPLACE VIEW public.public_settings_view AS
SELECT exchange_rate_fcx_usd, mining_duration_hours, base_mining_reward, ad_boost_multiplier,
  daily_bonus_base, daily_bonus_max, referral_reward_referrer, referral_reward_referred,
  min_withdrawal_fcx, min_swap_fcx, max_daily_swap_fcx, swap_fee_percent,
  withdrawal_fee_percent, max_mining_level, adsgram_enabled, monetag_enabled,
  adsgram_block_id, monetag_zone_id, monetag_sdk_url, max_ads_per_session,
  nowpayments_enabled, min_deposit_usd, platform_fee_percent, maintenance_mode,
  advertising_enabled, signup_bonus, referral_enabled, referral_reward_type,
  referral_reward_amount, referral_qualification_requirement, referral_max_reward,
  referral_multi_level_enabled, referral_level_2_reward, rewarded_popup_enabled,
  rewarded_popup_global_cooldown_seconds, rewarded_popup_individual_cooldown_seconds,
  rewarded_popup_default_reward, rewarded_popup_max_ads, weekly_leaderboard_enabled,
  weekly_leaderboard_reward_pool, weekly_leaderboard_first_reward,
  weekly_leaderboard_second_reward, weekly_leaderboard_third_reward,
  weekly_leaderboard_4_10_reward, weekly_leaderboard_participation_reward,
  cpx_enabled, cpx_reward_share, cpx_min_reward, cpx_max_reward,
  cpx_daily_reward_limit, cpx_cache_seconds,
  telegram_official_channel_url, telegram_payment_channel_url
FROM public.platform_settings
WHERE id = 1;

ALTER VIEW public.public_settings_view OWNER TO postgres;
GRANT SELECT ON public.public_settings_view TO anon, authenticated;

NOTIFY pgrst, 'reload schema';