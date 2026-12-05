ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS earning_ads_maintenance_mode boolean NOT NULL DEFAULT false;
