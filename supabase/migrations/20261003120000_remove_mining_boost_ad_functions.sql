DROP FUNCTION IF EXISTS public.record_mining_boost_monetag_callback(uuid, text, text);
DROP FUNCTION IF EXISTS public.settle_mining_boost_postback(uuid, text, text);
DROP FUNCTION IF EXISTS public.record_mining_boost_adsgram_result(uuid, text, text);
DROP FUNCTION IF EXISTS public.begin_mining_boost_monetag(uuid);
DROP FUNCTION IF EXISTS public.start_mining_boost_session(uuid);
DROP FUNCTION IF EXISTS public.settle_mining_boost_if_ready(uuid);

NOTIFY pgrst, 'reload schema';
