ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS advertising_enabled boolean NOT NULL DEFAULT true;

DROP VIEW IF EXISTS public_settings_view;

CREATE VIEW public_settings_view AS
  SELECT
    exchange_rate_fcx_usd,
    mining_duration_hours,
    base_mining_reward,
    ad_boost_multiplier,
    daily_bonus_base,
    daily_bonus_max,
    referral_reward_referrer,
    referral_reward_referred,
    min_withdrawal_fcx,
    withdrawal_fee_percent,
    max_mining_level,
    adsgram_enabled,
    monetag_enabled,
    adsgram_block_id,
    monetag_zone_id,
    monetag_sdk_url,
    max_ads_per_session,
    nowpayments_enabled,
    min_deposit_usd,
    platform_fee_percent,
    maintenance_mode,
    advertising_enabled,
    signup_bonus
  FROM platform_settings
  WHERE id = 1;

ALTER VIEW public_settings_view OWNER TO postgres;
GRANT SELECT ON public_settings_view TO anon, authenticated;

NOTIFY pgrst, 'reload schema';