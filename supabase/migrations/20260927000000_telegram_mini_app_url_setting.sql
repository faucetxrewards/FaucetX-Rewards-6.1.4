ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS telegram_mini_app_url text NOT NULL DEFAULT 'https://faucet-x-rewards-nine.vercel.app/';