DROP VIEW IF EXISTS public.public_settings_view;

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS rewarded_popup_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rewarded_popup_global_cooldown_seconds integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS rewarded_popup_individual_cooldown_seconds integer NOT NULL DEFAULT 86400,
  ADD COLUMN IF NOT EXISTS rewarded_popup_default_reward numeric(20,4) NOT NULL DEFAULT 0.50,
  ADD COLUMN IF NOT EXISTS rewarded_popup_max_ads integer NOT NULL DEFAULT 5;

CREATE VIEW public.public_settings_view AS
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
  rewarded_popup_default_reward, rewarded_popup_max_ads
FROM public.platform_settings
WHERE id = 1;

ALTER VIEW public.public_settings_view OWNER TO postgres;
GRANT SELECT ON public.public_settings_view TO anon, authenticated;

NOTIFY pgrst, 'reload schema';