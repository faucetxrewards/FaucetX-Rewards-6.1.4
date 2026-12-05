import { useState, useEffect } from 'react';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface LivePrices {
  USDT: number;
  USDC: number;
  TON:  number;
  lastUpdated: Date | null;
  error: string | null;
  loading: boolean;
}

// ─── Singleton state ──────────────────────────────────────────────────────────

const COINGECKO_IDS = {
  USDT: 'tether',
  USDC: 'usd-coin',
  TON:  'the-open-network',
} as const;

// Reasonable fallbacks so the UI is never blank while loading
let current: LivePrices = {
  USDT: 1.0,
  USDC: 1.0,
  TON:  5.5,
  lastUpdated: null,
  error: null,
  loading: true,
};

type Listener = (prices: LivePrices) => void;
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setInterval> | null = null;
let fetchInFlight = false;

// ─── Fetch ────────────────────────────────────────────────────────────────────

async function fetchPrices(): Promise<void> {
  if (fetchInFlight) return;
  fetchInFlight = true;

  const apiKey = import.meta.env.VITE_COINGECKO_API_KEY as string | undefined;
  const ids = Object.values(COINGECKO_IDS).join(',');
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`;

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    // Support both free (demo) and Pro keys — CoinGecko detects the key tier automatically
    if (apiKey) {
      headers['x-cg-demo-api-key'] = apiKey;
    }

    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`CoinGecko API error (HTTP ${res.status})`);

    const data: Record<string, { usd?: number }> = await res.json();

    current = {
      USDT: data['tether']?.usd             ?? current.USDT,
      USDC: data['usd-coin']?.usd           ?? current.USDC,
      TON:  data['the-open-network']?.usd   ?? current.TON,
      lastUpdated: new Date(),
      error: null,
      loading: false,
    };
  } catch (err) {
    // Preserve cached prices on failure — only update the error flag
    current = {
      ...current,
      error: err instanceof Error ? err.message : 'Failed to fetch prices',
      loading: false,
    };
    console.warn('[priceService] fetch failed, using cached prices:', err);
  }

  fetchInFlight = false;
  notify();
}

function notify(): void {
  listeners.forEach(fn => fn({ ...current }));
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Start the 60-second auto-refresh loop. Idempotent — safe to call multiple times.
 * Triggers an immediate fetch on first call.
 */
export function startPriceService(): void {
  void fetchPrices();
  if (!timer) {
    timer = setInterval(() => void fetchPrices(), 60_000);
  }
}

/**
 * Subscribe to price updates.
 * Emits the current snapshot immediately, then on every refresh.
 * Returns an unsubscribe function.
 */
export function subscribeToPrices(fn: Listener): () => void {
  listeners.add(fn);
  fn({ ...current });
  return () => listeners.delete(fn);
}

/** Read the latest cached prices without subscribing. */
export function getCurrentPrices(): LivePrices {
  return { ...current };
}

// ─── React hook ───────────────────────────────────────────────────────────────

/**
 * Returns live prices for TON, USDT, and USDC.
 * Starts the background refresh loop on mount and re-renders every 60 s.
 */
export function usePrices(): LivePrices {
  const [prices, setPrices] = useState<LivePrices>(getCurrentPrices);

  useEffect(() => {
    startPriceService();
    return subscribeToPrices(setPrices);
  }, []);

  return prices;
}
