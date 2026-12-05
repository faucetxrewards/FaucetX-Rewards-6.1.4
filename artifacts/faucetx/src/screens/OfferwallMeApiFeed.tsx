import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock3, Coins, ExternalLink, Gift, RefreshCw, Search, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { FCXCoin } from '../components/FCXCoin';
import { useAuth } from '../lib/auth';
import { apiUrl } from '../lib/apiBase';
import { formatFCX } from '../lib/format';
import { haptic } from '../lib/telegram';
import type { AppView } from '../lib/types';

type Category = 'offers' | 'ptc' | 'shortlinks' | 'tasks';
type FeedState = 'loading' | 'ready' | 'error';

interface ProviderItem {
  id: string;
  title: string;
  provider: string | null;
  image: string | null;
  description: string | null;
  rewardUnits: number | null;
  rewardAmount: string | null;
  estimatedFcx: number | null;
  duration: number | null;
  status: string | null;
  devices: string[];
  countries: string[];
  remainingViews: number | null;
  dailyLimit: number | null;
  createdAt: string | null;
  launchTicket: string | null;
}

function isProviderItem(item: unknown): item is ProviderItem {
  if (!item || typeof item !== 'object') return false;
  const value = item as Record<string, unknown>;
  const nullableNumber = (candidate: unknown) =>
    candidate === null || (typeof candidate === 'number' && Number.isFinite(candidate));
  const nullableString = (candidate: unknown) =>
    candidate === null || typeof candidate === 'string';
  return typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    nullableString(value.provider) &&
    nullableString(value.image) &&
    nullableString(value.description) &&
    nullableNumber(value.rewardUnits) &&
    nullableString(value.rewardAmount) &&
    nullableNumber(value.estimatedFcx) &&
    nullableNumber(value.duration) &&
    nullableString(value.status) &&
    Array.isArray(value.devices) && value.devices.every((entry) => typeof entry === 'string') &&
    Array.isArray(value.countries) && value.countries.every((entry) => typeof entry === 'string') &&
    nullableNumber(value.remainingViews) &&
    nullableNumber(value.dailyLimit) &&
    nullableString(value.createdAt) &&
    nullableString(value.launchTicket);
}

function getItemList(value: unknown): ProviderItem[] {
  if (!value || typeof value !== 'object' || !('data' in value) || !Array.isArray(value.data)) {
    throw new Error('Offerwall.me returned an invalid activity list.');
  }
  if (!value.data.every(isProviderItem)) {
    throw new Error('Offerwall.me returned an invalid activity list.');
  }
  return value.data;
}

async function readError(response: Response) {
  const result: unknown = await response.json().catch(() => null);
  return result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
    ? result.error
    : `Offerwall.me request failed (${response.status}).`;
}

function getVisibleStatus(status: string | null) {
  if (!status) return null;
  const normalized = status.replace(/[_-]+/g, ' ').slice(0, 64);
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export function OfferwallMeApiFeed({
  category,
  embedded = false,
  showTitle = true,
  onCountChange,
}: {
  category: Category;
  embedded?: boolean;
  showTitle?: boolean;
  onCountChange?: (count: number | null) => void;
}) {
  const { session, settings } = useAuth();
  const fcxUsdRate = settings?.exchange_rate_fcx_usd ?? 0.001;
  const [state, setState] = useState<FeedState>('loading');
  const [items, setItems] = useState<ProviderItem[]>([]);
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'recommended' | 'highest' | 'newest'>('recommended');
  const [providerFilter, setProviderFilter] = useState<string | null>(null);
  const [deviceFilter, setDeviceFilter] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Set<string>>(new Set());
  const [openingOffer, setOpeningOffer] = useState<string | null>(null);
  const [proofs, setProofs] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [submissionMessages, setSubmissionMessages] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!session?.access_token) {
      setState('error');
      setMessage('Please sign in to access Offerwall.me.');
      return;
    }
    if (!navigator.onLine) {
      setState('error');
      setMessage('Check your connection and try again.');
      return;
    }
    setState('loading');
    setMessage('');
    try {
      const response = await fetch(apiUrl(`/api/offerwallme/api/${category}`), {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(await readError(response));
      const result: unknown = await response.json();
      const loadedItems = getItemList(result);
      setItems(loadedItems);
      onCountChange?.(loadedItems.length);
      setState('ready');
    } catch (error) {
      onCountChange?.(null);
      setMessage(error instanceof Error ? error.message : 'Unable to load Offerwall.me activities.');
      setState('error');
    }
  }, [category, onCountChange, session?.access_token]);

  useEffect(() => { void load(); }, [load]);

  async function submitProof(item: ProviderItem) {
    if (!session?.access_token || submitting) return;
    const proof = proofs[item.id]?.trim() ?? '';
    if (!proof) {
      setSubmissionMessages((previous) => ({ ...previous, [item.id]: 'Enter your proof before submitting.' }));
      return;
    }
    setSubmitting(item.id);
    setSubmissionMessages((previous) => ({ ...previous, [item.id]: '' }));
    try {
      const response = await fetch(apiUrl('/api/offerwallme/api/tasks/submit'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ taskId: item.id, proof }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const result: unknown = await response.json();
      if (!result || typeof result !== 'object') throw new Error('Offerwall.me returned an invalid submission response.');
      const responseStatus = 'status' in result && typeof result.status === 'string'
        ? ` Provider status: ${result.status}.`
        : '';
      const providerMessage = 'message' in result && typeof result.message === 'string'
        ? ` ${result.message}`
        : '';
      setSubmissionMessages((previous) => ({
        ...previous,
        [item.id]: `Offerwall.me responded.${responseStatus}${providerMessage} FCX is credited only after a verified postback.`,
      }));
      setProofs((previous) => ({ ...previous, [item.id]: '' }));
    } catch (error) {
      setSubmissionMessages((previous) => ({
        ...previous,
        [item.id]: error instanceof Error ? error.message : 'Unable to submit task proof.',
      }));
    } finally {
      setSubmitting(null);
    }
  }

  const titles: Record<Category, string> = {
    offers: 'Offerwall.me Offers',
    ptc: 'Offerwall.me Click Ads',
    shortlinks: 'Offerwall.me Shortlinks',
    tasks: 'Offerwall.me Tasks',
  };

  const offerProviders = category === 'offers'
    ? [...new Set(items.flatMap((item) => item.provider ? [item.provider] : []))].sort()
    : [];
  const offerDevices = category === 'offers'
    ? [...new Set(items.flatMap((item) => item.devices))].sort()
    : [];
  const activeOfferFilters = category === 'offers' &&
    (search.trim().length > 0 || providerFilter !== null || deviceFilter !== null || sort !== 'recommended');
  const visibleOffers = category === 'offers'
    ? items
      .filter((item) => {
        const query = search.trim().toLocaleLowerCase();
        const matchesQuery = !query || [
          item.title,
          item.description ?? '',
          item.provider ?? '',
          ...item.devices,
          ...item.countries,
        ].some((value) => value.toLocaleLowerCase().includes(query));
        return matchesQuery &&
          (!providerFilter || item.provider === providerFilter) &&
          (!deviceFilter || item.devices.includes(deviceFilter));
      })
      .sort((left, right) => {
        if (sort === 'highest') return (right.rewardUnits ?? -1) - (left.rewardUnits ?? -1);
        if (sort === 'newest' && left.createdAt && right.createdAt) {
          return Date.parse(right.createdAt) - Date.parse(left.createdAt);
        }
        return 0;
      })
    : [];
  const clearOfferFilters = () => {
    setSearch('');
    setProviderFilter(null);
    setDeviceFilter(null);
    setSort('recommended');
  };

  return <section className={embedded ? 'space-y-3' : 'flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-ink text-white'}>
    {!embedded && showTitle && <header className="flex shrink-0 items-center gap-3 border-b border-white/[0.06] bg-ink px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)]">
      <button
        aria-label="Back to earn"
        onClick={() => { haptic(); window.history.length > 1 ? window.history.back() : window.location.assign('/'); }}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] active:scale-95"
      ><ArrowLeft className="h-5 w-5" /></button>
      <div className="min-w-0 flex-1">
        <h1 className="text-lg font-bold leading-tight tracking-tight">{titles[category]}</h1>
        <p className="mt-0.5 text-xs text-muted">Rewards are confirmed by Offerwall.me postback.</p>
      </div>
      <button onClick={() => void load()} disabled={state === 'loading'} aria-label="Refresh activities" className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${state === 'loading' ? 'animate-spin' : ''}`} />
      </button>
    </header>}

    {embedded && showTitle && <div className="flex items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold text-white">{titles[category]}</h2><p className="text-xs text-muted">Verified through Offerwall.me</p></div>
      <button onClick={() => void load()} disabled={state === 'loading'} aria-label={`Refresh ${titles[category]}`} className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${state === 'loading' ? 'animate-spin' : ''}`} />
      </button>
    </div>}

    <div className={`min-h-0 ${embedded ? '' : 'flex-1 overflow-y-auto px-4 py-4'}`}>
      {category === 'offers' ? <>
        {state === 'ready' && <div className="mb-3 flex items-center gap-1.5 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-brand-cyan" />Rewards confirmed after provider verification</span>
        </div>}

        {state === 'ready' && items.length > 0 && <div className="mb-3 space-y-2.5">
          <label className="flex h-11 items-center gap-2.5 rounded-xl border border-white/[0.08] bg-cardRaised px-3.5 transition-colors focus-within:border-tealLine/40">
            <Search className="h-4 w-4 shrink-0 text-muted" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search offers"
              aria-label="Search offers"
              className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-brand-violet"
            />
            {search && <button onClick={() => setSearch('')} aria-label="Clear offer search" className="rounded p-1 text-muted hover:text-white"><X className="h-4 w-4" /></button>}
          </label>
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-muted" />
            <label className="sr-only" htmlFor="offer-sort">Sort offers</label>
            <select
              id="offer-sort"
              value={sort}
              onChange={(event) => setSort(event.target.value as typeof sort)}
              className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-cardRaised px-2.5 text-xs font-medium text-white outline-none focus:border-tealLine/40"
            >
              <option value="recommended">Recommended</option>
              <option value="highest">Highest reward</option>
              {items.some((item) => item.createdAt) && <option value="newest">Newest</option>}
            </select>
            {activeOfferFilters && <button onClick={clearOfferFilters} className="shrink-0 px-2 py-2 text-xs font-semibold text-brand-cyan hover:text-white">Clear filters</button>}
          </div>
          {(offerProviders.length > 1 || offerDevices.length > 1) && <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {offerProviders.length > 1 && offerProviders.map((provider) => <button
              key={`provider-${provider}`}
              onClick={() => setProviderFilter(providerFilter === provider ? null : provider)}
              aria-pressed={providerFilter === provider}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${providerFilter === provider ? 'border-violetLine bg-brand-violet/15 text-brand-violet' : 'border-cardLine bg-card text-muted hover:bg-cardRaised'}`}
            >{provider}</button>)}
            {offerDevices.length > 1 && offerDevices.map((device) => <button
              key={`device-${device}`}
              onClick={() => setDeviceFilter(deviceFilter === device ? null : device)}
              aria-pressed={deviceFilter === device}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${deviceFilter === device ? 'border-violetLine bg-brand-violet/15 text-brand-violet' : 'border-cardLine bg-card text-muted hover:bg-cardRaised'}`}
            >{device}</button>)}
          </div>}
        </div>}

        {state === 'loading' && <div role="status" aria-label="Loading offers" className="space-y-2.5">
          {[0, 1, 2].map((key) => <div key={key} className="animate-pulse overflow-hidden rounded-xl border border-white/[0.06] bg-card">
            <div className="aspect-[2/1] w-full bg-white/[0.06]" />
            <div className="space-y-2 p-3.5">
              <div className="h-4 w-2/3 rounded bg-white/[0.07]" />
              <div className="h-3 w-full rounded bg-white/[0.05]" />
              <div className="h-8 w-28 rounded-lg bg-white/[0.06]" />
            </div>
          </div>)}
        </div>}
        {state === 'error' && <div role="alert" className="flex flex-col items-center rounded-xl border border-white/[0.07] bg-card px-5 py-9 text-center">
          <AlertTriangle className="mb-2.5 h-5 w-5 text-brand-violet" />
          <p className="font-semibold text-white">Offers couldn’t load</p>
          <p className="mt-1 max-w-sm text-sm text-muted">{message}</p>
          <button onClick={() => void load()} className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-3.5 text-sm font-semibold transition-colors hover:bg-white/10">
            <RefreshCw className="h-4 w-4" /> Try again
          </button>
        </div>}
        {state === 'ready' && items.length === 0 && <div className="rounded-xl border border-white/[0.07] bg-card px-5 py-8 text-center">
          <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.04]"><Gift className="h-5 w-5 text-brand-cyan" /></div>
          <p className="font-semibold text-white">No offers available right now</p>
          <p className="mt-1 text-sm text-muted">Check back later for new opportunities.</p>
          <button onClick={() => void load()} className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-3.5 text-sm font-semibold hover:bg-white/10">
            <RefreshCw className="h-4 w-4" /> Refresh offers
          </button>
        </div>}
        {state === 'ready' && items.length > 0 && visibleOffers.length === 0 && <div className="rounded-xl border border-white/[0.07] bg-card px-5 py-8 text-center">
          <Search className="mx-auto mb-2.5 h-5 w-5 text-muted" />
          <p className="font-semibold text-white">No offers match your search</p>
          <button onClick={clearOfferFilters} className="mt-2 text-sm font-semibold text-brand-cyan hover:text-white">Clear search and filters</button>
        </div>}
        {state === 'ready' && visibleOffers.length > 0 && <div className="space-y-2.5">
          {visibleOffers.map((item) => {
            const hasImage = Boolean(item.image && !failedImages.has(item.id));
            const rewardAmountNumber = item.rewardAmount === null ? Number.NaN : Number(item.rewardAmount);
            const rewardUsd = Number.isFinite(rewardAmountNumber)
              ? new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: 'USD',
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }).format(rewardAmountNumber * fcxUsdRate)
              : null;
            return <article key={item.id} className="group overflow-hidden rounded-xl border border-white/[0.07] bg-card transition-colors hover:border-white/[0.13]">
              <div className="flex aspect-[2/1] w-full items-center justify-center overflow-hidden border-b border-white/[0.07] bg-cardRaised">
                {hasImage
                  ? <img src={item.image ?? undefined} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedImages((previous) => new Set(previous).add(item.id))} className="h-full w-full object-contain" />
                  : <Gift className="h-9 w-9 text-brand-cyan" />}
              </div>
              <div className="p-3.5 sm:p-4">
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="line-clamp-1 break-words text-sm font-semibold leading-5 text-white sm:text-[15px]">{item.title}</h2>
                    {item.description && <p className="mt-0.5 line-clamp-2 break-words text-xs leading-[1.15rem] text-muted">{item.description}</p>}
                  </div>
                  {item.rewardAmount !== null && <div className="shrink-0 text-right">
                    <p className="inline-flex items-center justify-end gap-1 whitespace-nowrap text-sm font-bold tabular-nums text-brand-cyan">
                      <FCXCoin size={16} />
                      <span>{item.rewardAmount}</span>
                      <span className="text-[10px] font-semibold">FCX</span>
                    </p>
                    <p className="mt-0.5 whitespace-nowrap text-[10px] tabular-nums text-muted">
                      {rewardUsd === null ? 'Provider offer amount' : `~${rewardUsd}`}
                    </p>
                  </div>}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full border border-tealLine/15 bg-brand-cyan/[0.06] px-2 py-1 text-[10px] font-medium text-brand-cyan/80">Estimated reward</span>
                  {item.provider && <span className="rounded-full border border-white/[0.07] bg-white/[0.025] px-2 py-1 text-[10px] text-muted">{item.provider}</span>}
                  {item.devices.map((device) => <span key={`device-${device}`} className="rounded-full border border-white/[0.07] bg-white/[0.025] px-2 py-1 text-[10px] text-muted">{device}</span>)}
                  {item.countries.length > 0 && <span className="rounded-full border border-white/[0.07] bg-white/[0.025] px-2 py-1 text-[10px] text-muted">{item.countries.join(', ')}</span>}
                  {item.status && <span className="rounded-full border border-white/[0.07] bg-white/[0.025] px-2 py-1 text-[10px] text-muted">{getVisibleStatus(item.status)}</span>}
                </div>

                {item.launchTicket ? <a
                  href={apiUrl(`/api/offerwallme/api/launch?ticket=${encodeURIComponent(item.launchTicket)}`)}
                  target="_blank"
                  rel="noreferrer"
                  referrerPolicy="no-referrer"
                  onClick={(event) => {
                    if (openingOffer) {
                      event.preventDefault();
                      return;
                    }
                    setOpeningOffer(item.id);
                    window.setTimeout(() => setOpeningOffer((current) => current === item.id ? null : current), 5000);
                  }}
                  aria-disabled={openingOffer !== null && openingOffer !== item.id}
                  className={`mt-3 inline-flex h-9 min-w-28 items-center justify-center gap-1.5 rounded-lg bg-btn px-3 text-xs font-semibold text-white transition-colors active:scale-[0.98] ${openingOffer !== null && openingOffer !== item.id ? 'pointer-events-none opacity-50' : ''}`}
                >{openingOffer === item.id ? 'Opening offer…' : <>Start offer <ExternalLink className="h-3.5 w-3.5" /></>}</a> : <p className="mt-2 text-[11px] text-brand-violet">Offer start link unavailable.</p>}
              </div>
            </article>;
          })}
        </div>}
        {state === 'ready' && visibleOffers.length > 0 && <p className="mt-3 flex items-start gap-2 px-1 text-[11px] leading-4 text-brand-violet">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-cyan/70" />
          FCX is added after Offerwall.me confirms completion through a verified postback.
        </p>}
      </> : <>
      {state === 'loading' && <div role="status" aria-label={`Loading ${titles[category]}`} className="space-y-3">
        {[0, 1, 2].map((key) => <div key={key} className="h-28 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.03]" />)}
      </div>}
      {state === 'error' && <div role="alert" className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.025] px-5 py-10 text-center">
        <AlertTriangle className="mb-3 h-6 w-6 text-brand-violet" />
        <p className="font-semibold text-white">Unable to load activities</p>
        <p className="mt-1 max-w-sm text-sm text-muted">{message}</p>
        <button onClick={() => void load()} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-4 text-sm font-semibold">
          <RefreshCw className="h-4 w-4" /> Try again
        </button>
      </div>}
      {state === 'ready' && items.length === 0 && <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] px-5 py-10 text-center">
        <p className="font-semibold text-white">No activities available right now</p>
        <p className="mt-1 text-sm text-muted">Offerwall.me has no opportunities for this category at the moment. Try refreshing later.</p>
      </div>}
      {state === 'ready' && items.length > 0 && <div className="space-y-3">
        {items.map((item) => <article key={item.id} className="rounded-2xl border border-white/[0.08] bg-cardRaised p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-violet/15">
              {category === 'tasks' ? <CheckCircle2 className="h-5 w-5 text-brand-violet" /> : <Coins className="h-5 w-5 text-brand-violet" />}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold leading-snug text-white">{item.title}</h3>
              {item.description && <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{item.description}</p>}
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                {item.estimatedFcx !== null && <span className="font-semibold text-brand-cyan">Estimated {formatFCX(item.estimatedFcx)} FCX</span>}
                {item.rewardUnits !== null && <span>Provider reward: {item.rewardUnits}</span>}
                {item.duration !== null && <span className="inline-flex items-center gap-1"><Clock3 className="h-3 w-3" />Duration: {item.duration}</span>}
                {item.devices.length > 0 && <span>Devices: {item.devices.join(', ')}</span>}
                {item.countries.length > 0 && <span>Countries: {item.countries.join(', ')}</span>}
                {item.remainingViews !== null && <span>{item.remainingViews} views remaining</span>}
                {item.dailyLimit !== null && <span>Daily limit: {item.dailyLimit}</span>}
                <span>Provider status: {getVisibleStatus(item.status) ?? 'Available'}</span>
              </div>
            </div>
          </div>
          {category === 'tasks' ? <div className="mt-3 space-y-2">
            <label className="sr-only" htmlFor={`offerwall-proof-${item.id}`}>Task proof</label>
            <textarea
              id={`offerwall-proof-${item.id}`}
              value={proofs[item.id] ?? ''}
              maxLength={4000}
              onChange={(event) => setProofs((previous) => ({ ...previous, [item.id]: event.target.value }))}
              placeholder="Enter the proof requested by Offerwall.me"
              className="min-h-20 w-full resize-y rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-white placeholder:text-brand-violet focus:border-tealLine/40 focus:outline-none"
            />
            <button onClick={() => void submitProof(item)} disabled={submitting !== null} className="min-h-10 w-full rounded-xl bg-btn px-4 text-sm font-bold text-white disabled:opacity-50">
              {submitting === item.id ? 'Submitting proof…' : 'Submit proof to Offerwall.me'}
            </button>
            {submissionMessages[item.id] && <p role="status" className="text-xs text-muted">{submissionMessages[item.id]}</p>}
          </div> : item.launchTicket ? <a
            href={apiUrl(`/api/offerwallme/api/launch?ticket=${encodeURIComponent(item.launchTicket)}`)}
            target="_blank"
            rel="noreferrer"
            referrerPolicy="no-referrer"
            className="mt-3 flex min-h-10 items-center justify-center gap-2 rounded-xl bg-btn px-4 text-sm font-bold text-white"
          >{category === 'shortlinks' ? 'Open shortlink' : category === 'ptc' ? 'View ad' : 'Start offer'}<ExternalLink className="h-4 w-4" /></a> : <p className="mt-3 text-xs text-muted">Offerwall.me did not provide a start link for this item.</p>}
        </article>)}
      </div>}
      {state === 'ready' && items.length > 0 && <p className="mt-4 flex items-start gap-2 text-xs text-brand-violet">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
        Displayed rewards are estimates. FCX is credited only after Offerwall.me verifies completion and sends a signed postback.
      </p>}
      </>}
    </div>
  </section>;
}

export function OfferwallMeNativeScreen({
  category,
  onNavigate,
}: {
  category: 'offers' | 'shortlinks';
  onNavigate: (view: AppView) => void;
}) {
  const [offerCount, setOfferCount] = useState<number | null>(null);
  const handleCountChange = useCallback((count: number | null) => {
    setOfferCount(count);
  }, []);
  const isOffersPage = category === 'offers';
  const title = isOffersPage ? 'Earn with Offers' : 'Shortlinks';
  return <div className="flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-ink text-white">
    <header className="flex shrink-0 items-center gap-3 border-b border-white/[0.06] bg-ink px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] sm:px-5">
      <button aria-label="Back to earn" onClick={() => onNavigate('tasks')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] transition-colors hover:bg-white/[0.08] active:scale-95"><ArrowLeft className="h-4 w-4" /></button>
      <div className="min-w-0 flex-1">
        <h1 className="text-base font-bold tracking-tight text-white sm:text-lg">{title}</h1>
        <p className="mt-0.5 text-xs text-muted">{isOffersPage ? 'Complete offers and earn FCX' : 'Complete shortlinks and earn FCX'}</p>
      </div>
      {isOffersPage && offerCount !== null && <span className="shrink-0 rounded-full border border-tealLine/15 bg-brand-cyan/[0.06] px-2.5 py-1 text-[11px] font-semibold tabular-nums text-brand-cyan">{offerCount}</span>}
    </header>
    <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
      <div className="mx-auto w-full max-w-3xl">
        <OfferwallMeApiFeed category={category} embedded showTitle={false} onCountChange={isOffersPage ? handleCountChange : undefined} />
        {isOffersPage && <div className="mt-4 flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">Looking for surveys or more earning options?</p>
            <p className="mt-0.5 text-xs text-muted">Browse the hosted Offerwall.me experience.</p>
          </div>
          <button onClick={() => onNavigate('offerwallme-hosted')} className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.04] px-3 text-xs font-semibold text-white transition-colors hover:border-tealLine/25 hover:bg-brand-cyan/[0.05] hover:text-white">
            Open hosted wall <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>}
      </div>
    </main>
  </div>;
}
