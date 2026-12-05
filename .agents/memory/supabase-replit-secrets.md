---
name: Supabase Replit secrets
description: Durable setup rule for connecting this imported Supabase-backed app to Replit.
---

Use `SUPABASE_DATABASE_URL` for the Supabase PostgreSQL connection string rather than replacing Replit's reserved `DATABASE_URL`. Keep the Supabase service-role key in `SUPABASE_SERVICE_ROLE_KEY`.

**Why:** Replit manages `DATABASE_URL` as a runtime-reserved variable, and the imported project also uses an external Supabase database. A project-specific name avoids collisions and lets the API fail with a clear configuration message.

**How to apply:** When configuring or moving this app, request these values through the secure Secrets flow, URL-encode special characters in the database password, and make the DB client prefer `SUPABASE_DATABASE_URL`.

For schema inspection and DDL, prefer the connected Supabase tooling and record changes in `supabase/migrations/`. Do not assume a configured database URL is usable from agent shell commands; protected values may be masked there.

**Why:** The application runtime can use protected Supabase credentials while shell-based PostgreSQL clients may receive a redacted placeholder, preventing reliable direct migrations.

When the Supabase URI is masked in shell execution, keep the migration tracked in `supabase/migrations/` and use the supported Supabase/project migration flow rather than substituting the reserved local `DATABASE_URL`.

**Why:** The local Replit database can be reachable but have a different schema, so applying an external Supabase migration there can fail before the intended DDL is evaluated.

Do not run Drizzle schema pushes from the post-merge setup script; use post-merge only for dependency reconciliation, and apply Supabase SQL migrations before merging database-changing tasks.

**Why:** Post-merge runs in the same protected shell environment where the external Supabase URI may be unusable, and this project's Drizzle schema is intentionally empty while SQL migrations are the schema source of truth.

**How to apply:** Database-changing tasks should apply and verify their checked-in `supabase/migrations/` SQL through the connected Supabase tooling before merge. Keep post-merge setup idempotent and independent of database credentials.