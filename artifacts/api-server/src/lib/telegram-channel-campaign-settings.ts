const PRICE_FIELDS = [
  'telegram_channel_global_cpc_usd',
  'telegram_channel_user_reward_usd',
  'telegram_channel_base_commission_usd',
  'telegram_channel_geography_surcharge_usd',
] as const;

const INTEGER_FIELDS = [
  'telegram_channel_default_retention_hours',
  'telegram_channel_min_participants',
  'telegram_channel_max_participants',
  'telegram_channel_min_retention_hours',
  'telegram_channel_max_retention_hours',
] as const;

export function validateTelegramChannelCampaignSettings(
  settings: Record<string, unknown>,
): string | null {
  for (const key of PRICE_FIELDS) {
    const value = Number(settings[key]);
    if (
      settings[key] === null ||
      settings[key] === '' ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1_000_000 ||
      Math.abs(value * 100_000 - Math.round(value * 100_000)) > 1e-7
    ) {
      return `${key} must be a non-negative USD amount with at most five decimal places.`;
    }
  }
  if (
    Number(settings.telegram_channel_global_cpc_usd) <= 0 ||
    Number(settings.telegram_channel_user_reward_usd) <= 0 ||
    Math.round(Number(settings.telegram_channel_user_reward_usd) * 100_000)
      + Math.round(Number(settings.telegram_channel_base_commission_usd) * 100_000)
      !== Math.round(Number(settings.telegram_channel_global_cpc_usd) * 100_000)
  ) {
    return 'Worldwide CPC must equal the user reward plus base FaucetX commission.';
  }

  for (const key of ['telegram_channel_min_budget_usd', 'telegram_channel_max_budget_usd'] as const) {
    const value = Number(settings[key]);
    if (settings[key] === null || settings[key] === '' || !Number.isFinite(value) || value <= 0 || value > 1_000_000_000) {
      return `${key} must be a positive USD amount.`;
    }
  }
  if (Number(settings.telegram_channel_max_budget_usd) < Number(settings.telegram_channel_min_budget_usd)) {
    return 'Maximum campaign budget must be at least the minimum campaign budget.';
  }

  for (const key of INTEGER_FIELDS) {
    const value = Number(settings[key]);
    const max = key.includes('retention') ? 8760 : 10_000_000;
    if (settings[key] === null || settings[key] === '' || !Number.isInteger(value) || value < 1 || value > max) {
      return `${key} must be a positive whole number.`;
    }
  }
  if (Number(settings.telegram_channel_max_participants) < Number(settings.telegram_channel_min_participants)) {
    return 'Maximum participants must be at least the minimum participant count.';
  }
  if (
    Number(settings.telegram_channel_max_retention_hours) < Number(settings.telegram_channel_min_retention_hours) ||
    Number(settings.telegram_channel_default_retention_hours) < Number(settings.telegram_channel_min_retention_hours) ||
    Number(settings.telegram_channel_default_retention_hours) > Number(settings.telegram_channel_max_retention_hours)
  ) {
    return 'Default retention must be inside the configured minimum and maximum.';
  }
  return null;
}
