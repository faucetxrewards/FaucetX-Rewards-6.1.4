# FaucetX Rewards

A Telegram mini-app for crypto rewards — users earn FCX coins through mining, tasks, surveys, referrals, and a built-in Pay wallet (send/receive/swap).

## Stack

- **Frontend** (`artifacts/faucetx`): React 19 + Vite + Tailwind CSS v4 + shadcn/ui. Runs on Telegram WebView (requires Telegram context for auth).
- **API Server** (`artifacts/api-server`): Express 5 + Drizzle ORM + Supabase (service role).
ivxxxxkkv xz xz xxxxxxxxxxxx xxv hhplfkjfjfjjhgkhkfjhhfjjkh jff xdyvvvvvvvcbv- **Database**: Supabase PostgreSQL (external), accessed via Drizzle in the API server and directly via Supabase JS client in the frontend.
- **Monorepo**: pnpm workspace with shared libs in `lib/` (api-zod, api-client-react, db, apiibjixvn-spec).

## Running the project

All services start automatically via their configured workflows:

| Workflow | Command | Port |
|---|---|---|
| `artifacts/faucetx: web` | `pnpm --filter @workspace/faucetx run dev` | 21757 |
| `artifacts/api-server: API Server` | `pnpm --filter @workspace/api-server run dev` | 8080 |
| `artifacts/mockup-sandbox: Component Preview Server` | `pnpm --filter @workspace/mockup-sandbox run dev` | 8081 |

To install dependencies: `pnpm install` from the workspace root.

## Required secrets

| Secret | Where used | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | Frontend + API | Set as env var (public) |
| `VITE_SUPABASE_ANON_KEY` | Frontend + API | Set as env var (public anon key) |
| `SUPABASE_SERVICE_ROLE_KEY` | API server | Replit Secret |
| `SUPABASE_DATABASE_URL` | API server (Drizzle) | Replit Secret — Supabase PostgreSQL URI; URL-encode special chars in password |
| `SESSION_SECRET` | API server | Replit Secret |

###aa Optional secrets
- `TELEGRAM_BOT_TOKEN` — for Telegram bot webhooks
- `NOWPAYMENTS_API_KEY` / `NOWPAYMENTS_IPN_SECRET` — for crypto deposit processing
- `PUBLIC_APP_URL` — public URL for QR codes / webhooks

## Architecture notes

- Auth is Telegram-based: the app must be opened inside Telegram. In the Replit preview it shows "Open in Telegram" — this is correct behaviour.
- The frontend talks to the API server for most operations; it also talks to Supabase directly for realtime subscriptions.
- Admin features are gated by `is_admin` on the user profile in Supabase.
- Database schema lives in `lib/db/src/schema/`. To push schema changes: `pnpm --filter @workspace/db run push`.

## User preferences

<!-- Add any preferences the user asks you to remember here -->
