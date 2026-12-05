ALTER TABLE public.platform_settings
  ALTER COLUMN daily_adsgram_task_daily_limit SET DEFAULT 5;

UPDATE public.platform_settings
SET daily_adsgram_task_daily_limit = 5
WHERE daily_adsgram_task_daily_limit = 2;
