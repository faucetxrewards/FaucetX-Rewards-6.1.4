# Telegram campaign notification scheduler

The campaign notification worker is an authenticated API endpoint. Vercel Cron is
intentionally not configured because the current Vercel Hobby plan does not
support schedules more frequent than once per day. Configure an external
scheduler to invoke the endpoint every five minutes.

The scheduler is **not operational** until the production environment variables
and an external job have been configured and an authorized run has been verified.

## Required production environment variables

In the Vercel project's **Production** environment, verify these variable names
exist. Add only missing names; do not overwrite existing values:

- `CRON_SECRET` — a random secret shared only between Vercel and the scheduler.
- `SUPABASE_URL` — the Supabase project URL (the API also supports
  `VITE_SUPABASE_URL` as a fallback).
- `SUPABASE_SERVICE_ROLE_KEY` — server-only Supabase service role key.
- `TELEGRAM_BOT_TOKEN` — server-only Telegram bot token used for delivery.

Generate a new `CRON_SECRET` with a cryptographically secure generator, for
example `openssl rand -hex 32`. Enter the same value directly into Vercel's
Production environment-variable secret field and the external scheduler's
secret store. Do not commit it, put it in a URL/query string, or paste it into
logs, source code, or chat. Do not expose service-role keys or the Telegram
token to browser/client variables.

If rotating the secret, update both secret stores in a coordinated change so
the scheduler and endpoint continue to agree.

## External scheduler job

Create one job in a trusted external scheduler with the following settings:

- **Schedule:** every five minutes (`*/5 * * * *`), UTC.
- **Method:** `GET`.
- **URL:** `https://<production-api-host>/api/internal/telegram-campaign-notifications`.
- **Header:** `Authorization: Bearer <CRON_SECRET>`, with the value injected
  from the scheduler's secret store.
- **Request body:** none.
- **Transport:** HTTPS only; do not configure the scheduler to log request
  headers.
- **Timeout:** no more than 60 seconds, matching the API function limit.
- **Overlap:** avoid overlapping invocations when possible. Database claims
  use leases and `SKIP LOCKED` so concurrent invocations do not claim the same
  event.

Configure the scheduler to retry transport failures, timeouts, and HTTP 5xx
responses. Do not retry 401 responses; correct the secret configuration instead.
An authorized invocation returns counts for claimed, delivered, and retrying
notifications. Individual delivery failures are recorded in the database
outbox with retry backoff and eventually dead-lettered; they do not require the
scheduler to replay the same invocation.

## Verification

1. Confirm the Vercel production API deployment contains the worker route and
   that the four required environment-variable names are present.
2. Before configuring the secret, an unauthenticated request should receive
   `503` if `CRON_SECRET` is unset, or `401` if it is configured. A request
   with an incorrect bearer secret must receive `401`.
3. Use the scheduler's secure **Run now** action after both secret stores are
   configured. Confirm it receives HTTP 200 and a JSON result, then verify the
   scheduler's recurring execution history.
4. Confirm delivered, retrying, and dead-letter notification records and server
   logs without logging authorization headers or secret values.

This repository change does not configure an external scheduling service.
Do not describe the worker as operational until the recurring job has been
configured and its authorized execution has been tested.
