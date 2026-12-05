-- Bonus codes
-- A bonus redemption is intentionally a single database transaction:
-- lock the code, validate the user, update the wallet, record the claim,
-- increment the aggregate counter, and write the shared bonus ledger entry.

create table if not exists public.bonus_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  code_normalized text generated always as (
    upper(regexp_replace(trim(code), '\s+', '', 'g'))
  ) stored,
  reward_amount numeric(20, 4) not null check (reward_amount > 0),
  max_claims integer not null check (max_claims > 0),
  total_claims integer not null default 0 check (total_claims >= 0),
  max_claims_per_user integer not null default 1 check (max_claims_per_user > 0),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'inactive', 'expired')),
  description text,
  minimum_account_age_days integer not null default 0 check (minimum_account_age_days >= 0),
  minimum_user_level integer not null default 1 check (minimum_user_level >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bonus_codes_dates_check check (starts_at < expires_at),
  constraint bonus_codes_claim_count_check check (total_claims <= max_claims),
  constraint bonus_codes_code_unique unique (code_normalized)
);

create table if not exists public.bonus_code_claims (
  id uuid primary key default gen_random_uuid(),
  bonus_code_id uuid not null references public.bonus_codes(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete cascade,
  code text not null,
  reward_amount numeric(20, 4) not null check (reward_amount > 0),
  claim_number integer not null default 1 check (claim_number > 0),
  claimed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint bonus_code_claims_user_sequence_unique
    unique (bonus_code_id, user_id, claim_number)
);

create index if not exists bonus_codes_status_expires_idx
  on public.bonus_codes(status, expires_at);
create index if not exists bonus_code_claims_code_idx
  on public.bonus_code_claims(bonus_code_id, claimed_at desc);
create index if not exists bonus_code_claims_user_idx
  on public.bonus_code_claims(user_id, claimed_at desc);

alter table public.bonus_codes enable row level security;
alter table public.bonus_code_claims enable row level security;

drop policy if exists "Admins can read bonus codes" on public.bonus_codes;
create policy "Admins can read bonus codes"
  on public.bonus_codes for select to authenticated
  using (exists (
    select 1 from public.admin_users
    where admin_users.user_id = auth.uid()
  ));

drop policy if exists "Admins can create bonus codes" on public.bonus_codes;
create policy "Admins can create bonus codes"
  on public.bonus_codes for insert to authenticated
  with check (exists (
    select 1 from public.admin_users
    where admin_users.user_id = auth.uid()
  ));

drop policy if exists "Admins can update bonus codes" on public.bonus_codes;
create policy "Admins can update bonus codes"
  on public.bonus_codes for update to authenticated
  using (exists (
    select 1 from public.admin_users
    where admin_users.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.admin_users
    where admin_users.user_id = auth.uid()
  ));

drop policy if exists "Admins can delete bonus codes" on public.bonus_codes;
create policy "Admins can delete bonus codes"
  on public.bonus_codes for delete to authenticated
  using (exists (
    select 1 from public.admin_users
    where admin_users.user_id = auth.uid()
  ));

drop policy if exists "Users can read their bonus claims" on public.bonus_code_claims;
create policy "Users can read their bonus claims"
  on public.bonus_code_claims for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.admin_users
      where admin_users.user_id = auth.uid()
    )
  );

revoke all on public.bonus_codes from anon;
revoke all on public.bonus_code_claims from anon;
grant select, insert, update, delete on public.bonus_codes to authenticated;
grant select on public.bonus_code_claims to authenticated;

create or replace function public.redeem_bonus_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_code public.bonus_codes%rowtype;
  v_profile public.profiles%rowtype;
  v_user_claims integer;
  v_claim_number integer;
  v_new_balance numeric(20, 4);
  v_normalized_code text := upper(regexp_replace(trim(coalesce(p_code, '')), '\s+', '', 'g'));
begin
  if v_user_id is null or v_normalized_code = '' then
    return jsonb_build_object(
      'success', false,
      'error_code', 'invalid_code',
      'error', 'Enter a valid bonus code'
    );
  end if;

  select *
  into v_code
  from public.bonus_codes
  where code_normalized = v_normalized_code
  for update;

  if not found then
    return jsonb_build_object(
      'success', false,
      'error_code', 'invalid_code',
      'error', 'This bonus code is not valid'
    );
  end if;

  if v_code.status = 'expired' or v_code.expires_at <= now() then
    return jsonb_build_object(
      'success', false,
      'error_code', 'expired',
      'error', 'This bonus code has expired'
    );
  end if;

  if v_code.status <> 'active' then
    return jsonb_build_object(
      'success', false,
      'error_code', 'inactive',
      'error', 'This bonus code is inactive'
    );
  end if;

  if v_code.starts_at > now() then
    return jsonb_build_object(
      'success', false,
      'error_code', 'not_started',
      'error', 'This bonus code is not available yet'
    );
  end if;

  if v_code.total_claims >= v_code.max_claims then
    return jsonb_build_object(
      'success', false,
      'error_code', 'limit_reached',
      'error', 'This bonus code has reached its claim limit'
    );
  end if;

  select *
  into v_profile
  from public.profiles
  where id = v_user_id
  for update;

  if not found then
    return jsonb_build_object(
      'success', false,
      'error_code', 'profile_not_found',
      'error', 'Your FaucetX profile could not be found'
    );
  end if;

  select count(*)::integer
  into v_user_claims
  from public.bonus_code_claims
  where bonus_code_id = v_code.id
    and user_id = v_user_id;

  if v_user_claims >= v_code.max_claims_per_user then
    return jsonb_build_object(
      'success', false,
      'error_code', case when v_code.max_claims_per_user = 1 then 'already_used' else 'user_limit_reached' end,
      'error', case when v_code.max_claims_per_user = 1
        then 'You have already used this bonus code'
        else 'You have reached your claim limit for this bonus code'
      end
    );
  end if;

  if v_code.minimum_account_age_days > 0
     and v_profile.created_at + make_interval(days => v_code.minimum_account_age_days) > now() then
    return jsonb_build_object(
      'success', false,
      'error_code', 'account_too_new',
      'error', format('Your account must be at least %s days old', v_code.minimum_account_age_days)
    );
  end if;

  if coalesce(v_profile.mining_level, 1) < v_code.minimum_user_level then
    return jsonb_build_object(
      'success', false,
      'error_code', 'level_required',
      'error', format('You need to reach level %s to use this code', v_code.minimum_user_level)
    );
  end if;

  v_claim_number := v_user_claims + 1;

  update public.profiles
  set wallet_balance = wallet_balance + v_code.reward_amount,
      total_earned = total_earned + v_code.reward_amount,
      updated_at = now()
  where id = v_user_id
  returning wallet_balance into v_new_balance;

  insert into public.bonus_code_claims (
    bonus_code_id, user_id, code, reward_amount, claim_number
  )
  values (
    v_code.id, v_user_id, v_code.code_normalized, v_code.reward_amount, v_claim_number
  );

  update public.bonus_codes
  set total_claims = total_claims + 1,
      updated_at = now()
  where id = v_code.id;

  insert into public.transactions (
    user_id, type, amount, balance_after, description, reference_id, metadata
  )
  values (
    v_user_id,
    'bonus',
    v_code.reward_amount,
    v_new_balance,
    'Bonus code: ' || v_code.code_normalized,
    v_code.id,
    jsonb_build_object(
      'bonus_code_id', v_code.id,
      'code', v_code.code_normalized,
      'claim_number', v_claim_number
    )
  );

  return jsonb_build_object(
    'success', true,
    'code', v_code.code_normalized,
    'reward', v_code.reward_amount,
    'new_balance', v_new_balance,
    'claim_number', v_claim_number
  );
end;
$function$;

revoke all on function public.redeem_bonus_code(text) from public;
revoke all on function public.redeem_bonus_code(text) from anon;
grant execute on function public.redeem_bonus_code(text) to authenticated;