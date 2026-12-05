---
name: FaucetX Pay Wallet
description: Architecture notes for the FaucetX Pay premium wallet screen and its subsystems.
---

# FaucetX Pay Wallet

## Swap system
- Swaps are auto-approved (no admin Edge Function call needed).
- FCX deduction, crypto credit, swap history, and transaction logging must run in one server-side database transaction; never split these balance mutations across client writes.
- FCX → USD rate comes from `swap_settings.exchange_rate_fcx_usd` in Supabase (fixed at ~$0.001).
- USD → target coin conversion uses **live CoinGecko prices** (not a fixed rate).
- Token amount credited to `crypto_wallets.balance` is the actual token quantity (`fcxInUsd / livePrice`), NOT the USD value. This matters for TON — crediting USD as TON balance was the old bug.
- `setSwapResult` now includes a `token_amount` field (not in DB schema, client-side only) used by the result card display.

## Live price service (`src/lib/priceService.ts`)
- Module-level singleton: one fetch loop shared across all subscribers.
- `startPriceService()` is idempotent (safe to call multiple times).
- `usePrices()` React hook — call once at `FaucetXPayScreen` level, pass `livePrices: LivePrices` prop down to `SwapView`, `WalletHomeView`, `CryptoView`.
- Falls back to cached prices on fetch error; shows `⚠ Using cached prices` in swap breakdown.
- API key: `VITE_COINGECKO_API_KEY` secret (Demo key, passed via `x-cg-demo-api-key` header).
- Refresh interval: 60 seconds.
- Fallback prices if key missing or first load: TON=$5.50, USDT=$1.00, USDC=$1.00.

## Coin images
Real images in `artifacts/faucetx/public/`: `coin-fcx.jpg`, `coin-usdt.png`, `coin-usdc.png`, `coin-ton.png`.

## Pre-existing TS errors (not introduced by us)
`AdvertiserScreen.tsx`, `ProfileScreen.tsx`, and a few lines in `FaucetXPayScreen.tsx` (txIcon JSX usage, timeAgo call, setSearchResults/setSwapResult scope in child components) — all pre-existing, Vite builds fine.
