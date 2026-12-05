import { useCallback, useEffect, useState } from 'react';
import { Download, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { apiUrl } from '../../lib/apiBase';
import { formatFCX } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { Profile } from '../../lib/types';
import { GlassCard } from '../ui';
import { Modal } from '../ui/Toast';

type HistoryMode = 'activity' | 'earnings' | 'transactions';
type ActivityType = 'all' | 'mining' | 'ads' | 'tasks' | 'surveys' | 'offerwalls' | 'shortlinks' | 'daily_rewards' | 'streaks' | 'referrals' | 'faucetx_pay' | 'leaderboard' | 'withdrawals' | 'account_activity';
type BalanceType = 'all' | 'earned' | 'promotional';
type HistoryStatus = 'all' | 'completed' | 'pending' | 'failed' | 'rejected' | 'reversed' | 'cancelled';
type DateRange = 'all' | 'today' | '7d' | '30d' | 'custom';

interface HistoryRow {
  id: string;
  user_id: string;
  type: string;
  description: string | null;
  amount: number;
  balance_type: string | null;
  ledger_status: string | null;
  reference_id: string | null;
  created_at: string;
  updated_at?: string;
  metadata?: Record<string, unknown>;
  reversals?: Array<{ id: string; amount: number; description: string | null; ledger_status: string; created_at: string; reference_id: string | null }>;
  related_original?: { id: string; amount: number; description: string | null; ledger_status: string; created_at: string; reference_id: string | null } | null;
}

interface HistorySummary {
  earned_balance?: number;
  promotional_balance?: number;
  total_balance?: number;
  lifetime_earned?: number;
  this_week?: number;
  this_month?: number;
  today?: number;
  lifetime_withdrawn_fcx?: number;
  lifetime_received?: number;
  lifetime_sent?: number;
  last_earning_at?: string | null;
  last_withdrawal_at?: string | null;
  last_activity_at?: string | null;
  last_active_at?: string | null;
  last_login_at?: string | null;
  created_at?: string | null;
  activity_counts?: Record<string, number>;
  referrals?: Record<string, number>;
  source_breakdown?: Record<string, { events: number; earned: number }>;
}

interface HistoryResponse {
  page: number;
  limit: number;
  total: number;
  pages: number;
  rows: HistoryRow[];
  summary: HistorySummary;
}

export async function fetchAdminUserHistory(userId: string, params: URLSearchParams): Promise<HistoryResponse> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Admin session expired. Please sign in again.');
  const response = await fetch(apiUrl(`/api/admin/users/${encodeURIComponent(userId)}/activity?${params.toString()}`), {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Unable to load user activity.');
  return result as HistoryResponse;
}

export function HistoryTotals({ summary }: { summary: HistorySummary | null }) {
  const metrics = [
    ['Lifetime Earned', summary?.lifetime_earned],
    ['This Week', summary?.this_week],
    ['This Month', summary?.this_month],
    ['Today', summary?.today],
    ['Earned Balance', summary?.earned_balance],
    ['Promotional Balance', summary?.promotional_balance],
  ] as const;
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
    {metrics.map(([label, amount]) => <div key={label} className="rounded-xl border border-cardLine bg-cardRaised p-3">
      <p className="text-[10px] font-medium text-muted">{label}</p>
      <p className={`mt-1 text-sm font-semibold ${label === 'Promotional Balance' ? 'text-brand-violet' : 'text-white'}`}>{amount === undefined ? 'No data' : `${formatFCX(Number(amount))} FCX`}</p>
    </div>)}
  </div>;
}

export function BalanceDetails({ user, summary }: { user: Profile; summary: HistorySummary | null }) {
  return <div className="space-y-3">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <GlassCard className="p-4"><p className="text-[10px] font-semibold uppercase tracking-widest text-brand-success">Earned Balance</p><p className="mt-2 text-xl font-semibold text-white">{formatFCX(user.earned_balance ?? 0)} FCX</p><p className="mt-1 text-xs text-muted">Withdrawable earned funds</p></GlassCard>
      <GlassCard className="p-4"><p className="text-[10px] font-semibold uppercase tracking-widest text-brand-violet">Promotional Balance</p><p className="mt-2 text-xl font-semibold text-white">{formatFCX(user.promotional_balance ?? 0)} FCX</p><p className="mt-1 text-xs text-muted">Promotional funds, shown separately</p></GlassCard>
    </div>
    <GlassCard className="p-4"><InfoRow label="Total Balance" value={`${formatFCX(summary?.total_balance ?? user.wallet_balance ?? 0)} FCX`} /><InfoRow label="Lifetime Earned" value={formatFCX(summary?.lifetime_earned ?? 0) + ' FCX'} /><InfoRow label="Lifetime Withdrawn" value={formatFCX(summary?.lifetime_withdrawn_fcx ?? 0) + ' FCX'} /><InfoRow label="Lifetime Received" value={summary?.lifetime_received === undefined ? 'No data' : `${formatFCX(summary.lifetime_received)} FCX`} /><InfoRow label="Lifetime Sent" value={summary?.lifetime_sent === undefined ? 'No data' : `${formatFCX(summary.lifetime_sent)} FCX`} /></GlassCard>
  </div>;
}

interface CryptoLedgerEntry {
  entry_id: string;
  created_at: string;
  asset: 'USDT' | 'USDC' | 'TON';
  entry_type: string;
  amount: number;
  status: string;
  reference_id: string | null;
  description: string | null;
}

interface CryptoLedgerResponse {
  balances: Record<'USDT' | 'USDC' | 'TON', number>;
  history: CryptoLedgerEntry[];
}

async function fetchAdminCryptoLedger(userId: string): Promise<CryptoLedgerResponse> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Admin session expired. Please sign in again.');
  const response = await fetch(apiUrl(`/api/admin/users/${encodeURIComponent(userId)}/crypto-ledger`), {
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Unable to load crypto activity.');
  return result as CryptoLedgerResponse;
}

export function CryptoBalanceDetails({ userId }: { userId: string }) {
  const [ledger, setLedger] = useState<CryptoLedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetchAdminCryptoLedger(userId)
      .then((result) => { if (active) setLedger(result); })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : 'Unable to load crypto activity.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId]);

  const currencies: Array<{ code: 'USDT' | 'USDC' | 'TON'; color: string }> = [
    { code: 'USDT', color: 'text-brand-violet' },
    { code: 'USDC', color: 'text-brand-violet' },
    { code: 'TON', color: 'text-brand-cyan' },
  ];

  return <div className="space-y-4">
    <div>
      <h3 className="text-sm font-bold text-white">Crypto balances</h3>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {currencies.map(({ code, color }) => <GlassCard key={code} className="p-4">
          <p className={`text-[10px] font-semibold uppercase tracking-widest ${color}`}>{code}</p>
          <p className="mt-2 break-all text-xl font-extrabold text-white">
            {loading ? 'Loading…' : formatCryptoAmount(ledger?.balances[code] ?? 0)}
          </p>
          <p className="mt-1 text-xs text-muted">Current wallet balance</p>
        </GlassCard>)}
      </div>
    </div>

    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-white">Crypto activity</h3>
        <span className="text-[10px] text-muted">Latest 500 events</span>
      </div>
      {error ? <p role="alert" className="rounded-lg border border-violetLine/20 bg-brand-violet/5 p-3 text-xs text-brand-violet">{error}</p>
        : loading ? <div className="h-20 animate-pulse rounded-xl bg-white/[0.04]" />
          : ledger?.history.length ? <div className="space-y-2">
            {ledger.history.map((entry) => <div key={`${entry.asset}-${entry.entry_id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-white">{entry.description || prettify(entry.entry_type)}</p>
                <p className="mt-1 truncate text-[10px] text-muted">{formatDateTime(entry.created_at)} · {entry.asset} · {entry.status}</p>
                {entry.reference_id && <p className="mt-1 truncate text-[10px] text-brand-cyan">Ref {entry.reference_id}</p>}
              </div>
              <p className={`text-right text-xs font-semibold ${Number(entry.amount) < 0 ? 'text-brand-violet' : 'text-white'}`}>
                {Number(entry.amount) > 0 ? '+' : ''}{formatCryptoAmount(Number(entry.amount))} {entry.asset}
              </p>
            </div>)}
          </div> : <p className="py-6 text-center text-sm text-muted">No crypto activity recorded.</p>}
    </div>
  </div>;
}

function formatCryptoAmount(amount: number) {
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 8 }).format(amount);
}

export function AdminUserHistoryPanel({ userId, mode }: { userId: string; mode: HistoryMode }) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [summary, setSummary] = useState<HistorySummary | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(0);
  const [activityType, setActivityType] = useState<ActivityType>('all');
  const [balanceType, setBalanceType] = useState<BalanceType>('all');
  const [status, setStatus] = useState<HistoryStatus>('all');
  const [dateRange, setDateRange] = useState<DateRange>('all');
  const [customSince, setCustomSince] = useState('');
  const [customUntil, setCustomUntil] = useState('');
  const [amountSort, setAmountSort] = useState<'newest' | 'highest' | 'lowest'>('newest');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selected, setSelected] = useState<HistoryRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(1); setDebouncedSearch(search.trim()); }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const params = new URLSearchParams({
    page: String(page), limit: '50', activity_type: mode === 'earnings' ? 'earnings' : activityType,
    balance_type: balanceType, status, amount_sort: amountSort,
  });
  if (debouncedSearch) params.set('search', debouncedSearch);
  if (dateRange !== 'all') {
    const now = new Date();
    if (dateRange === 'custom') {
      if (customSince) params.set('since', new Date(`${customSince}T00:00:00`).toISOString());
      if (customUntil) params.set('until', new Date(new Date(`${customUntil}T00:00:00`).getTime() + 86400000).toISOString());
    } else {
      const start = new Date(now);
      if (dateRange === 'today') start.setHours(0, 0, 0, 0);
      else start.setDate(start.getDate() - (dateRange === '7d' ? 7 : 30));
      params.set('since', start.toISOString());
    }
  }

  const queryKey = params.toString();
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await fetchAdminUserHistory(userId, new URLSearchParams(queryKey));
      setRows(result.rows ?? []);
      setSummary(result.summary ?? null);
      setTotal(Number(result.total ?? 0));
      setPages(Number(result.pages ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load user activity.');
    } finally {
      setLoading(false);
    }
  }, [queryKey, userId]);

  useEffect(() => { void load(); }, [load]);

  async function exportCsv() {
    const exportParams = new URLSearchParams(queryKey);
    exportParams.delete('page');
    exportParams.set('format', 'csv');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Admin session expired. Please sign in again.');
      const response = await fetch(apiUrl(`/api/admin/users/${encodeURIComponent(userId)}/activity?${exportParams.toString()}`), { headers: { Authorization: `Bearer ${session.access_token}` } });
      if (!response.ok) throw new Error('Unable to export user history.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `user-${userId}-history.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export user history.');
    }
  }

  const count = summary?.activity_counts ?? {};
  const sources = summary?.source_breakdown ?? {};
  const summaryRows = [
    ['All ledger events', count.transactions], ['Mining sessions', count.mining_sessions], ['Ads completed', count.ads],
    ['Tasks completed', count.tasks], ['Surveys', count.surveys], ['Offerwall activity', sources.offerwalls?.events],
    ['Shortlinks', sources.shortlinks?.events], ['Daily rewards', count.daily_rewards], ['Referrals', count.referrals],
    ['Leaderboard rewards', count.leaderboard], ['FaucetX Pay transfers', count.faucetx_pay], ['Withdrawals', count.withdrawals], ['Account/login activity', count.account_activity],
  ] as const;

  return <div className="space-y-4">
    {mode === 'activity' && <>
      <div><h3 className="text-sm font-bold text-white">Activity Summary</h3><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">{summaryRows.map(([label, value]) => <div key={label} className="rounded-lg border border-white/[0.07] bg-white/[0.025] px-3 py-2"><p className="text-[10px] text-muted">{label}</p><p className="mt-1 text-sm font-bold text-white">{value === undefined ? 'No data' : Number(value).toLocaleString()}</p></div>)}</div></div>
      <SourceBreakdown sources={sources} />
    </>}
    {mode === 'earnings' && <HistoryTotals summary={summary} />}
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <label className="relative min-w-[190px] flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search description, ID, reference…" className="h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] pl-9 pr-3 text-xs text-white outline-none focus:border-cardLine" aria-label="Search user activity" /></label>
      {mode !== 'earnings' && <select value={activityType} onChange={(event) => { setActivityType(event.target.value as ActivityType); setPage(1); }} className="h-10 rounded-lg border border-white/10 bg-cardRaised px-2 text-xs text-white" aria-label="Activity type">{activityOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}
      <select value={balanceType} onChange={(event) => { setBalanceType(event.target.value as BalanceType); setPage(1); }} className="h-10 rounded-lg border border-white/10 bg-cardRaised px-2 text-xs text-white" aria-label="Balance type"><option value="all">All balances</option><option value="earned">Earned</option><option value="promotional">Promotional</option></select>
      <select value={status} onChange={(event) => { setStatus(event.target.value as HistoryStatus); setPage(1); }} className="h-10 rounded-lg border border-white/10 bg-cardRaised px-2 text-xs text-white" aria-label="Status">{statusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <select value={dateRange} onChange={(event) => { setDateRange(event.target.value as DateRange); setPage(1); }} className="h-10 rounded-lg border border-white/10 bg-cardRaised px-2 text-xs text-white" aria-label="Date range"><option value="all">All dates</option><option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="custom">Custom range</option></select>
      <select value={amountSort} onChange={(event) => { setAmountSort(event.target.value as typeof amountSort); setPage(1); }} className="h-10 rounded-lg border border-white/10 bg-cardRaised px-2 text-xs text-white" aria-label="Sort amount"><option value="newest">Newest</option><option value="highest">Highest amount</option><option value="lowest">Lowest amount</option></select>
      <button onClick={exportCsv} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-bold text-white hover:bg-white/10" aria-label="Export filtered history as CSV"><Download className="h-4 w-4" />Export History</button>
    </div>
    {dateRange === 'custom' && <div className="flex flex-wrap gap-2"><label className="text-xs text-muted">From <input type="date" value={customSince} onChange={(event) => { setCustomSince(event.target.value); setPage(1); }} className="ml-2 rounded border border-white/10 bg-cardRaised px-2 py-1 text-white" /></label><label className="text-xs text-muted">To <input type="date" value={customUntil} onChange={(event) => { setCustomUntil(event.target.value); setPage(1); }} className="ml-2 rounded border border-white/10 bg-cardRaised px-2 py-1 text-white" /></label></div>}
    {error && <p role="alert" className="rounded-lg border border-violetLine/20 bg-brand-violet/5 p-3 text-xs text-brand-violet">{error}</p>}
    {loading ? <div className="space-y-2">{[0, 1, 2].map((item) => <div key={item} className="h-20 animate-pulse rounded-xl bg-white/[0.04]" />)}</div> : rows.length === 0 ? <p className="py-8 text-center text-sm text-muted">No matching records.</p> : <>
      <div className="space-y-2">
        {rows.map((row) => <button key={row.id} onClick={() => setSelected(row)} className="grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3 text-left hover:border-white/15 sm:grid-cols-[minmax(0,1.6fr)_auto_auto_auto] sm:items-center">
          <span className="min-w-0"><span className="block truncate text-xs font-bold text-white">{row.description || prettify(row.type)}</span><span className="mt-1 block truncate text-[10px] text-muted">{formatDateTime(row.created_at)} · {row.type}</span></span>
          <span className={`text-right text-xs font-semibold ${row.amount < 0 ? 'text-brand-violet' : 'text-white'}`}>{row.amount > 0 ? '+' : ''}{formatFCX(Number(row.amount))} FCX</span>
          <span className="text-right text-[9px] font-bold uppercase text-brand-cyan">{row.balance_type || 'No data'}</span>
          <span className="col-span-2 text-[10px] text-muted sm:col-span-1 sm:text-right">{row.ledger_status || 'unknown'}{row.reversals?.length ? ' · reversed' : ''}</span>
        </button>)}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-3 text-xs text-muted"><span>{total.toLocaleString()} records · page {page} of {Math.max(pages, 1)}</span><div className="flex gap-2"><button disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded border border-white/10 p-2 text-white disabled:opacity-30" aria-label="Previous activity page"><ChevronLeft className="h-4 w-4" /></button><button disabled={page >= pages || loading} onClick={() => setPage((value) => value + 1)} className="rounded border border-white/10 p-2 text-white disabled:opacity-30" aria-label="Next activity page"><ChevronRight className="h-4 w-4" /></button></div></div>
    </>}
    {selected && <TransactionDetails row={selected} onClose={() => setSelected(null)} />}
  </div>;
}

export function WithdrawalHistory({ details, summary }: { details: any; summary: HistorySummary | null }) {
  const rows = details?.withdrawals ?? [];
  return <div className="space-y-3"><HistoryTotals summary={summary} /><h3 className="text-sm font-bold text-white">FCX Withdrawals</h3>{rows.length ? rows.map((row: any) => <GlassCard key={row.id} className="space-y-1 p-3"><div className="flex justify-between gap-2"><strong className="text-sm text-white">{formatFCX(Number(row.amount_fcx ?? row.amount ?? 0))} FCX</strong><span className="text-xs text-muted">{row.status}</span></div><p className="text-xs text-muted">Submitted {formatDateTime(row.created_at)} · processed {formatDateTime(row.processed_at)}</p><p className="break-all text-[10px] text-muted">{row.destination ?? row.wallet_address ?? row.wallet_address_masked ?? 'Destination not available'} · Ref {row.reference ?? row.tx_hash ?? row.id}</p></GlassCard>) : <p className="py-5 text-center text-sm text-muted">No withdrawal records in the loaded detail set.</p>}</div>;
}

export function ReferralHistory({ details, summary }: { details: any; summary: HistorySummary | null }) {
  const rows = details?.referrals ?? [];
  const counts: Record<string, number> = { total: summary?.activity_counts?.referrals ?? rows.length, ...(summary?.referrals ?? {}) };
  return <div className="space-y-3"><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[['Total', counts.total ?? rows.length], ['Active', counts.active], ['Pending', counts.pending], ['Revoked', counts.revoked]].map(([label, value]) => <div key={String(label)} className="rounded-lg border border-white/[0.07] p-3"><p className="text-[10px] text-muted">{label}</p><p className="mt-1 font-bold text-white">{value === undefined ? 'No data' : value}</p></div>)}</div><h3 className="text-sm font-bold text-white">Referral Activity</h3>{rows.length ? rows.map((row: any) => <GlassCard key={row.id} className="flex items-center justify-between gap-3 p-3"><div className="min-w-0"><p className="truncate text-xs font-bold text-white">{row.referred_user_id ?? row.referred_id ?? row.id}</p><p className="text-[10px] text-muted">{formatDateTime(row.created_at)}</p></div><span className="text-xs uppercase text-muted">{row.status ?? 'unknown'}</span></GlassCard>) : <p className="py-5 text-center text-sm text-muted">No referral records in the loaded detail set.</p>}</div>;
}

export function SecurityDetails({ riskDetails, riskSignals }: { riskDetails: any; riskSignals: string[] }) {
  const flags = Array.isArray(riskDetails?.flags) ? riskDetails.flags : [];
  return <div className="space-y-3"><div className="rounded-xl border border-violetLine bg-brand-violet/15 p-3"><p className="text-xs font-semibold text-brand-violet">Signals for admin review only</p><p className="mt-1 text-xs leading-5 text-muted">Signals are not proof of abuse. IP address alone is not a basis for suspension.</p></div>{riskSignals.length || flags.length ? <div className="space-y-2">{riskSignals.map((signal, index) => <GlassCard key={`${signal}-${index}`} className="p-3 text-xs text-white">{signal}</GlassCard>)}{flags.map((flag: any) => <GlassCard key={flag.id} className="p-3"><p className="text-xs font-bold text-white">{flag.reason}</p><p className="mt-1 text-[10px] text-muted">{flag.severity} · {formatDateTime(flag.created_at)} · {flag.resolved ? 'resolved' : 'open'}</p></GlassCard>)}</div> : <p className="py-5 text-center text-sm text-muted">No security signals available.</p>}</div>;
}

function SourceBreakdown({ sources }: { sources: NonNullable<HistorySummary['source_breakdown']> }) {
  const labels: Record<string, string> = { mining: 'Mining', tasks: 'Tasks', surveys: 'Surveys', offerwalls: 'Offerwalls', shortlinks: 'Shortlinks', ads: 'Ads', daily_rewards: 'Daily rewards', referrals: 'Referrals', leaderboard: 'Leaderboard', other: 'Other' };
  return <div><h3 className="mb-2 text-sm font-bold text-white">Earning Source Breakdown</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{Object.entries(labels).map(([key, label]) => { const source = sources[key]; return <div key={key} className="rounded-lg border border-white/[0.07] bg-white/[0.025] p-3"><p className="text-xs font-bold text-white">{label}</p><p className="mt-1 text-[10px] text-muted">{source?.events ?? 0} events</p><p className="text-xs font-extrabold text-white">{formatFCX(Number(source?.earned ?? 0))} FCX</p></div>; })}</div></div>;
}

function TransactionDetails({ row, onClose }: { row: HistoryRow; onClose: () => void }) {
  const metadata = row.metadata ?? {};
  const detailRows: Array<[string, unknown]> = [
    ['Transaction ID', row.id], ['User ID', row.user_id], ['Date/time', formatDateTime(row.created_at)],
    ['Source', row.type], ['Description', row.description], ['Amount', `${row.amount > 0 ? '+' : ''}${formatFCX(Number(row.amount))} FCX`],
    ['Balance type', row.balance_type], ['Status', row.ledger_status], ['Provider', metadata.provider],
    ['Provider transaction ID', metadata.provider_transaction_id ?? metadata.transaction_id],
    ['Related task/survey/activity ID', metadata.task_id ?? metadata.survey_id ?? metadata.activity_id ?? row.reference_id],
    ['Original transaction ID', row.related_original?.id],
    ['Reference ID', row.reference_id], ['Updated at', formatDateTime(row.updated_at)],
  ];
  return <Modal open onClose={onClose}><div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-cardLine bg-card p-4 sm:p-5"><div className="mb-4 flex items-center justify-between"><h3 className="text-base font-semibold text-white">Transaction Details</h3><button onClick={onClose} className="rounded-lg p-2 text-muted hover:bg-cardRaised" aria-label="Close transaction details"><X className="h-4 w-4" /></button></div><div className="space-y-2">{detailRows.map(([label, value]) => <InfoRow key={label} label={label} value={value === null || value === undefined || value === '' ? 'No data' : String(value)} />)}</div>{row.reversals?.length ? <div className="mt-4 rounded-xl border border-violetLine/20 bg-brand-violet/5 p-3"><p className="text-xs font-semibold uppercase text-brand-violet">Reversed</p><p className="mt-1 text-xs text-white">Original reward: {row.amount > 0 ? '+' : ''}{formatFCX(Number(row.amount))} FCX</p>{row.reversals.map((reversal) => <p key={reversal.id} className="mt-1 break-all text-xs text-muted">Reversal -{formatFCX(Math.abs(Number(reversal.amount)))} FCX · {reversal.id} · {formatDateTime(reversal.created_at)}</p>)}</div> : null}<details className="mt-4 rounded-xl border border-cardLine p-3"><summary className="cursor-pointer text-xs font-semibold text-white">Sanitized Metadata</summary><pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all text-[10px] text-muted">{JSON.stringify(metadata, null, 2)}</pre></details></div></Modal>;
}

export function InfoRow({ label, value }: { label: string; value: string }) {
  return <div className="flex items-start justify-between gap-3 border-b border-white/[0.05] py-2 text-xs last:border-0"><span className="text-muted">{label}</span><span className="max-w-[65%] break-all text-right font-semibold text-white">{value}</span></div>;
}

export function formatAdminDate(value: unknown) {
  return formatDateTime(value);
}

function formatDateTime(value: unknown) {
  if (!value || typeof value !== 'string') return 'No data';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'No data' : date.toLocaleString();
}

export function MetricCard({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3"><p className="text-[10px] font-semibold text-muted">{label}</p><p className="mt-1 text-sm font-extrabold text-white">{value}</p></div>;
}

function prettify(value: string) {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const activityOptions: Array<[ActivityType, string]> = [
  ['all', 'All activity'], ['mining', 'Mining'], ['ads', 'Ads'], ['tasks', 'Tasks'], ['surveys', 'Surveys'],
  ['offerwalls', 'Offerwalls'], ['shortlinks', 'Shortlinks'], ['daily_rewards', 'Daily rewards'], ['streaks', 'Streaks'],
  ['referrals', 'Referrals'], ['faucetx_pay', 'FaucetX Pay'], ['leaderboard', 'Leaderboard'], ['withdrawals', 'Withdrawals'], ['account_activity', 'Account Activity'],
];
const statusOptions: Array<[HistoryStatus, string]> = [
  ['all', 'All statuses'], ['completed', 'Completed'], ['pending', 'Pending'], ['failed', 'Failed'],
  ['rejected', 'Rejected'], ['reversed', 'Reversed'], ['cancelled', 'Cancelled'],
];
