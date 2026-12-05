import { useEffect, useState, useCallback } from 'react';
import {
  ArrowLeft, Users, Settings as SettingsIcon, Megaphone, Shield,
  FileText, AlertTriangle, BarChart3, TrendingUp, Coins, Wallet, Activity,
  Search, Save, RefreshCw, Building2, Bell
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatUSD, timeAgo } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { FCXCoin } from '../components/FCXCoin';
import { GlassCard, StatCard, Badge, ProgressBar, EmptyState } from '../components/ui';
import { SkeletonList, SkeletonCard } from '../components/ui/Skeleton';
import { Modal, showToast } from '../components/ui/Toast';
import type { AppView, AdminTab, Profile, WithdrawalRequest, AuditLog, FraudFlag, SponsoredTask, Campaign, Advertiser } from '../lib/types';

export function AdminScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { isAdmin, adminRole } = useAuth();
  const [tab, setTab] = useState<AdminTab>('overview');

  if (!isAdmin) {
    return (
      <div className="space-y-4 pb-4">
        <button onClick={() => onNavigate('profile')} className="flex items-center gap-2 text-sm text-white/50">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <div className="text-center py-16">
          <div className="w-20 h-20 mx-auto mb-4 rounded-3xl bg-error-500/10 flex items-center justify-center">
            <Shield className="w-10 h-10 text-error-400" />
          </div>
          <h1 className="text-xl font-bold text-white mb-2">Access Denied</h1>
          <p className="text-sm text-white/50 max-w-xs mx-auto">
            You don't have admin privileges. Contact a super admin to get access.
          </p>
        </div>
      </div>
    );
  }

  const tabs: { key: AdminTab; label: string; icon: typeof Users }[] = [
    { key: 'overview', label: 'Overview', icon: BarChart3 },
    { key: 'users', label: 'Users', icon: Users },
    { key: 'economy', label: 'Economy', icon: Coins },
    { key: 'withdrawals', label: 'Withdrawals', icon: Wallet },
    { key: 'tasks', label: 'Tasks', icon: Megaphone },
    { key: 'advertisers', label: 'Advertisers', icon: Building2 },
    { key: 'campaigns', label: 'Campaigns', icon: TrendingUp },
    { key: 'settings', label: 'Settings', icon: SettingsIcon },
    { key: 'fraud', label: 'Fraud', icon: AlertTriangle },
    { key: 'audit', label: 'Audit', icon: FileText },
    { key: 'notifications', label: 'Broadcast', icon: Bell },
  ];

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center gap-3">
        <button onClick={() => onNavigate('profile')} className="w-10 h-10 rounded-xl glass-card-dark flex items-center justify-center active:scale-95">
          <ArrowLeft className="w-5 h-5 text-white/60" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            Admin Dashboard
            <Badge color="accent" size="sm">{adminRole}</Badge>
          </h1>
        </div>
      </div>

      {/* Tab Scroll */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              onClick={() => { haptic('light'); setTab(t.key); }}
              className={`px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all flex-shrink-0 ${
                tab === t.key ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'overview' && <OverviewTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'economy' && <EconomyTab />}
      {tab === 'withdrawals' && <WithdrawalsTab />}
      {tab === 'tasks' && <AdminTasksTab />}
      {tab === 'advertisers' && <AdvertisersTab />}
      {tab === 'campaigns' && <CampaignsTab />}
      {tab === 'settings' && <AdminSettingsTab />}
      {tab === 'fraud' && <FraudTab />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'notifications' && <BroadcastTab />}
    </div>
  );
}

// ============ OVERVIEW ============
function OverviewTab() {
  const [stats, setStats] = useState({ users: 0, totalFcx: 0, pendingWd: 0, activeCampaigns: 0, advertisers: 0, tasks: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const [usersRes, wdRes, campRes, advRes, taskRes] = await Promise.all([
        supabase.from('profiles').select('wallet_balance, total_earned', { count: 'exact' }),
        supabase.from('withdrawal_requests').select('amount_fcx', { count: 'exact' }).eq('status', 'pending'),
        supabase.from('campaigns').select('id', { count: 'exact' }).eq('status', 'active'),
        supabase.from('advertisers').select('id', { count: 'exact' }),
        supabase.from('sponsored_tasks').select('id', { count: 'exact' }).eq('status', 'active'),
      ]);
      const profiles = (usersRes.data as Profile[]) ?? [];
      const totalFcx = profiles.reduce((s, p) => s + (p.wallet_balance || 0), 0);
      setStats({
        users: usersRes.count ?? 0,
        totalFcx,
        pendingWd: wdRes.count ?? 0,
        activeCampaigns: campRes.count ?? 0,
        advertisers: advRes.count ?? 0,
        tasks: taskRes.count ?? 0,
      });
      setLoading(false);
    })();
  }, []);

  if (loading) return <SkeletonList count={3} />;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={<Users className="w-5 h-5" />} label="Total Users" value={stats.users.toString()} color="fcx" />
        <StatCard icon={<FCXCoin size={20} />} label="FCX in Circulation" value={formatFCX(stats.totalFcx)} color="accent" />
        <StatCard icon={<Wallet className="w-5 h-5" />} label="Pending Withdrawals" value={stats.pendingWd.toString()} color="warning" />
        <StatCard icon={<Building2 className="w-5 h-5" />} label="Advertisers" value={stats.advertisers.toString()} color="success" />
        <StatCard icon={<TrendingUp className="w-5 h-5" />} label="Active Campaigns" value={stats.activeCampaigns.toString()} color="fcx" />
        <StatCard icon={<Megaphone className="w-5 h-5" />} label="Active Tasks" value={stats.tasks.toString()} color="accent" />
      </div>

      <GlassCard className="bg-gradient-to-br from-fcx-500/5 to-transparent">
        <h3 className="text-sm font-semibold text-white mb-2">Platform Health</h3>
        <div className="space-y-2 text-xs">
          <div className="flex justify-between"><span className="text-white/40">Total Users</span><span className="text-white/80">{stats.users}</span></div>
          <div className="flex justify-between"><span className="text-white/40">FCX Circulation</span><span className="text-white/80">{formatFCX(stats.totalFcx)} FCX</span></div>
          <div className="flex justify-between"><span className="text-white/40">USD Value</span><span className="text-white/80">{formatUSD(stats.totalFcx * 0.001)}</span></div>
        </div>
      </GlassCard>
    </div>
  );
}

// ============ USERS ============
function UsersTab() {
  const [users, setUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Profile | null>(null);

  const load = useCallback(async () => {
    let query = supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(100);
    if (search) {
      query = query.or(`username.ilike.%${search}%,first_name.ilike.%${search}%`);
    }
    const { data } = await query;
    setUsers((data as Profile[]) ?? []);
    setLoading(false);
  }, [search]);

  useEffect(() => { load(); }, [load]);

  async function toggleBan(user: Profile) {
    haptic('medium');
    const { error } = await supabase.rpc('admin_update_profile', {
      p_user_id: user.id,
      p_updates: { is_banned: !user.is_banned },
    });
    if (!error) {
      hapticNotify('success');
      showToast('success', user.is_banned ? 'User Unbanned' : 'User Banned', user.username || user.first_name || 'User');
      await load();
    } else {
      hapticNotify('error');
      showToast('error', 'Failed', 'Could not update user.');
    }
  }

  async function adjustBalance(user: Profile, amount: number) {
    haptic('medium');
    const newBalance = user.wallet_balance + amount;
    const { error } = await supabase.rpc('admin_update_profile', {
      p_user_id: user.id,
      p_updates: { wallet_balance: newBalance },
    });
    if (!error) {
      // Log transaction
      await supabase.from('transactions').insert({
        user_id: user.id,
        type: 'adjustment',
        amount,
        balance_after: newBalance,
        description: `Admin adjustment by ${amount > 0 ? '+' : ''}${formatFCX(amount)} FCX`,
      });
      hapticNotify('success');
      showToast('success', 'Balance Adjusted', `${amount > 0 ? '+' : ''}${formatFCX(amount)} FCX`);
      await load();
      setSelected(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <div className="flex-1 relative">
          <Search className="w-4 h-4 text-white/30 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search users..." className="input-field pl-10" />
        </div>
        <button onClick={load} className="w-12 h-12 rounded-xl glass-card-dark flex items-center justify-center active:scale-95">
          <RefreshCw className="w-5 h-5 text-white/60" />
        </button>
      </div>

      {loading ? (
        <SkeletonList count={5} />
      ) : users.length === 0 ? (
        <EmptyState icon={<Users className="w-8 h-8" />} title="No Users Found" />
      ) : (
        <div className="space-y-2">
          {users.map((user) => (
            <GlassCard key={user.id} className="flex items-center gap-3 py-3">
              <div className="w-10 h-10 rounded-full bg-gradient-to-br from-fcx-500/20 to-fcx-700/20 flex items-center justify-center text-sm font-bold text-fcx-400">
                {(user.first_name?.[0] || user.username?.[0] || '?').toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate">{user.first_name || user.username || 'Unknown'}</p>
                <div className="flex items-center gap-2 text-xs text-white/40">
                  <span>{formatFCX(user.wallet_balance)} FCX</span>
                  {user.is_banned && <Badge color="error" size="sm">Banned</Badge>}
                </div>
              </div>
              <button onClick={() => setSelected(user)} className="px-3 py-1.5 rounded-lg bg-white/5 text-xs text-white/60 active:scale-95">
                Manage
              </button>
            </GlassCard>
          ))}
        </div>
      )}

      <UserManageModal user={selected} onClose={() => setSelected(null)} onToggleBan={toggleBan} onAdjustBalance={adjustBalance} />
    </div>
  );
}

function UserManageModal({ user, onClose, onToggleBan, onAdjustBalance }: {
  user: Profile | null;
  onClose: () => void;
  onToggleBan: (u: Profile) => void;
  onAdjustBalance: (u: Profile, amount: number) => void;
}) {
  const [adjustAmount, setAdjustAmount] = useState('');
  if (!user) return null;

  return (
    <Modal open={!!user} onClose={onClose} title="Manage User">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-14 h-14 rounded-full bg-gradient-to-br from-fcx-500/20 to-fcx-700/20 flex items-center justify-center text-lg font-bold text-fcx-400">
            {(user.first_name?.[0] || '?').toUpperCase()}
          </div>
          <div>
            <p className="font-semibold text-white">{user.first_name || user.username}</p>
            <p className="text-xs text-white/40">{formatFCX(user.wallet_balance)} FCX • Lv.{user.mining_level}</p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="glass-card-dark p-2"><p className="text-sm font-bold text-white">{user.total_mines}</p><p className="text-[10px] text-white/40">Mines</p></div>
          <div className="glass-card-dark p-2"><p className="text-sm font-bold text-white">{user.total_ads_watched}</p><p className="text-[10px] text-white/40">Ads</p></div>
          <div className="glass-card-dark p-2"><p className="text-sm font-bold text-white">{user.referral_count}</p><p className="text-[10px] text-white/40">Refs</p></div>
        </div>

        <div>
          <label className="text-xs text-white/50 mb-1.5 block">Adjust Balance (FCX)</label>
          <div className="flex gap-2">
            <input type="number" value={adjustAmount} onChange={(e) => setAdjustAmount(e.target.value)} placeholder="e.g. 100 or -50" className="input-field" />
            <button
              onClick={() => { onAdjustBalance(user, parseFloat(adjustAmount) || 0); setAdjustAmount(''); }}
              disabled={!adjustAmount}
              className="btn-primary px-4"
            >
              Apply
            </button>
          </div>
        </div>

        <button
          onClick={() => onToggleBan(user)}
          className={`w-full py-3 rounded-xl font-medium text-sm transition-all ${
            user.is_banned ? 'bg-success-500/10 text-success-400' : 'bg-error-500/10 text-error-400'
          } active:scale-95`}
        >
          {user.is_banned ? 'Unban User' : 'Ban User'}
        </button>
      </div>
    </Modal>
  );
}

// ============ ECONOMY ============
function EconomyTab() {
  const { settings, refreshSettings } = useAuth();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});

  useEffect(() => {
    if (settings) {
      setForm({
        exchange_rate_fcx_usd: settings.exchange_rate_fcx_usd.toString(),
        base_mining_reward: settings.base_mining_reward.toString(),
        ad_boost_multiplier: settings.ad_boost_multiplier.toString(),
        mining_duration_hours: settings.mining_duration_hours.toString(),
        daily_bonus_base: settings.daily_bonus_base.toString(),
        daily_bonus_max: settings.daily_bonus_max.toString(),
        referral_reward_referrer: settings.referral_reward_referrer.toString(),
        referral_reward_referred: settings.referral_reward_referred.toString(),
        min_withdrawal_fcx: settings.min_withdrawal_fcx.toString(),
        withdrawal_fee_percent: settings.withdrawal_fee_percent.toString(),
        signup_bonus: settings.signup_bonus.toString(),
        platform_fee_percent: settings.platform_fee_percent.toString(),
        min_deposit_usd: settings.min_deposit_usd.toString(),
      });
    }
  }, [settings]);

  async function save() {
    setSaving(true);
    haptic('medium');
    try {
      const { error } = await supabase.rpc('admin_update_settings', { p_settings: form });
      if (error) throw error;
      hapticNotify('success');
      showToast('success', 'Settings Saved', 'Platform economy settings updated.');
      await refreshSettings();
    } catch {
      hapticNotify('error');
      showToast('error', 'Save Failed', 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  if (!settings) return <SkeletonCard lines={6} />;

  const fields = [
    { key: 'exchange_rate_fcx_usd', label: 'Exchange Rate (1 FCX = ? USD)', step: '0.0001' },
    { key: 'base_mining_reward', label: 'Base Mining Reward (FCX)', step: '0.1' },
    { key: 'ad_boost_multiplier', label: 'Ad Boost Multiplier', step: '0.1' },
    { key: 'mining_duration_hours', label: 'Mining Duration (hours)', step: '1' },
    { key: 'daily_bonus_base', label: 'Daily Bonus Base (FCX)', step: '0.1' },
    { key: 'daily_bonus_max', label: 'Daily Bonus Max (FCX)', step: '0.1' },
    { key: 'referral_reward_referrer', label: 'Referral Reward - Referrer (FCX)', step: '0.1' },
    { key: 'referral_reward_referred', label: 'Referral Reward - Referred (FCX)', step: '0.1' },
    { key: 'min_withdrawal_fcx', label: 'Min Withdrawal (FCX)', step: '100' },
    { key: 'withdrawal_fee_percent', label: 'Withdrawal Fee (%)', step: '1' },
    { key: 'signup_bonus', label: 'Signup Bonus (FCX)', step: '0.1' },
    { key: 'platform_fee_percent', label: 'Platform Fee (%)', step: '1' },
    { key: 'min_deposit_usd', label: 'Min Advertiser Deposit (USD)', step: '1' },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={<FCXCoin size={20} />} label="Exchange Rate" value={`${settings.exchange_rate_fcx_usd}`} color="fcx" />
        <StatCard icon={<Activity className="w-5 h-5" />} label="Mining Duration" value={`${settings.mining_duration_hours}h`} color="accent" />
      </div>

      <GlassCard>
        <h3 className="text-sm font-semibold text-white mb-4">Economy Parameters</h3>
        <div className="space-y-3">
          {fields.map((field) => (
            <div key={field.key}>
              <label className="text-xs text-white/50 mb-1 block">{field.label}</label>
              <input
                type="number"
                step={field.step}
                value={form[field.key] ?? ''}
                onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
                className="input-field"
              />
            </div>
          ))}
        </div>
        <button onClick={save} disabled={saving} className="btn-primary w-full mt-4">
          <span className="flex items-center justify-center gap-2">
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save Settings'}
          </span>
        </button>
      </GlassCard>

      {/* Feature Toggles */}
      <GlassCard>
        <h3 className="text-sm font-semibold text-white mb-4">Feature Toggles</h3>
        <div className="space-y-3">
          <ToggleRow label="Adsgram Ads" value={settings.adsgram_enabled} onChange={async (v) => {
            await supabase.rpc('admin_update_settings', { p_settings: { adsgram_enabled: v } });
            await refreshSettings();
          }} />
          <input
            type="text"
            placeholder="Adsgram Block ID"
            defaultValue={settings.adsgram_block_id || ''}
            onBlur={async (e) => {
              await supabase.rpc('admin_update_settings', { p_settings: { adsgram_block_id: e.target.value } });
              await refreshSettings();
            }}
            className="input-field text-sm"
          />
          <ToggleRow label="Monetag Ads" value={settings.monetag_enabled} onChange={async (v) => {
            await supabase.rpc('admin_update_settings', { p_settings: { monetag_enabled: v } });
            await refreshSettings();
          }} />
          <input
            type="text"
            placeholder="Monetag Zone ID"
            defaultValue={settings.monetag_zone_id || ''}
            onBlur={async (e) => {
              await supabase.rpc('admin_update_settings', { p_settings: { monetag_zone_id: e.target.value } });
              await refreshSettings();
            }}
            className="input-field text-sm"
          />
          <input
            type="text"
            placeholder="Monetag SDK URL (optional)"
            defaultValue={settings.monetag_sdk_url || ''}
            onBlur={async (e) => {
              await supabase.rpc('admin_update_settings', { p_settings: { monetag_sdk_url: e.target.value } });
              await refreshSettings();
            }}
            className="input-field text-sm"
          />
          <input
            type="number"
            min="1"
            max="50"
            placeholder="Max Ads Per Session"
            defaultValue={settings.max_ads_per_session?.toString() || '10'}
            onBlur={async (e) => {
              const val = parseInt(e.target.value, 10);
              if (!isNaN(val) && val > 0) {
                await supabase.rpc('admin_update_settings', { p_settings: { max_ads_per_session: val } });
                await refreshSettings();
              }
            }}
            className="input-field text-sm"
          />
          <ToggleRow label="NOWPayments" value={settings.nowpayments_enabled} onChange={async (v) => {
            await supabase.rpc('admin_update_settings', { p_settings: { nowpayments_enabled: v } });
            await refreshSettings();
          }} />
          <input
            type="password"
            placeholder="NOWPayments API Key"
            defaultValue=""
            onBlur={async (e) => {
              const val = e.target.value.trim();
              if (val) {
                await supabase.rpc('admin_update_settings', { p_settings: { nowpayments_api_key: val } });
                showToast('success', 'Saved', 'NOWPayments API key updated.');
              }
            }}
            className="input-field text-sm"
          />
          <input
            type="password"
            placeholder="NOWPayments IPN Secret"
            defaultValue=""
            onBlur={async (e) => {
              const val = e.target.value.trim();
              if (val) {
                await supabase.rpc('admin_update_settings', { p_settings: { nowpayments_ip_secret: val } });
                showToast('success', 'Saved', 'NOWPayments IPN secret updated.');
              }
            }}
            className="input-field text-sm"
          />
          <ToggleRow label="Maintenance Mode" value={settings.maintenance_mode} onChange={async (v) => {
            await supabase.rpc('admin_update_settings', { p_settings: { maintenance_mode: v } });
            await refreshSettings();
          }} />
        </div>
      </GlassCard>
    </div>
  );
}

function ToggleRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  const [on, setOn] = useState(value);
  useEffect(() => setOn(value), [value]);
  return (
    <div className="flex items-center justify-between py-2">
      <span className="text-sm text-white/80">{label}</span>
      <button
        onClick={() => { haptic('light'); setOn(!on); onChange(!on); }}
        className={`w-12 h-7 rounded-full transition-all relative ${on ? 'bg-fcx-500' : 'bg-white/10'}`}
      >
        <div className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${on ? 'left-6' : 'left-1'}`} />
      </button>
    </div>
  );
}

// ============ WITHDRAWALS ============
function WithdrawalsTab() {
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('pending');

  const load = useCallback(async () => {
    let query = supabase.from('withdrawal_requests').select('*').order('created_at', { ascending: false }).limit(100);
    if (filter !== 'all') query = query.eq('status', filter);
    const { data } = await query;
    setWithdrawals((data as WithdrawalRequest[]) ?? []);
    setLoading(false);
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  async function process(id: string, action: string) {
    haptic('medium');
    const { error } = await supabase.rpc('admin_process_withdrawal', {
      p_withdrawal_id: id,
      p_action: action,
      p_note: '',
    });
    if (!error) {
      hapticNotify('success');
      showToast('success', `Withdrawal ${action}`, 'The withdrawal has been processed.');
      await load();
    } else {
      hapticNotify('error');
      showToast('error', 'Failed', 'Could not process withdrawal.');
    }
  }

  const filters = ['pending', 'approved', 'paid', 'rejected', 'all'];

  return (
    <div className="space-y-4">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {filters.map((f) => (
          <button
            key={f}
            onClick={() => { haptic('light'); setFilter(f); }}
            className={`px-3 py-1.5 rounded-full text-xs font-medium capitalize transition-all flex-shrink-0 ${
              filter === f ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {loading ? (
        <SkeletonList count={4} />
      ) : withdrawals.length === 0 ? (
        <EmptyState icon={<Wallet className="w-8 h-8" />} title="No Withdrawals" message="No withdrawal requests to display." />
      ) : (
        <div className="space-y-2">
          {withdrawals.map((wd) => (
            <GlassCard key={wd.id}>
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <p className="text-sm font-bold text-white">{formatFCX(wd.amount_fcx)} FCX</p>
                  <p className="text-xs text-white/40">{formatUSD(wd.amount_usd)} {wd.currency}</p>
                </div>
                <Badge color={
                  wd.status === 'pending' ? 'warning' :
                  wd.status === 'approved' ? 'fcx' :
                  wd.status === 'paid' ? 'success' :
                  wd.status === 'rejected' ? 'error' : 'neutral'
                } size="sm">{wd.status}</Badge>
              </div>
              <p className="text-xs text-white/40 mb-3 font-mono break-all">{wd.wallet_address}</p>
              {wd.status === 'pending' && (
                <div className="flex gap-2">
                  <button onClick={() => process(wd.id, 'approve')} className="flex-1 py-2 rounded-lg bg-success-500/10 text-success-400 text-xs font-medium active:scale-95">
                    Approve
                  </button>
                  <button onClick={() => process(wd.id, 'reject')} className="flex-1 py-2 rounded-lg bg-error-500/10 text-error-400 text-xs font-medium active:scale-95">
                    Reject
                  </button>
                  <button onClick={() => process(wd.id, 'paid')} className="flex-1 py-2 rounded-lg bg-fcx-500/10 text-fcx-400 text-xs font-medium active:scale-95">
                    Mark Paid
                  </button>
                </div>
              )}
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
}

// ============ ADMIN TASKS ============
function AdminTasksTab() {
  const [tasks, setTasks] = useState<SponsoredTask[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data } = await supabase.from('sponsored_tasks').select('*').order('created_at', { ascending: false }).limit(100);
    setTasks((data as SponsoredTask[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function updateStatus(id: string, status: string) {
    haptic('light');
    await supabase.from('sponsored_tasks').update({ status }).eq('id', id);
    await load();
    showToast('info', 'Task Updated', `Status changed to ${status}.`);
  }

  return (
    <div className="space-y-4">
      {loading ? (
        <SkeletonList count={4} />
      ) : tasks.length === 0 ? (
        <EmptyState icon={<Megaphone className="w-8 h-8" />} title="No Tasks" message="No sponsored tasks created yet." />
      ) : (
        <div className="space-y-2">
          {tasks.map((task) => (
            <GlassCard key={task.id}>
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <p className="text-sm font-medium text-white">{task.title}</p>
                  <p className="text-xs text-white/40">{formatFCX(task.reward_amount)} FCX per completion</p>
                </div>
                <Badge color={
                  task.status === 'active' ? 'success' :
                  task.status === 'paused' ? 'warning' :
                  task.status === 'draft' ? 'neutral' :
                  task.status === 'completed' ? 'fcx' : 'error'
                } size="sm">{task.status}</Badge>
              </div>
              <div className="flex items-center gap-3 text-xs text-white/40 mb-3">
                <span>{task.completed_count} completed</span>
                {task.budget > 0 && <span>{formatFCX(task.budget - task.spent)} FCX left</span>}
              </div>
              <div className="flex gap-2">
                {task.status !== 'active' && <button onClick={() => updateStatus(task.id, 'active')} className="flex-1 py-1.5 rounded-lg bg-success-500/10 text-success-400 text-xs font-medium active:scale-95">Activate</button>}
                {task.status === 'active' && <button onClick={() => updateStatus(task.id, 'paused')} className="flex-1 py-1.5 rounded-lg bg-warning-500/10 text-warning-400 text-xs font-medium active:scale-95">Pause</button>}
                <button onClick={() => updateStatus(task.id, 'rejected')} className="flex-1 py-1.5 rounded-lg bg-error-500/10 text-error-400 text-xs font-medium active:scale-95">Reject</button>
              </div>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
}

// ============ ADVERTISERS ============
function AdvertisersTab() {
  const [advertisers, setAdvertisers] = useState<Advertiser[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data } = await supabase.from('advertisers').select('*').order('created_at', { ascending: false });
    setAdvertisers((data as Advertiser[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function toggleStatus(adv: Advertiser) {
    haptic('light');
    const newStatus = adv.status === 'active' ? 'suspended' : 'active';
    await supabase.from('advertisers').update({ status: newStatus }).eq('id', adv.id);
    await load();
    showToast('info', 'Advertiser Updated', `Status: ${newStatus}`);
  }

  return (
    <div className="space-y-4">
      {loading ? (
        <SkeletonList count={3} />
      ) : advertisers.length === 0 ? (
        <EmptyState icon={<Building2 className="w-8 h-8" />} title="No Advertisers" />
      ) : (
        <div className="space-y-2">
          {advertisers.map((adv) => (
            <GlassCard key={adv.id} className="flex items-center gap-3 py-3">
              <div className="w-10 h-10 rounded-xl bg-success-500/10 flex items-center justify-center">
                <Building2 className="w-5 h-5 text-success-400" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate">{adv.company_name || 'Unknown'}</p>
                <p className="text-xs text-white/40">{formatUSD(adv.wallet_balance)} • {formatUSD(adv.total_spent)} spent</p>
              </div>
              <Badge color={adv.status === 'active' ? 'success' : 'error'} size="sm">{adv.status}</Badge>
              <button onClick={() => toggleStatus(adv)} className="px-3 py-1.5 rounded-lg bg-white/5 text-xs text-white/60 active:scale-95">
                {adv.status === 'active' ? 'Suspend' : 'Activate'}
              </button>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
}

// ============ CAMPAIGNS ============
function CampaignsTab() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data } = await supabase.from('campaigns').select('*').order('created_at', { ascending: false }).limit(100);
    setCampaigns((data as Campaign[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function updateStatus(id: string, status: string) {
    haptic('light');
    await supabase.from('campaigns').update({ status }).eq('id', id);
    await load();
    showToast('info', 'Campaign Updated', `Status: ${status}`);
  }

  return (
    <div className="space-y-4">
      {loading ? (
        <SkeletonList count={4} />
      ) : campaigns.length === 0 ? (
        <EmptyState icon={<TrendingUp className="w-8 h-8" />} title="No Campaigns" />
      ) : (
        <div className="space-y-2">
          {campaigns.map((camp) => (
            <GlassCard key={camp.id}>
              <div className="flex items-start justify-between gap-2 mb-2">
                <p className="text-sm font-medium text-white">{camp.name}</p>
                <Badge color={
                  camp.status === 'active' ? 'success' :
                  camp.status === 'paused' ? 'warning' :
                  camp.status === 'draft' ? 'neutral' :
                  camp.status === 'completed' ? 'fcx' : 'error'
                } size="sm">{camp.status}</Badge>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center mb-3">
                <div><p className="text-sm font-bold text-white">{camp.impressions}</p><p className="text-[10px] text-white/40">Views</p></div>
                <div><p className="text-sm font-bold text-white">{camp.clicks}</p><p className="text-[10px] text-white/40">Clicks</p></div>
                <div><p className="text-sm font-bold text-white">{camp.completions}</p><p className="text-[10px] text-white/40">Done</p></div>
              </div>
              <div className="flex justify-between text-xs text-white/40 mb-1">
                <span>Budget</span>
                <span>{formatUSD(camp.spent)} / {formatUSD(camp.budget)}</span>
              </div>
              <ProgressBar value={camp.spent} max={camp.budget} color="accent" />
              <div className="flex gap-2 mt-3">
                {camp.status !== 'active' && <button onClick={() => updateStatus(camp.id, 'active')} className="flex-1 py-1.5 rounded-lg bg-success-500/10 text-success-400 text-xs font-medium active:scale-95">Activate</button>}
                {camp.status === 'active' && <button onClick={() => updateStatus(camp.id, 'paused')} className="flex-1 py-1.5 rounded-lg bg-warning-500/10 text-warning-400 text-xs font-medium active:scale-95">Pause</button>}
                <button onClick={() => updateStatus(camp.id, 'rejected')} className="flex-1 py-1.5 rounded-lg bg-error-500/10 text-error-400 text-xs font-medium active:scale-95">Reject</button>
              </div>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
}

// ============ SETTINGS ============
function AdminSettingsTab() {
  const { profile } = useAuth();
  const [admins, setAdmins] = useState<{ user_id: string; role: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [newAdminId, setNewAdminId] = useState('');
  const [newAdminRole, setNewAdminRole] = useState('admin');

  const load = useCallback(async () => {
    const { data } = await supabase.from('admin_users').select('user_id, role');
    setAdmins(data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function addAdmin() {
    if (!newAdminId) return;
    haptic('medium');
    const { error } = await supabase.from('admin_users').insert({
      user_id: newAdminId,
      role: newAdminRole,
    });
    if (!error) {
      hapticNotify('success');
      showToast('success', 'Admin Added', 'New admin has been granted access.');
      setNewAdminId('');
      await load();
    } else {
      hapticNotify('error');
      showToast('error', 'Failed', error.message);
    }
  }

  async function removeAdmin(userId: string) {
    haptic('medium');
    await supabase.from('admin_users').delete().eq('user_id', userId);
    await load();
    showToast('info', 'Admin Removed', 'User no longer has admin access.');
  }

  return (
    <div className="space-y-4">
      <GlassCard>
        <h3 className="text-sm font-semibold text-white mb-3">Admin Users</h3>
        {loading ? (
          <SkeletonCard lines={2} />
        ) : (
          <div className="space-y-2 mb-4">
            {admins.map((admin) => (
              <div key={admin.user_id} className="flex items-center justify-between py-2 border-b border-white/5">
                <div>
                  <p className="text-sm text-white">{admin.user_id.slice(0, 8)}...</p>
                  <Badge color="accent" size="sm">{admin.role}</Badge>
                </div>
                {admin.user_id !== profile?.id && (
                  <button onClick={() => removeAdmin(admin.user_id)} className="text-xs text-error-400">Remove</button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="text-xs text-white/50 mb-1 block">User ID (from profiles table)</label>
            <input value={newAdminId} onChange={(e) => setNewAdminId(e.target.value)} placeholder="uuid" className="input-field" />
          </div>
          <div>
            <label className="text-xs text-white/50 mb-1 block">Role</label>
            <select value={newAdminRole} onChange={(e) => setNewAdminRole(e.target.value)} className="input-field">
              <option value="admin" className="bg-slate-800">Admin</option>
              <option value="super_admin" className="bg-slate-800">Super Admin</option>
              <option value="moderator" className="bg-slate-800">Moderator</option>
              <option value="finance" className="bg-slate-800">Finance</option>
              <option value="advertiser_reviewer" className="bg-slate-800">Advertiser Reviewer</option>
            </select>
          </div>
          <button onClick={addAdmin} disabled={!newAdminId} className="btn-primary w-full">Add Admin</button>
        </div>
      </GlassCard>
    </div>
  );
}

// ============ FRAUD ============
function FraudTab() {
  const [flags, setFlags] = useState<FraudFlag[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data } = await supabase.from('fraud_flags').select('*').order('created_at', { ascending: false }).limit(100);
    setFlags((data as FraudFlag[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function resolve(id: string) {
    haptic('medium');
    await supabase.from('fraud_flags').update({ resolved: true, resolved_by: (await supabase.auth.getSession()).data.session?.user.id, resolved_at: new Date().toISOString() }).eq('id', id);
    await load();
    showToast('success', 'Flag Resolved', 'Fraud flag has been marked as resolved.');
  }

  return (
    <div className="space-y-4">
      {loading ? (
        <SkeletonList count={3} />
      ) : flags.length === 0 ? (
        <EmptyState icon={<Shield className="w-8 h-8" />} title="No Fraud Flags" message="All clear — no suspicious activity detected." />
      ) : (
        <div className="space-y-2">
          {flags.map((flag) => (
            <GlassCard key={flag.id}>
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <p className="text-sm font-medium text-white">{flag.reason}</p>
                  <p className="text-xs text-white/40">{timeAgo(flag.created_at)}</p>
                </div>
                <Badge color={
                  flag.severity === 'critical' ? 'error' :
                  flag.severity === 'high' ? 'error' :
                  flag.severity === 'medium' ? 'warning' : 'neutral'
                } size="sm">{flag.severity}</Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-white/40">User: {flag.user_id.slice(0, 8)}...</span>
                {!flag.resolved ? (
                  <button onClick={() => resolve(flag.id)} className="px-3 py-1 rounded-lg bg-success-500/10 text-success-400 text-xs font-medium active:scale-95">
                    Resolve
                  </button>
                ) : (
                  <Badge color="success" size="sm">Resolved</Badge>
                )}
              </div>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
}

// ============ AUDIT ============
function AuditTab() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100);
      setLogs((data as AuditLog[]) ?? []);
      setLoading(false);
    })();
  }, []);

  return (
    <div className="space-y-4">
      {loading ? (
        <SkeletonList count={5} />
      ) : logs.length === 0 ? (
        <EmptyState icon={<FileText className="w-8 h-8" />} title="No Audit Logs" />
      ) : (
        <div className="space-y-2">
          {logs.map((log) => (
            <GlassCard key={log.id} className="py-3">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-fcx-500/10 flex items-center justify-center flex-shrink-0">
                  <FileText className="w-4 h-4 text-fcx-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white">{log.action}</p>
                  <p className="text-xs text-white/40">
                    {log.target_type && `${log.target_type} • `}
                    {timeAgo(log.created_at)}
                  </p>
                  {log.details && (
                    <p className="text-[10px] text-white/30 mt-1 font-mono break-all">
                      {JSON.stringify(log.details).slice(0, 100)}
                    </p>
                  )}
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
}

// ============ BROADCAST ============
function BroadcastTab() {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [type, setType] = useState('info');
  const [sending, setSending] = useState(false);

  async function sendBroadcast() {
    setSending(true);
    haptic('medium');
    try {
      // Get all users
      const { data: users } = await supabase.from('profiles').select('id');
      if (!users || users.length === 0) {
        showToast('warning', 'No Users', 'No users to send to.');
        return;
      }

      // Insert notifications in batches
      const batchSize = 100;
      for (let i = 0; i < users.length; i += batchSize) {
        const batch = users.slice(i, i + batchSize);
        await supabase.from('notifications').insert(
          batch.map((u) => ({
            user_id: u.id,
            title,
            body,
            type,
          }))
        );
      }

      hapticNotify('success');
      showToast('success', 'Broadcast Sent', `Notification sent to ${users.length} users.`);
      setTitle('');
      setBody('');
    } catch {
      hapticNotify('error');
      showToast('error', 'Failed', 'Could not send broadcast.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <GlassCard>
        <h3 className="text-sm font-semibold text-white mb-4">Broadcast Notification</h3>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-white/50 mb-1 block">Title</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Announcement title" className="input-field" />
          </div>
          <div>
            <label className="text-xs text-white/50 mb-1 block">Message</label>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Your message to all users..." rows={4} className="input-field resize-none" />
          </div>
          <div>
            <label className="text-xs text-white/50 mb-1 block">Type</label>
            <select value={type} onChange={(e) => setType(e.target.value)} className="input-field">
              <option value="info" className="bg-slate-800">Info</option>
              <option value="success" className="bg-slate-800">Success</option>
              <option value="warning" className="bg-slate-800">Warning</option>
              <option value="reward" className="bg-slate-800">Reward</option>
              <option value="system" className="bg-slate-800">System</option>
            </select>
          </div>
          <button onClick={sendBroadcast} disabled={!title || !body || sending} className="btn-primary w-full">
            <span className="flex items-center justify-center gap-2">
              <Bell className="w-4 h-4" />
              {sending ? 'Sending...' : 'Send to All Users'}
            </span>
          </button>
        </div>
      </GlassCard>
    </div>
  );
}
