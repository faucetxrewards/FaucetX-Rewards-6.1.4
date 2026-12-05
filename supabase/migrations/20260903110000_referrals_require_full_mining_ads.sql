-- A referred user becomes active only after completing every mining ad boost
-- allowed by the current platform setting in a single mining session.

drop trigger if exists transactions_settle_referral on public.transactions;

create or replace function public.settle_referral_after_full_mining_ads()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_max_ads integer;
  v_referral public.referrals%rowtype;
  v_new_balance numeric(20, 4);
begin
  select max_ads_per_session
  into v_max_ads
  from public.platform_settings
  where id = 1;

  if v_max_ads is null
     or v_max_ads <= 0
     or new.ads_watched < v_max_ads
     or old.ads_watched >= v_max_ads then
    return new;
  end if;

  select *
  into v_referral
  from public.referrals
  where referred_id = new.user_id
    and status = 'pending'
  for update;

  if not found then
    return new;
  end if;

  update public.profiles
  set wallet_balance = wallet_balance + v_referral.referrer_reward,
      total_earned = total_earned + v_referral.referrer_reward,
      referral_count = referral_count + 1
  where id = v_referral.referrer_id
  returning wallet_balance into v_new_balance;

  update public.referrals
  set status = 'completed',
      rewarded_at = now()
  where id = v_referral.id;

  insert into public.transactions (
    user_id,
    type,
    amount,
    balance_after,
    description,
    reference_id,
    metadata
  ) values (
    v_referral.referrer_id,
    'referral',
    v_referral.referrer_reward,
    v_new_balance,
    'Referral reward: full mining ad boost completed',
    v_referral.id,
    jsonb_build_object(
      'referred_id', new.user_id,
      'mining_session_id', new.id,
      'required_ads', v_max_ads,
      'ads_watched', new.ads_watched
    )
  );

  return new;
end;
$function$;

drop trigger if exists mining_sessions_settle_referral on public.mining_sessions;
create trigger mining_sessions_settle_referral
  after update of ads_watched on public.mining_sessions
  for each row
  when (new.ads_watched > old.ads_watched)
  execute function public.settle_referral_after_full_mining_ads();
