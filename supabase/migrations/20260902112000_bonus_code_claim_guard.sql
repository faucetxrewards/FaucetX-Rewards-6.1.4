-- Keep the default one-claim-per-user invariant explicit while allowing
-- sequenced repeat claims only when max_claims_per_user is raised by an admin.
create unique index if not exists bonus_code_claims_one_per_user_guard
  on public.bonus_code_claims (bonus_code_id, user_id)
  where claim_number = 1;