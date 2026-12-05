ALTER TABLE public.platform_settings
  ALTER COLUMN mining_boost_enabled SET DEFAULT true;

UPDATE public.platform_settings
SET mining_boost_enabled = true
WHERE id = 1
  AND mining_boost_enabled = false;

NOTIFY pgrst, 'reload schema';
