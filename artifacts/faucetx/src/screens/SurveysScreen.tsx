import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, RefreshCw, WifiOff } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { FCXCoin } from '../components/FCXCoin';
import { formatFCX } from '../lib/format';
import { supabase } from '../lib/supabase';
import { haptic } from '../lib/telegram';
import type { AppView } from '../lib/types';

type ScreenState = 'loading' | 'ready' | 'error' | 'offline';

async function getFunctionErrorMessage(error: unknown): Promise<string> {
  if (error && typeof error === 'object' && 'context' in error && error.context instanceof Response) {
    const response = error.context;
    const payload: unknown = await response.clone().json().catch(() => null);
    if (payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string') {
      return payload.error;
    }
    return `CPX widget request failed (${response.status}).`;
  }

  return error instanceof Error ? error.message : 'Unable to load surveys right now.';
}

export function SurveysScreen({ onNavigate }: { onNavigate: (view: AppView) => void }) {
  const { session, settings, profile } = useAuth();
  const [state, setState] = useState<ScreenState>('loading');
  const [iframeUrl, setIframeUrl] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const loadWidget = useCallback(async () => {
    if (!session?.access_token) {
      setState('error');
      setMessage('Please sign in to access surveys.');
      return;
    }
    if (!navigator.onLine) {
      setState('offline');
      return;
    }

    setState('loading');
    setMessage('');
    try {
      const { data, error } = await supabase.functions.invoke('cpx-research-hash');
      if (error) throw error;
      if (
        typeof data?.app_id !== 'string' ||
        typeof data?.ext_user_id !== 'string' ||
        typeof data?.secure_hash !== 'string'
      ) {
        throw new Error('CPX Research returned invalid widget credentials.');
      }

      const url = new URL('https://offers.cpx-research.com/index.php');
      url.searchParams.set('app_id', data.app_id);
      url.searchParams.set('ext_user_id', data.ext_user_id);
      url.searchParams.set('secure_hash', data.secure_hash);
      setIframeUrl(url.toString());
      setState('ready');
    } catch (error) {
      setMessage(await getFunctionErrorMessage(error));
      setState('error');
    }
  }, [session?.access_token]);

  useEffect(() => { void loadWidget(); }, [loadWidget]);

  const enabled = settings?.cpx_enabled !== false;
  const isLoading = state === 'loading';
  const isError = state === 'error' || state === 'offline';

  return <div className="flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-ink text-white">
    <header className="flex shrink-0 items-center gap-2.5 border-b border-white/10 bg-brand-violet/15 px-3 pb-2 pt-[calc(env(safe-area-inset-top,0px)+0.375rem)]">
      <button
        aria-label="Back to tasks"
        onClick={() => { haptic(); onNavigate('tasks'); }}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/[0.06] transition-colors hover:bg-white/[0.12] active:scale-95"
      ><ArrowLeft className="h-4 w-4" /></button>
      <div className="min-w-0 flex-1">
        <h1 className="text-base font-bold leading-tight tracking-tight">Surveys</h1>
        <p className="mt-0.5 text-[11px] text-white/75">Share your opinions. Earn FCX.</p>
      </div>
      {profile && <div aria-label={`Balance: ${formatFCX(Number(profile.wallet_balance))} FCX`} className="flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-black/10 px-2 py-1.5 text-[11px] font-semibold text-white">
        <FCXCoin size={14} />
        <span>{formatFCX(Number(profile.wallet_balance))} FCX</span>
      </div>}
    </header>

    <main className="flex min-h-0 flex-1 overflow-hidden">
      {!enabled && <div className="flex flex-1 flex-col items-center justify-center px-5 py-12 text-center">
        <p className="font-semibold text-white">Surveys are temporarily unavailable</p>
        <p className="mt-1 text-sm text-muted">Please check back later for new opportunities to earn FCX.</p>
      </div>}
      {enabled && isLoading && <div role="status" aria-label="Loading surveys" className="flex-1 animate-pulse bg-white/[0.025]" />}
      {enabled && isError && <div role="alert" className="flex flex-1 flex-col items-center justify-center px-5 py-12 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-violetLine bg-brand-violet/15">
          {state === 'offline' ? <WifiOff className="h-5 w-5 text-brand-violet" /> : <AlertTriangle className="h-5 w-5 text-brand-violet" />}
        </div>
        <p className="font-semibold">{state === 'offline' ? 'No Internet Connection' : 'Unable to load surveys right now'}</p>
        <p className="mt-1 text-sm text-muted">{state === 'offline' ? 'Check your connection and try again.' : message}</p>
        <button onClick={() => void loadWidget()} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-4 text-sm font-semibold transition-colors hover:bg-white/10">
          <RefreshCw className="h-4 w-4" /> Try again
        </button>
      </div>}
      {enabled && state === 'ready' && iframeUrl && <iframe
        title="CPX Research surveys"
        src={iframeUrl}
        className="block min-h-0 w-full flex-1 border-0 bg-white/[0.025]"
        referrerPolicy="strict-origin-when-cross-origin"
      />}
    </main>
  </div>;
}
