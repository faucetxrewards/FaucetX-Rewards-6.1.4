import { useEffect, useState, useCallback } from 'react';
import {
  Search, RefreshCw, TrendingUp, Users, Activity,
  Zap, Lock, AlertTriangle, MoreVertical, X,
  Ban, Unlock, ChevronLeft, ChevronRight, Download, ExternalLink, Minus, RotateCcw,
} from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import { formatFCX, timeAgo } from '../../lib/format';
import { haptic, hapticNotify } from '../../lib/telegram';
import { GlassCard, Badge, EmptyState, StatCard } from '../ui';
import { SkeletonList } from '../ui/Skeleton';
import { showToast, Modal } from '../ui/Toast';
import { FCXAmount } from '../FCXAmount';
import { getDetailedUserProfile, getRiskSignals, getUserRisk, getUserActivityOverTime } from '../../lib/admin';
import { apiUrl } from '../../lib/apiBase';
import type { Profile } from '../../lib/types';
import { AdminUserHistoryPanel, BalanceDetails, CryptoBalanceDetails, fetchAdminUserHistory, formatAdminDate, HistoryTotals, InfoRow, MetricCard, ReferralHistory, SecurityDetails, WithdrawalHistory } from './AdminUserHistory';

type FilterType = 'all' | 'active' | 'inactive' | 'new_today' | 'suspended' | 'suspicious' | 'verified' | 'unverified' | 'has_earned' | 'has_promotional' | 'zero_balance' | 'has_referrals' | 'withdrawal_cooldown' | 'level_0' | 'level_1' | 'level_2' | 'level_3' | 'level_4' | 'level_5';
type SortType = 'newest' | 'oldest' | 'last_active' | 'earned' | 'promotional' | 'total_balance' | 'referrals' | 'earned_total' | 'withdrawals';
type PeriodType = '24h' | '7d' | '30d';

export function AdminUsersPanel() {
  const { isAdmin, adminRole } = useAuth();
  const canManageBalances = ['admin', 'super_admin', 'finance'].includes(adminRole ?? '');
  const canResetProgress = ['admin', 'super_admin'].includes(adminRole ?? '');
  const [stats, setStats] = useState<any>(null);
  const [users, setUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterType>('all');
  const [sort, setSort] = useState<SortType>('newest');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalUsers, setTotalUsers] = useState(0);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<Profile | null>(null);
  const [activityPeriod, setActivityPeriod] = useState<PeriodType>('7d');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setDebouncedSearch(search.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) throw new Error('Admin session expired. Please sign in again.');
      const params = new URLSearchParams({ page: String(page), limit: String(pageSize), search: debouncedSearch, filter, sort });
      const response = await fetch(apiUrl(`/api/admin/users?${params.toString()}`), {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Unable to load users.');
      setUsers((result.users ?? []) as Profile[]);
      setTotalUsers(Number(result.total ?? 0));
      if (result.stats) {
        setStats({
          total_users: Number(result.stats.total_users ?? 0),
          active_now: Number(result.stats.active_now ?? 0),
          active_24h: Number(result.stats.daily_active ?? 0),
          active_7d: Number(result.stats.weekly_active ?? 0),
          active_30d: Number(result.stats.monthly_active ?? 0),
          new_users: Number(result.stats.new_users_today ?? 0),
          verified_users: Number(result.stats.verified ?? 0),
          suspended_users: Number(result.stats.suspended ?? 0),
          suspicious_users: Number(result.stats.suspicious ?? 0),
          total_fcx_held: Number(result.stats.earned_balance_total ?? 0) + Number(result.stats.promotional_balance_total ?? 0),
          total_fcx_earned: 0,
          total_usd_balance: 0,
          pending_fcx_rewards: 0,
        });
      }
    } catch (err) {
      console.error('Failed to load users:', err);
      showToast('error', 'Unable to load user data.', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, filter, page, pageSize, sort]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  if (!isAdmin) return <EmptyState icon={<Lock className="w-8 h-8" />} title="Access Denied" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold text-white">Users</h2>
          <p className="mt-1 text-sm text-muted">Manage users, balances, activity, referrals, withdrawals and account status.</p>
        </div>
        <button onClick={() => loadUsers()} aria-label="Refresh users" className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 text-sm font-bold text-white hover:bg-white/10">
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>
      {/* Statistics Section */}
      {stats && (
        <div className="space-y-3">
          <h3 className="text-xs uppercase tracking-widest font-bold text-muted">Key Metrics</h3>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            <StatCard
              icon={<Users className="w-4 h-4" />}
              label="Total Users"
              value={stats.total_users.toString()}
              color="fcx"
            />
            <StatCard
              icon={<Zap className="w-4 h-4" />}
              label="Active Now"
              value={stats.active_now.toString()}
              color="accent"
            />
            <StatCard
              icon={<Activity className="w-4 h-4" />}
              label="Weekly Active"
              value={stats.active_7d.toString()}
              color="success"
            />
            <StatCard
              icon={<TrendingUp className="w-4 h-4" />}
              label="New Users Today"
              value={stats.new_users.toString()}
              color="warning"
            />
            <StatCard
              icon={<Activity className="w-4 h-4" />}
              label="Daily Active"
              value={stats.active_24h.toString()}
              color="accent"
            />
            <StatCard
              icon={<Activity className="w-4 h-4" />}
              label="Monthly Active"
              value={stats.active_30d.toString()}
              color="success"
            />
            <StatCard
              icon={<AlertTriangle className="w-4 h-4" />}
              label="Suspicious"
              value={stats.suspicious_users.toString()}
              color="warning"
            />
            <StatCard
              icon={<Ban className="w-4 h-4" />}
              label="Suspended"
              value={stats.suspended_users.toString()}
              color="error"
            />
          </div>
        </div>
      )}

      <ActivityOverview period={activityPeriod} onPeriodChange={setActivityPeriod} />

      {/* Search & Filter Section */}
      <div className="space-y-3">
        <div className="flex gap-2">
          <div className="flex-1 relative">
            <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, username, or Telegram ID…"
              className="w-full pl-9 pr-4 py-2.5 rounded-lg bg-white/5 border border-white/10 focus:border-cardLine outline-none text-white text-sm font-medium"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
          <select value={filter} onChange={(event) => { setFilter(event.target.value as FilterType); setPage(1); }} className="rounded-lg border border-cardLine bg-card px-3 py-2 text-sm font-medium text-white outline-none">
            <option value="all">All users</option>
            <option value="active">Active</option><option value="inactive">Inactive</option>
            <option value="suspended">Suspended</option><option value="suspicious">Suspicious</option>
            <option value="verified">Verified</option><option value="unverified">Unverified</option>
            <option value="has_earned">Has earned balance</option><option value="has_promotional">Has promotional balance</option>
            <option value="zero_balance">Zero balance</option><option value="has_referrals">Has referrals</option>
            <option value="withdrawal_cooldown">Withdrawal cooldown active</option><option value="new_today">New today</option>
            <option value="level_0">Withdrawal level 0</option><option value="level_1">Withdrawal level 1</option>
            <option value="level_2">Withdrawal level 2</option><option value="level_3">Withdrawal level 3</option>
            <option value="level_4">Withdrawal level 4</option><option value="level_5">Withdrawal level 5</option>
          </select>
          <select value={sort} onChange={(event) => { setSort(event.target.value as SortType); setPage(1); }} className="rounded-lg border border-cardLine bg-card px-3 py-2 text-sm font-medium text-white outline-none">
            <option value="newest">Newest users</option><option value="oldest">Oldest users</option>
            <option value="last_active">Last active</option><option value="earned">Highest earned balance</option>
            <option value="promotional">Highest promotional balance</option><option value="total_balance">Highest total balance</option>
            <option value="referrals">Most referrals</option><option value="earned_total">Most FCX earned</option>
            <option value="withdrawals">Most withdrawals</option>
          </select>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-2">
          {(['all', 'active', 'inactive', 'suspended', 'suspicious', 'verified', 'has_earned', 'has_promotional', 'has_referrals'] as FilterType[]).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                filter === f
                  ? 'bg-btn text-white'
                  : 'bg-white/5 border border-white/10 text-muted hover:bg-white/10'
              }`}
            >
              {f === 'all' && 'All'}
              {f === 'active' && 'Active'}
              {f === 'inactive' && 'Inactive'}
              {f === 'suspended' && 'Suspended'}
              {f === 'suspicious' && 'Suspicious'}
              {f === 'verified' && 'Verified'}
              {f === 'has_earned' && 'Earned balance'}
              {f === 'has_promotional' && 'Promo balance'}
              {f === 'has_referrals' && 'Referrals'}
            </button>
          ))}
        </div>
      </div>

      {/* User List */}
      {loading ? (
        <SkeletonList count={5} />
      ) : users.length === 0 ? (
        <EmptyState icon={<Users className="w-8 h-8" />} title="No Users Found" />
      ) : (
        <div className="space-y-2">
          {users.map((user) => (
            <GlassCard
              key={user.id}
              className="p-3 cursor-pointer hover:bg-white/10 transition-colors active:scale-98"
              onClick={() => {
                haptic('light');
                setSelectedUser(user);
              }}
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-btn text-sm font-semibold text-white">
                  {(user.first_name?.[0] || user.username?.[0] || '?').toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-white text-sm truncate">
                    {user.first_name || user.username || 'Unknown User'}
                  </p>
                  <p className="text-xs text-muted">@{user.username || 'unknown'}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <p className="text-[10px] text-muted">Earned <span className="text-white">{formatFCX(user.earned_balance ?? 0)} FCX</span></p>
                    <p className="text-[10px] text-muted">Promo <span className="text-white">{formatFCX(user.promotional_balance ?? 0)} FCX</span></p>
                    <p className="text-[10px] text-muted">
                      {user.is_banned ? 'Suspended' : user.last_active_at && new Date(user.last_active_at).getTime() > Date.now() - 24 * 60 * 60 * 1000 ? 'Active' : 'Inactive'}
                    </p>
                  </div>
                  <div className="hidden text-right sm:block">
                    <p className="text-[10px] text-muted">Lv. {user.withdrawal_level ?? 0}</p>
                    <p className="text-[10px] text-muted">{user.referral_count ?? 0} referrals</p>
                  </div>
                  <MoreVertical className="h-4 w-4 text-muted" />
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-3 border-t border-white/10 pt-4 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <span>{totalUsers.toLocaleString()} users · page {page}</span>
        <div className="flex items-center gap-2">
          <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="rounded-lg border border-cardLine bg-card px-2 py-1.5 text-white outline-none">
            <option value={25}>25 / page</option><option value={50}>50 / page</option><option value={100}>100 / page</option>
          </select>
          <button disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)} className="rounded-lg border border-white/10 p-2 text-white disabled:opacity-30" aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
          <button disabled={page * pageSize >= totalUsers || loading} onClick={() => setPage((current) => current + 1)} className="rounded-lg border border-white/10 p-2 text-white disabled:opacity-30" aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>

      {/* User Detail Modal */}
      {selectedUser && (
        <UserDetailModal user={selectedUser} canManageBalances={canManageBalances} canResetProgress={canResetProgress} onClose={() => setSelectedUser(null)} onRefresh={loadUsers} />
      )}
    </div>
  );
}

function ActivityOverview({
  period,
  onPeriodChange,
}: {
  period: PeriodType;
  onPeriodChange: (period: PeriodType) => void;
}) {
  const [points, setPoints] = useState<any[]>([]);

  useEffect(() => {
    const days = period === '24h' ? 1 : period === '7d' ? 7 : 30;
    getUserActivityOverTime(days).then(setPoints).catch((err) => console.error('Failed to load activity chart:', err));
  }, [period]);

  const max = Math.max(1, ...points.map((point) => point.tasks + point.ads + point.transactions));

  return (
    <GlassCard className="p-4">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <p className="text-xs uppercase tracking-widest font-bold text-muted">Activity analytics</p>
          <p className="text-sm text-white font-bold mt-1">User activity over time</p>
        </div>
        <div className="flex gap-1">
          {(['24h', '7d', '30d'] as PeriodType[]).map((value) => (
            <button key={value} onClick={() => onPeriodChange(value)} className={`px-2.5 py-1.5 rounded-md text-[11px] font-bold ${period === value ? 'bg-btn text-white' : 'bg-white/5 text-muted'}`}>
              {value}
            </button>
          ))}
        </div>
      </div>
      <div className="h-28 flex items-end gap-1 border-b border-white/10">
        {points.map((point) => {
          const total = point.tasks + point.ads + point.transactions;
          return <div key={point.date} title={`${point.date}: ${total} events`} className="flex-1 min-w-[3px] bg-btn rounded-t-sm" style={{ height: `${Math.max(4, (total / max) * 100)}%` }} />;
        })}
      </div>
      <div className="flex justify-between text-[10px] text-muted mt-2">
        <span>{points[0]?.date ?? 'No activity'}</span>
        <span>{points[points.length - 1]?.date ?? ''}</span>
      </div>
    </GlassCard>
  );
}

// ─── User Detail Modal ─────────────────────────────────────────────────────────

function UserDetailModal({
  user: initialUser,
  canManageBalances,
  canResetProgress,
  onClose,
  onRefresh,
}: {
  user: Profile;
  canManageBalances: boolean;
  canResetProgress: boolean;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const [user, setUser] = useState(initialUser);
  const [details, setDetails] = useState<any>(null);
  const [activitySummary, setActivitySummary] = useState<any>(null);
  const [activityChart, setActivityChart] = useState<any[]>([]);
  const [riskSignals, setRiskSignals] = useState<string[]>([]);
  const [riskDetails, setRiskDetails] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustBalanceType, setAdjustBalanceType] = useState<'earned' | 'promotional'>('promotional');
  const [deductAsset, setDeductAsset] = useState<'fcx_earned' | 'fcx_promotional' | 'USDT' | 'USDC' | 'TON'>('fcx_earned');
  const [deductAmount, setDeductAmount] = useState('');
  const [deductReason, setDeductReason] = useState('');
  const [deducting, setDeducting] = useState(false);
  const [resetReason, setResetReason] = useState('');
  const [resetting, setResetting] = useState(false);
  const [note, setNote] = useState('');
  const [tab, setTab] = useState<'overview' | 'balances' | 'crypto' | 'activity' | 'earnings' | 'transactions' | 'withdrawals' | 'referrals' | 'security' | 'disputes'>('overview');
  const [activityPeriod, setActivityPeriod] = useState<'24h' | '7d' | '30d'>('7d');

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const [detailsRes, activityRes, riskRes, riskDetailsRes, chartRes] = await Promise.all([
          getDetailedUserProfile(user.id),
          fetchAdminUserHistory(user.id, new URLSearchParams({ page: '1', limit: '50' })),
          getRiskSignals(user.id),
          getUserRisk(user.id),
          getUserActivityOverTime(7),
        ]);
        setDetails(detailsRes);
        setActivitySummary(activityRes.summary);
        setRiskSignals(riskRes);
        setRiskDetails(riskDetailsRes);
        setActivityChart(chartRes);
      } catch (err) {
        console.error('Failed to load user details:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [user.id]);

  const handleSuspendUser = async () => {
    const reason = window.prompt(`${user.is_banned ? 'Reason for unsuspending' : 'Reason for suspending'} this user:`)?.trim();
    if (!reason) return;
    if (!confirm(`Are you sure you want to ${user.is_banned ? 'unsuspend' : 'suspend'} this user?`)) return;
    try {
      const { data, error } = await supabase.rpc('admin_set_user_status', { p_user_id: user.id, p_suspended: !user.is_banned, p_reason: reason });
      if (error) throw error;
      setUser({ ...user, is_banned: Boolean(data?.is_banned) });
      showToast('success', user.is_banned ? 'User unsuspended' : 'User suspended', '');
      hapticNotify('success');
      onRefresh();
    } catch (err) {
      showToast('error', 'Action failed', err instanceof Error ? err.message : 'Please try again.');
      hapticNotify('error');
    }
  };

  const handleAdjustBalance = async () => {
    const amount = Number(adjustAmount);
    if (!Number.isFinite(amount) || amount === 0 || !adjustReason.trim()) {
      showToast('error', 'Amount and reason are required', '');
      return;
    }
    if (!confirm(`Confirm ${amount > 0 ? 'credit' : 'debit'} of ${Math.abs(amount)} FCX?`)) return;
    const { error } = await supabase.rpc('admin_adjust_user_balance', {
      p_user_id: user.id,
      p_amount: amount,
      p_reason: adjustReason.trim(),
      p_balance_type: adjustBalanceType,
    });
    if (error) {
      showToast('error', 'Balance adjustment failed', error.message);
      return;
    }
    setAdjustAmount('');
    setAdjustReason('');
    showToast('success', 'Ledger adjustment recorded', '');
  };

  const handleDeductBalance = async () => {
    if (!canManageBalances) return;
    const amount = Number(deductAmount);
    const reason = deductReason.trim();
    if (!Number.isFinite(amount) || amount <= 0 || !reason) {
      showToast('error', 'A positive amount and reason are required', '');
      return;
    }

    const isFcx = deductAsset.startsWith('fcx_');
    const balanceType = deductAsset === 'fcx_earned' ? 'earned' : 'promotional';
    const assetLabel = isFcx ? `${balanceType} FCX` : deductAsset;
    if (!confirm(`Deduct ${amount} ${assetLabel} from this user? This cannot be undone.`)) return;

    setDeducting(true);
    try {
      const { data, error } = isFcx
        ? await supabase.rpc('admin_adjust_user_balance', {
          p_user_id: user.id,
          p_amount: -amount,
          p_reason: reason,
          p_balance_type: balanceType,
        })
        : await supabase.rpc('admin_deduct_crypto_balance', {
          p_user_id: user.id,
          p_currency: deductAsset,
          p_amount: amount,
          p_reason: reason,
        });

      if (error) throw error;
      if (isFcx) {
        const balanceAfter = Number(data?.balance_after ?? 0);
        const walletAfter = Number(data?.wallet_balance_after ?? 0);
        setUser((current) => ({
          ...current,
          wallet_balance: walletAfter,
          earned_balance: balanceType === 'earned' ? balanceAfter : current.earned_balance,
          promotional_balance: balanceType === 'promotional' ? balanceAfter : current.promotional_balance,
        }));
        setActivitySummary((current: any) => ({
          ...current,
          total_balance: walletAfter,
          earned_balance: balanceType === 'earned' ? balanceAfter : current?.earned_balance,
          promotional_balance: balanceType === 'promotional' ? balanceAfter : current?.promotional_balance,
        }));
      }
      setDeductAmount('');
      setDeductReason('');
      showToast('success', `${assetLabel} deducted`, 'The action was recorded in the user ledger.');
      onRefresh();
    } catch (err) {
      showToast('error', 'Balance deduction failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setDeducting(false);
    }
  };

  const handleResetProgress = async () => {
    if (!canResetProgress) return;
    const reason = resetReason.trim();
    if (!reason) {
      showToast('error', 'A reset reason is required', '');
      return;
    }
    const confirmed = confirm(
      'Reset this user’s progress counters? Mining level and power will also reset unless the user has an unclaimed mining session. FCX and crypto balances, transaction history, task history, referral relationships, and withdrawals will be preserved.'
    );
    if (!confirmed) return;

    setResetting(true);
    try {
      const { data, error } = await supabase.rpc('admin_reset_user_progress', {
        p_user_id: user.id,
        p_reason: reason,
      });
      if (error) throw error;

      const miningResetDeferred = Array.isArray(data?.deferred_fields) && data.deferred_fields.includes('mining_level');
      setUser((current) => ({
        ...current,
        mining_level: miningResetDeferred ? current.mining_level : 1,
        mining_power: miningResetDeferred ? current.mining_power : 1,
        total_mines: 0,
        total_ads_watched: 0,
        total_tasks_done: 0,
        referral_count: 0,
        streak_days: 0,
        last_bonus_date: null,
      }));
      setResetReason('');
      showToast(
        'success',
        'User progress reset',
        miningResetDeferred
          ? 'Counters reset. Mining level and power were preserved until the unclaimed session is resolved. Balances and history were preserved.'
          : 'Balances and financial history were preserved.'
      );
      onRefresh();
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
        ? err.message
        : 'Please try again.';
      showToast('error', 'Progress reset failed', message);
    } finally {
      setResetting(false);
    }
  };

  const handleAddNote = async () => {
    if (!note.trim()) return;
    const { error } = await supabase.rpc('admin_add_user_note', { p_user_id: user.id, p_note: note.trim() });
    if (error) showToast('error', 'Could not add note', error.message);
    else { setNote(''); showToast('success', 'Admin note added', ''); }
  };

  return (
    <Modal open={true} onClose={onClose}>
      <div className="max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-card border border-cardLine bg-card">
        {/* Header */}
        <div className="sticky top-0 flex items-center justify-between border-b border-cardLine bg-card p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full bg-btn font-semibold text-white">
              {user.photo_url ? <img src={user.photo_url} alt="User avatar" className="h-full w-full object-cover" /> : (user.first_name?.[0] || user.username?.[0] || '?').toUpperCase()}
            </div>
            <div>
              <p className="font-bold text-white">{user.first_name || user.username || 'Unknown'}</p>
              <p className="text-xs text-muted">@{user.username || 'no username'} · ID: {user.telegram_id}</p>
            </div>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg bg-white/5 flex items-center justify-center text-muted hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-5">
          {/* Tabs */}
          <div className="flex gap-1 overflow-x-auto border-b border-white/10" role="tablist" aria-label="User details">
            {(['overview', 'balances', 'crypto', 'activity', 'earnings', 'transactions', 'withdrawals', 'referrals', 'security', 'disputes'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                role="tab"
                aria-selected={tab === t}
                className={`px-3 py-2 text-xs font-bold rounded-t-lg transition-colors ${
                  tab === t
                    ? 'bg-btn text-white'
                    : 'text-muted hover:text-white'
                }`}
              >
                {t === 'overview' && 'Overview'}
                {t === 'balances' && 'Balances'}
                {t === 'crypto' && 'Crypto'}
                {t === 'activity' && 'Activity'}
                {t === 'earnings' && 'Earning History'}
                {t === 'transactions' && 'Transactions'}
                {t === 'withdrawals' && 'Withdrawals'}
                {t === 'referrals' && 'Referrals'}
                {t === 'security' && 'Security'}
                {t === 'disputes' && 'Disputes'}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          {loading ? (
            <SkeletonList count={3} />
          ) : (
            <>
              {tab === 'overview' && (
                <div className="space-y-4">
                  <HistoryTotals summary={activitySummary} />
                  <GlassCard className="p-4">
                    <p className="text-xs uppercase tracking-widest font-bold text-muted mb-3">Account Information</p>
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted">Telegram ID:</span>
                        <span className="text-white font-bold">{user.telegram_id}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted">Username:</span>
                        <span className="text-white font-bold">@{user.username || 'N/A'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted">Joined:</span>
                        <span className="text-white font-bold">{user.created_at ? new Date(user.created_at).toLocaleDateString() : 'N/A'}</span>
                      </div>
                      <InfoRow label="Account Status" value={user.is_banned ? 'Suspended' : 'Active'} />
                      <InfoRow label="Last Active" value={formatAdminDate(activitySummary?.last_active_at)} />
                      <InfoRow label="Last Activity" value={formatAdminDate(activitySummary?.last_activity_at)} />
                      <InfoRow label="Last Earning" value={formatAdminDate(activitySummary?.last_earning_at)} />
                      <InfoRow label="Last Withdrawal" value={formatAdminDate(activitySummary?.last_withdrawal_at)} />
                      <InfoRow label="Last Login / Session" value={formatAdminDate(activitySummary?.last_login_at)} />
                      <div className="flex justify-between">
                        <span className="text-muted">Mining Level:</span>
                        <span className="text-white font-bold">Lv. {user.mining_level}</span>
                      </div>
                    </div>
                  </GlassCard>

                  <div className="grid grid-cols-2 gap-3">
                    <MetricCard label="Lifetime Earned" value={formatFCX(Number(activitySummary?.lifetime_earned ?? 0)) + ' FCX'} />
                    <MetricCard label="Lifetime Withdrawn" value={formatFCX(Number(activitySummary?.lifetime_withdrawn_fcx ?? 0)) + ' FCX'} />
                    <MetricCard label="Lifetime Received" value={activitySummary?.lifetime_received === undefined ? 'No data' : `${formatFCX(Number(activitySummary.lifetime_received))} FCX`} />
                    <MetricCard label="Lifetime Sent" value={activitySummary?.lifetime_sent === undefined ? 'No data' : `${formatFCX(Number(activitySummary.lifetime_sent))} FCX`} />
                  </div>

                  <GlassCard className="p-4">
                    <p className="text-xs uppercase tracking-widest font-bold text-muted mb-3">Admin Actions</p>
                    <div className="space-y-2">
                      <button
                        onClick={handleSuspendUser}
                        className={`w-full py-2 rounded-lg font-bold text-sm transition-colors ${
                          user.is_banned
                            ? 'bg-brand-success/20 text-brand-success hover:bg-brand-success/30'
                            : 'bg-brand-violet/20 text-brand-violet hover:bg-brand-violet/30'
                        }`}
                      >
                        {user.is_banned ? <Unlock className="w-4 h-4 inline mr-2" /> : <Ban className="w-4 h-4 inline mr-2" />}
                        {user.is_banned ? 'Unsuspend User' : 'Suspend User'}
                      </button>
                      {canManageBalances && <>
                        <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 pt-2">
                          <input value={adjustAmount} onChange={(event) => setAdjustAmount(event.target.value)} type="number" placeholder="+/- FCX" className="min-w-0 rounded-lg bg-white/5 border border-white/10 px-2 py-2 text-xs text-white outline-none" />
                          <input value={adjustReason} onChange={(event) => setAdjustReason(event.target.value)} placeholder="Adjustment reason" className="min-w-0 rounded-lg bg-white/5 border border-white/10 px-2 py-2 text-xs text-white outline-none" />
                          <select value={adjustBalanceType} onChange={(event) => setAdjustBalanceType(event.target.value as 'earned' | 'promotional')} className="min-w-0 rounded-lg bg-white/5 border border-white/10 px-2 py-2 text-xs text-white outline-none">
                            <option value="promotional">Promotional</option>
                            <option value="earned">Earned</option>
                          </select>
                          <button onClick={handleAdjustBalance} className="px-3 rounded-lg bg-brand-violet/15 text-brand-violet text-xs font-bold">Adjust</button>
                        </div>
                        <div className="space-y-2 border-t border-white/10 pt-3">
                          <p className="text-xs font-bold text-white">Deduct user balance</p>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1.5fr_auto]">
                            <select value={deductAsset} onChange={(event) => setDeductAsset(event.target.value as typeof deductAsset)} className="min-w-0 rounded-lg border border-cardLine bg-card px-2 py-2 text-xs text-white outline-none" aria-label="Balance to deduct">
                              <option value="fcx_earned">Earned FCX</option>
                              <option value="fcx_promotional">Promotional FCX</option>
                              <option value="USDT">USDT</option>
                              <option value="USDC">USDC</option>
                              <option value="TON">TON</option>
                            </select>
                            <input value={deductAmount} onChange={(event) => setDeductAmount(event.target.value)} type="number" min="0" step="any" placeholder="Amount" className="min-w-0 rounded-lg border border-white/10 bg-white/5 px-2 py-2 text-xs text-white outline-none" aria-label="Deduction amount" />
                            <input value={deductReason} onChange={(event) => setDeductReason(event.target.value)} maxLength={200} placeholder="Required reason" className="min-w-0 rounded-lg border border-white/10 bg-white/5 px-2 py-2 text-xs text-white outline-none" aria-label="Deduction reason" />
                            <button onClick={handleDeductBalance} disabled={deducting} className="inline-flex items-center justify-center gap-1 rounded-lg bg-brand-violet/10 px-3 py-2 text-xs font-semibold text-brand-violet hover:bg-brand-violet/15 disabled:cursor-not-allowed disabled:opacity-50">
                              <Minus className="h-3.5 w-3.5" />{deducting ? 'Processing…' : 'Deduct'}
                            </button>
                          </div>
                          <p className="text-[10px] text-muted">Requires a reason. Deductions cannot exceed the selected balance.</p>
                        </div>
                      </>}
                      <div className="flex gap-2 pt-1">
                        <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add admin note" className="flex-1 min-w-0 rounded-lg bg-white/5 border border-white/10 px-2 py-2 text-xs text-white outline-none" />
                        <button onClick={handleAddNote} className="px-3 rounded-lg bg-white/10 text-white text-xs font-bold">Save note</button>
                      </div>
                      {canResetProgress && <div className="space-y-2 border-t border-white/10 pt-3">
                        <div className="flex items-start gap-2">
                          <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-brand-violet" />
                          <div>
                            <p className="text-xs font-bold text-white">Reset gameplay progress</p>
                            <p className="mt-1 text-[10px] leading-4 text-muted">Resets mining level, streak, and progress counters. Balances, financial ledgers, task/mining history, referrals, and withdrawals stay unchanged.</p>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
                          <input value={resetReason} onChange={(event) => setResetReason(event.target.value)} maxLength={200} placeholder="Required reset reason" className="min-w-0 rounded-lg border border-white/10 bg-white/5 px-2 py-2 text-xs text-white outline-none" aria-label="Progress reset reason" />
                          <button onClick={handleResetProgress} disabled={resetting} className="inline-flex items-center justify-center gap-1 rounded-lg border border-violetLine bg-brand-violet/15 px-3 py-2 text-xs font-semibold text-brand-violet hover:bg-brand-violet/15 disabled:cursor-not-allowed disabled:opacity-50">
                            <RotateCcw className="h-3.5 w-3.5" />{resetting ? 'Resetting…' : 'Reset progress'}
                          </button>
                        </div>
                      </div>}
                    </div>
                  </GlassCard>
                </div>
              )}

              {tab === 'balances' && <BalanceDetails user={user} summary={activitySummary} />}
              {tab === 'crypto' && <CryptoBalanceDetails userId={user.id} />}
              {tab === 'activity' && <AdminUserHistoryPanel userId={user.id} mode="activity" />}
              {tab === 'earnings' && <AdminUserHistoryPanel userId={user.id} mode="earnings" />}
              {tab === 'transactions' && <AdminUserHistoryPanel userId={user.id} mode="transactions" />}
              {tab === 'withdrawals' && <WithdrawalHistory details={details} summary={activitySummary} />}
              {tab === 'referrals' && <ReferralHistory details={details} summary={activitySummary} />}
              {tab === 'security' && <SecurityDetails riskDetails={riskDetails} riskSignals={riskSignals} />}

              {tab === 'disputes' && (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {details?.disputes?.length === 0 ? (
                    <p className="text-sm text-muted text-center py-4">No disputes</p>
                  ) : (
                    details?.disputes?.map((dispute: any) => (
                      <div key={dispute.id} className="text-xs bg-white/5 rounded-lg p-3 border border-white/10">
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-bold text-white capitalize">{dispute.status}</span>
                          <span className="text-muted">{timeAgo(dispute.created_at)}</span>
                        </div>
                        <p className="text-muted line-clamp-2">{dispute.reason}</p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
