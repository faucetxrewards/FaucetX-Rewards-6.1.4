import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Coins, ExternalLink, RefreshCw, WifiOff } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { formatFCX } from '../lib/format';
import { apiUrl } from '../lib/apiBase';
import { supabase } from '../lib/supabase';
import { haptic } from '../lib/telegram';
import type { AppView } from '../lib/types';

type ScreenState = 'loading' | 'ready' | 'error' | 'offline' | 'disabled';

export function OfferwallMeScreen({ onNavigate }: { onNavigate: (view: AppView) => void }) {
  const { session, settings, profile } = useAuth();
  const [state, setState] = useState<ScreenState>('loading');
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const loadOfferwall = useCallback(async () => {
    if (settings && !settings.offerwallme_enabled) {
      setSignedUrl(null);
      setState('disabled');
      return;
    }
    if (!session?.access_token) {
      setState('error');
      setMessage('Please sign in to access Offerwall.me.');
      return;
    }
    if (!navigator.onLine) {
      setState('offline');
      return;
    }

    setState('loading');
    setMessage('');
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Your session expired. Sign in again to continue.');

      const response = await fetch(apiUrl('/api/offerwallme/session'), {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const error = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
          ? result.error
          : `Offerwall.me request failed (${response.status}).`;
        throw new Error(error);
      }
      if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string') {
        throw new Error('Offerwall.me returned an invalid session.');
      }

      const url = new URL(result.url);
      if (url.origin !== 'https://offerwall.me' || !url.pathname.startsWith('/offerwall/')) {
        throw new Error('Offerwall.me returned an invalid session URL.');
      }
      setSignedUrl(url.toString());
      setState('ready');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to load Offerwall.me right now.');
      setState('error');
    }
  }, [session?.access_token, settings]);

  useEffect(() => { void loadOfferwall(); }, [loadOfferwall]);

  const isLoading = state === 'loading';
  const isError = state === 'error' || state === 'offline';
  const rewardShare = settings?.offerwallme_reward_share ?? 0.6;
  const fcxUsdValue = settings?.exchange_rate_fcx_usd ?? 0.001;

  return (
    <div className="flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-ink text-white">
      <header className="flex shrink-0 items-center gap-3 border-b border-white/[0.06] bg-ink px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)]">
        <button
          aria-label="Back to earn"
          onClick={() => { haptic(); onNavigate('offerwalls'); }}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] transition-colors hover:bg-white/[0.08] active:scale-95"
        ><ArrowLeft className="h-5 w-5" /></button>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold leading-tight tracking-tight">Offerwall.me</h1>
          <p className="mt-0.5 text-xs text-muted">Surveys and other hosted activities</p>
        </div>
        {profile && <div aria-label={`Balance: ${formatFCX(Number(profile.wallet_balance))} FCX`} className="flex shrink-0 items-center gap-1.5 rounded-xl border border-tealLine/15 bg-brand-cyan/[0.06] px-2.5 py-2 text-xs font-semibold text-brand-cyan">
          <Coins className="h-3.5 w-3.5 text-brand-cyan" />
          <span>{formatFCX(Number(profile.wallet_balance))} FCX</span>
        </div>}
      </header>

      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.05] bg-card px-4 py-2.5">
        <p className="text-xs text-muted">
          Earn {Math.round(rewardShare * 100)}% of eligible rewards · 1 FCX = ${fcxUsdValue.toFixed(3)}
        </p>
        <a
          href="https://offerwall.me"
          target="_blank"
          rel="noreferrer"
          aria-label="About Offerwall.me"
          className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-brand-cyan hover:bg-white/[0.06]"
        >
          <span>About</span><ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <main className="flex min-h-0 flex-1 overflow-hidden">
        {state === 'disabled' && <div className="flex flex-1 flex-col items-center justify-center px-5 py-12 text-center">
          <p className="font-semibold text-white">Offerwall.me is temporarily unavailable</p>
          <p className="mt-1 text-sm text-muted">Please check back later for new opportunities to earn FCX.</p>
        </div>}
        {isLoading && <div role="status" aria-label="Loading Offerwall.me" className="flex-1 animate-pulse bg-white/[0.025]" />}
        {isError && <div role="alert" className="flex flex-1 flex-col items-center justify-center px-5 py-12 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-violetLine bg-brand-violet/15">
            {state === 'offline' ? <WifiOff className="h-5 w-5 text-brand-violet" /> : <AlertTriangle className="h-5 w-5 text-brand-violet" />}
          </div>
          <p className="font-semibold">{state === 'offline' ? 'No Internet Connection' : 'Unable to load Offerwall.me'}</p>
          <p className="mt-1 max-w-sm text-sm text-muted">{state === 'offline' ? 'Check your connection and try again.' : message}</p>
          <button onClick={() => void loadOfferwall()} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-4 text-sm font-semibold transition-colors hover:bg-white/10">
            <RefreshCw className="h-4 w-4" /> Try again
          </button>
        </div>}
        {state === 'ready' && signedUrl && <iframe
          key={signedUrl}
          title="Offerwall.me earning opportunities"
          src={signedUrl}
          className="block min-h-0 w-full flex-1 border-0 bg-white/[0.025]"
          referrerPolicy="no-referrer"
        />}
      </main>

      {state === 'ready' && <button
        onClick={() => void loadOfferwall()}
        className="absolute bottom-4 right-4 z-10 inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-card px-4 text-sm font-semibold text-white   transition-colors hover:bg-cardRaised"
      >
        <RefreshCw className="h-4 w-4" /> Refresh
      </button>}
    </div>
  );
}
