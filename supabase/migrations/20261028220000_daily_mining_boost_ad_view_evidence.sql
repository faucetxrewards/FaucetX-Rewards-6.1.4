DO $migration$
DECLARE
  v_status_definition text;
  v_claim_definition text;
  v_fixed_status_definition text;
  v_fixed_claim_definition text;
  v_status_boost_branch text := $old$
  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_mining_boost_enabled
     OR v_settings.daily_mining_boost_reward <= 0 THEN
    v_boost_status := 'unavailable';
    v_boost_reason := 'Mining Boost mission is not enabled.';
  ELSE
    SELECT b.id INTO v_boost_id
    FROM public.mining_boost_sessions b
    WHERE b.user_id = p_user_id
      AND b.completion_status = 'completed'
      AND b.completed_at IS NOT NULL
      AND (b.completed_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
      AND EXISTS (
        SELECT 1 FROM public.transactions t
        WHERE t.user_id = p_user_id AND t.type = 'mining' AND t.reference_id = b.id::text
      )
    ORDER BY b.completed_at DESC
    LIMIT 1;

    IF v_boost_id IS NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.mining_boost_sessions b
        WHERE b.user_id = p_user_id
          AND b.completion_status = 'pending'
      ) THEN
        v_boost_status := 'in_progress';
        v_boost_reason := 'Finish the active Mining Boost session to unlock this mission.';
      ELSE
        v_boost_status := 'not_started';
        v_boost_reason := 'Complete a successful Mining Boost today.';
      END IF;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM public.daily_mission_claims
        WHERE user_id = p_user_id AND task_key = 'mining_boost' AND period_key = v_today
      ) INTO v_boost_claimed;
      IF v_boost_claimed OR EXISTS (
        SELECT 1 FROM public.daily_mission_claims
        WHERE task_key = 'mining_boost' AND source_reference_id = v_boost_id
      ) THEN
        v_boost_status := 'claimed';
        v_boost_reason := 'Today’s Mining Boost mission has already been claimed.';
      ELSE
        v_boost_status := 'claimable';
        v_boost_reason := 'A successful, settled Mining Boost is ready to claim.';
      END IF;
    END IF;
  END IF;$old$;
  v_status_boost_branch_new text := $new$
  IF NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_mining_boost_enabled
     OR NOT COALESCE(v_settings.mining_boost_enabled, false)
     OR v_settings.daily_mining_boost_reward <= 0 THEN
    v_boost_status := 'unavailable';
    v_boost_reason := 'Daily Mining Boost mission or the Mining Boost feature is disabled.';
  ELSE
    SELECT a.id INTO v_boost_id
    FROM public.ad_views a
    JOIN public.mining_sessions s
      ON s.id = a.mining_session_id
     AND s.user_id = a.user_id
    WHERE a.user_id = p_user_id
      AND a.rewarded
      AND a.completion_count = 2
      AND a.provider_order = 'adsgram_then_monetag'
      AND a.completion_provider = 'monetag'
      AND a.adsgram_verified
      AND a.monetag_verified
      AND cardinality(a.completion_event_ids) = 2
      AND a.reward_amount > 0
      AND a.verified_at IS NOT NULL
      AND (a.verified_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
      AND s.ads_watched >= v_settings.max_ads_per_session
      AND (
        SELECT count(*)
        FROM public.ad_views completed_boost
        WHERE completed_boost.user_id = p_user_id
          AND completed_boost.mining_session_id = s.id
          AND completed_boost.rewarded
          AND completed_boost.completion_count = 2
          AND completed_boost.provider_order = 'adsgram_then_monetag'
          AND completed_boost.completion_provider = 'monetag'
          AND completed_boost.adsgram_verified
          AND completed_boost.monetag_verified
          AND cardinality(completed_boost.completion_event_ids) = 2
          AND completed_boost.reward_amount > 0
          AND completed_boost.verified_at IS NOT NULL
          AND (completed_boost.verified_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
      ) >= v_settings.max_ads_per_session
    ORDER BY a.verified_at DESC
    LIMIT 1;

    IF v_boost_id IS NULL THEN
      IF NOT COALESCE(v_settings.adsgram_enabled, false)
         OR NULLIF(btrim(COALESCE(v_settings.adsgram_block_id, '')), '') IS NULL
         OR NOT COALESCE(v_settings.monetag_enabled, false)
         OR NULLIF(btrim(COALESCE(v_settings.monetag_zone_id, '')), '') IS NULL
         OR NULLIF(btrim(COALESCE(v_settings.monetag_sdk_url, '')), '') IS NULL
         OR COALESCE(v_settings.ad_boost_multiplier, 0) < 1
         OR COALESCE(v_settings.ad_boost_multiplier, 0) > 100
         OR COALESCE(v_settings.max_ads_per_session, 0) <= 0 THEN
        v_boost_status := 'unavailable';
        v_boost_reason := 'The existing Adsgram → Monetag Mining Boost is not configured.';
      ELSIF EXISTS (
        SELECT 1
        FROM public.ad_views a
        JOIN public.mining_sessions s
          ON s.id = a.mining_session_id
         AND s.user_id = a.user_id
        WHERE a.user_id = p_user_id
          AND NOT a.rewarded
          AND a.completion_count = 1
          AND a.provider_order = 'adsgram_then_monetag'
          AND a.adsgram_verified
          AND NOT a.monetag_verified
          AND s.status = 'active'
          AND s.claimed_at IS NULL
      ) THEN
        v_boost_status := 'in_progress';
        v_boost_reason := 'Complete the configured number of Adsgram and Monetag boost pairs to unlock this mission.';
      ELSIF EXISTS (
        SELECT 1
        FROM public.mining_sessions s
        WHERE s.user_id = p_user_id
          AND s.status = 'active'
          AND s.claimed_at IS NULL
          AND s.ads_watched < v_settings.max_ads_per_session
          AND (
            SELECT count(*)
            FROM public.ad_views completed_boost
            WHERE completed_boost.user_id = p_user_id
              AND completed_boost.mining_session_id = s.id
              AND completed_boost.rewarded
              AND completed_boost.completion_count = 2
              AND completed_boost.provider_order = 'adsgram_then_monetag'
              AND completed_boost.completion_provider = 'monetag'
              AND completed_boost.adsgram_verified
              AND completed_boost.monetag_verified
              AND cardinality(completed_boost.completion_event_ids) = 2
              AND completed_boost.reward_amount > 0
              AND completed_boost.verified_at IS NOT NULL
              AND (completed_boost.verified_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
          ) > 0
      ) THEN
        v_boost_status := 'in_progress';
        v_boost_reason := 'Complete the configured number of Adsgram and Monetag boost pairs to unlock this mission.';
      ELSE
        v_boost_status := 'not_started';
        v_boost_reason := 'Complete the configured number of Mining Boost ad pairs today.';
      END IF;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM public.daily_mission_claims
        WHERE user_id = p_user_id AND task_key = 'mining_boost' AND period_key = v_today
      ) INTO v_boost_claimed;
      IF v_boost_claimed OR EXISTS (
        SELECT 1 FROM public.daily_mission_claims
        WHERE task_key = 'mining_boost' AND source_reference_id = v_boost_id
      ) THEN
        v_boost_status := 'claimed';
        v_boost_reason := 'Today’s Mining Boost mission has already been claimed.';
      ELSE
        v_boost_status := 'claimable';
        v_boost_reason := 'The configured number of provider-verified Mining Boost ad pairs is complete and ready to claim.';
      END IF;
    END IF;
  END IF;$new$;
  v_claim_boost_branch text := $old$
  IF v_settings.daily_mining_boost_enabled AND v_settings.daily_mining_boost_reward > 0 THEN
    SELECT b.id INTO v_boost_id
    FROM public.mining_boost_sessions b
    WHERE b.user_id = p_user_id AND b.completion_status = 'completed'
      AND b.completed_at IS NOT NULL
      AND (b.completed_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
      AND EXISTS (
        SELECT 1 FROM public.transactions t
        WHERE t.user_id = p_user_id AND t.type = 'mining' AND t.reference_id = b.id::text
      )
    ORDER BY b.completed_at DESC
    LIMIT 1;
    IF v_boost_id IS NULL THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'No successfully settled Mining Boost was completed today.'));
    ELSIF EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE user_id = p_user_id AND task_key = 'mining_boost' AND period_key = v_today
    ) OR EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE task_key = 'mining_boost' AND source_reference_id = v_boost_id
    ) THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'Today’s Mining Boost mission has already been claimed.'));
    ELSE
      v_reward := v_settings.daily_mining_boost_reward;
      INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount, source_reference_id)
      VALUES (p_user_id, 'mining_boost', v_today, v_reward, v_boost_id)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_claim_id;
      IF v_claim_id IS NOT NULL THEN
        v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
        v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;
        UPDATE public.profiles SET wallet_balance = v_wallet_after, earned_balance = v_earned_after,
          total_earned = COALESCE(total_earned, 0) + v_reward, updated_at = now()
        WHERE id = p_user_id;
        INSERT INTO public.transactions (user_id, type, amount, balance_after, balance_type, description, reference_id, metadata, ledger_status)
        VALUES (p_user_id, 'task', v_reward, v_wallet_after, 'earned', 'Daily mission: Mining Boost',
          v_claim_id, jsonb_build_object('daily_mission', 'mining_boost', 'period', v_today, 'boost_session_id', v_boost_id), 'confirmed');
        v_profile.wallet_balance := v_wallet_after;
        v_profile.earned_balance := v_earned_after;
        v_claims := v_claims || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reward', v_reward));
        v_total := v_total + v_reward;
      ELSE
        v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'This Mining Boost session has already been rewarded by the daily mission.'));
      END IF;
    END IF;
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'Mission is disabled.'));
  END IF;$old$;
  v_claim_boost_branch_new text := $new$
  IF v_settings.daily_mining_boost_enabled
     AND COALESCE(v_settings.mining_boost_enabled, false)
     AND v_settings.daily_mining_boost_reward > 0 THEN
    SELECT a.id INTO v_boost_id
    FROM public.ad_views a
    JOIN public.mining_sessions s
      ON s.id = a.mining_session_id
     AND s.user_id = a.user_id
    WHERE a.user_id = p_user_id
      AND a.rewarded
      AND a.completion_count = 2
      AND a.provider_order = 'adsgram_then_monetag'
      AND a.completion_provider = 'monetag'
      AND a.adsgram_verified
      AND a.monetag_verified
      AND cardinality(a.completion_event_ids) = 2
      AND a.reward_amount > 0
      AND a.verified_at IS NOT NULL
      AND (a.verified_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
      AND s.ads_watched >= v_settings.max_ads_per_session
      AND (
        SELECT count(*)
        FROM public.ad_views completed_boost
        WHERE completed_boost.user_id = p_user_id
          AND completed_boost.mining_session_id = s.id
          AND completed_boost.rewarded
          AND completed_boost.completion_count = 2
          AND completed_boost.provider_order = 'adsgram_then_monetag'
          AND completed_boost.completion_provider = 'monetag'
          AND completed_boost.adsgram_verified
          AND completed_boost.monetag_verified
          AND cardinality(completed_boost.completion_event_ids) = 2
          AND completed_boost.reward_amount > 0
          AND completed_boost.verified_at IS NOT NULL
          AND (completed_boost.verified_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
      ) >= v_settings.max_ads_per_session
    ORDER BY a.verified_at DESC
    LIMIT 1;
    IF v_boost_id IS NULL THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'The configured number of provider-verified Mining Boost ad pairs was not completed today.'));
    ELSIF EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE user_id = p_user_id AND task_key = 'mining_boost' AND period_key = v_today
    ) OR EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE task_key = 'mining_boost' AND source_reference_id = v_boost_id
    ) THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'Today’s Mining Boost mission has already been claimed.'));
    ELSE
      v_reward := v_settings.daily_mining_boost_reward;
      INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount, source_reference_id)
      VALUES (p_user_id, 'mining_boost', v_today, v_reward, v_boost_id)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_claim_id;
      IF v_claim_id IS NOT NULL THEN
        v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
        v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;
        UPDATE public.profiles SET wallet_balance = v_wallet_after, earned_balance = v_earned_after,
          total_earned = COALESCE(total_earned, 0) + v_reward, updated_at = now()
        WHERE id = p_user_id;
        INSERT INTO public.transactions (user_id, type, amount, balance_after, balance_type, description, reference_id, metadata, ledger_status)
        VALUES (p_user_id, 'task', v_reward, v_wallet_after, 'earned', 'Daily mission: Mining Boost',
          v_claim_id, jsonb_build_object('daily_mission', 'mining_boost', 'period', v_today, 'ad_view_id', v_boost_id), 'confirmed');
        v_profile.wallet_balance := v_wallet_after;
        v_profile.earned_balance := v_earned_after;
        v_claims := v_claims || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reward', v_reward));
        v_total := v_total + v_reward;
      ELSE
        v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'This Mining Boost session has already been rewarded by the daily mission.'));
      END IF;
    END IF;
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'Daily mission or Mining Boost feature is disabled.'));
  END IF;$new$;
BEGIN
  SELECT pg_get_functiondef('public.daily_mission_status(uuid)'::regprocedure)
  INTO v_status_definition;
  IF (length(v_status_definition) - length(replace(v_status_definition, v_status_boost_branch, '')))
      / length(v_status_boost_branch) <> 1 THEN
    RAISE EXCEPTION 'Daily mission status Mining Boost branch changed; migration aborted';
  END IF;
  v_fixed_status_definition := replace(
    v_status_definition,
    v_status_boost_branch,
    v_status_boost_branch_new
  );

  SELECT pg_get_functiondef('public.claim_daily_missions(uuid, boolean)'::regprocedure)
  INTO v_claim_definition;
  IF (length(v_claim_definition) - length(replace(v_claim_definition, v_claim_boost_branch, '')))
      / length(v_claim_boost_branch) <> 1 THEN
    RAISE EXCEPTION 'Daily mission claim Mining Boost branch changed; migration aborted';
  END IF;
  v_fixed_claim_definition := replace(
    v_claim_definition,
    v_claim_boost_branch,
    v_claim_boost_branch_new
  );

  EXECUTE v_fixed_status_definition;
  EXECUTE v_fixed_claim_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.daily_mission_status(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_daily_missions(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.daily_mission_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_daily_missions(uuid, boolean)
  TO service_role;

NOTIFY pgrst, 'reload schema';
