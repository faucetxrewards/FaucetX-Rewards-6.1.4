import { useEffect, useState } from 'react';
import { Coins, Pickaxe, TrendingUp, Gift, Users, Zap, Bell, Trophy, ChevronRight, Activity, Megaphone } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatUSD, fcxToUsd } from '../lib/format';
import { haptic } from '../lib/telegram';
import { FCXCoin } from '../components/FCXCoin';
import { GlassCard, StatCard, Badge, ProgressBar, SectionHeader } from '../components/ui';
import { SkeletonCard } from '../components/ui/Skeleton';
import type { AppView, MiningSession, Transaction } from '../lib/types';

export function HomeScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings } = useAuth();
  const [activeSession, setActiveSession] = useState<MiningSession | null>(null);
  const [recentTx, setRecentTx] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    async function load() {
      if (!profile) return;
      const [sessionRes, txRes, notifRes] = await Promise.all([
        supabase
          .from('mining_sessions')
          .select('*')
          .eq('user_id', profile.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('transactions')
          .select('*')
          .eq('user_id', profile.id)
          .order('created_at', { ascending: false })
          .limit(5),
        supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', profile.id)
          .eq('is_read', false),
      ]);
      setActiveSession((sessionRes.data as MiningSession | null) ?? null);
      setRecentTx((txRes.data as Transaction[]) ?? []);
      setUnreadCount(notifRes.count ?? 0);
      setLoading(false);
    }
    load();
  }, [profile]);

  if (!profile) return null;
  const usdValue = settings ? fcxToUsd(profile.wallet_balance, settings.exchange_rate_fcx_usd) : 0;

  const quickActions = [
    { icon: Pickaxe, label: 'Mining', view: 'mining' as AppView, color: 'text-fcx-400 bg-fcx-500/10' },
    { icon: Gift, label: 'Daily Bonus', view: 'bonus' as AppView, color: 'text-accent-400 bg-accent-500/10' },
    { icon: Users, label: 'Refer', view: 'referrals' as AppView, color: 'text-success-400 bg-success-500/10' },
    { icon: Trophy, label: 'Rank', view: 'leaderboard' as AppView, color: 'text-warning-400 bg-warning-500/10' },
    { icon: Megaphone, label: 'Advertise', view: 'advertiser' as AppView, color: 'text-success-400 bg-success-500/10' },
  ];

  return (
    <div className="space-y-4 pb-4">
      {/* Balance Hero */}
      <div className="glass-card-dark p-6 relative overflow-hidden animate-pulse-glow">
        <div className="absolute top-0 right-0 w-40 h-40 bg-fcx-500/10 rounded-full blur-3xl" />
        <div className="relative">
          <div className="flex items-center justify-between mb-1">
            <p className="text-sm text-white/50">Your FCX Balance</p>
            <button onClick={() => onNavigate('notifications')} className="relative">
              <Bell className="w-5 h-5 text-white/60" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-error-500 text-[10px] font-bold flex items-center justify-center text-white">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          </div>
          <div className="flex items-center gap-2 mb-3">
            <FCXCoin size={32} />
            <span className="text-4xl font-bold gradient-text-accent">{formatFCX(profile.wallet_balance)}</span>
            <span className="text-lg text-white/40 font-medium">FCX</span>
          </div>
          <p className="text-sm text-white/50">
            ≈ {formatUSD(usdValue)} USD
          </p>
          <div className="flex gap-2 mt-4">
            <button onClick={() => onNavigate('wallet')} className="btn-primary flex-1 text-sm py-2.5">
              Withdraw
            </button>
            <button onClick={() => onNavigate('mining')} className="btn-secondary flex-1 text-sm py-2.5">
              Start Mining
            </button>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-4 gap-2">
        {quickActions.map((action) => {
          const Icon = action.icon;
          return (
            <button
              key={action.label}
              onClick={() => {
                haptic('light');
                onNavigate(action.view);
              }}
              className="glass-card-dark p-3 flex flex-col items-center gap-2 active:scale-95 transition-all"
            >
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${action.color}`}>
                <Icon className="w-5 h-5" />
              </div>
              <span className="text-[11px] text-white/60 font-medium">{action.label}</span>
            </button>
          );
        })}
      </div>

      {/* Mining Status */}
      {loading ? (
        <SkeletonCard lines={3} />
      ) : activeSession && activeSession.status === 'active' ? (
        <GlassCard onClick={() => onNavigate('mining')} glow className="bg-gradient-to-br from-fcx-500/10 to-transparent">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-10 h-10 rounded-xl bg-fcx-500/20 flex items-center justify-center">
                <Pickaxe className="w-5 h-5 text-fcx-400 animate-pulse" />
              </div>
              <div>
                <p className="font-semibold text-white text-sm">Mining Active</p>
                <p className="text-xs text-white/50">Session in progress</p>
              </div>
            </div>
            <Badge color="success" size="sm">
              <span className="w-1.5 h-1.5 rounded-full bg-success-400 animate-pulse" />
              Active
            </Badge>
          </div>
          <ProgressBar value={Date.now() - new Date(activeSession.started_at).getTime()} max={new Date(activeSession.ends_at).getTime() - new Date(activeSession.started_at).getTime()} />
          <div className="flex items-center justify-between mt-2 text-xs">
            <span className="text-white/50">Reward: {formatFCX(activeSession.total_reward)} FCX</span>
            <ChevronRight className="w-4 h-4 text-white/30" />
          </div>
        </GlassCard>
      ) : (
        <GlassCard onClick={() => onNavigate('mining')} className="bg-gradient-to-br from-accent-500/10 to-transparent">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-accent-500/20 flex items-center justify-center">
                <Zap className="w-6 h-6 text-accent-400" />
              </div>
              <div>
                <p className="font-semibold text-white">Start Mining</p>
                <p className="text-xs text-white/50">Earn FCX every 12 hours</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-white/30" />
          </div>
        </GlassCard>
      )}

      {/* Stats Grid */}
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={<TrendingUp className="w-5 h-5" />} label="Total Earned" value={formatFCX(profile.total_earned)} color="success" />
        <StatCard icon={<Pickaxe className="w-5 h-5" />} label="Total Mines" value={profile.total_mines.toString()} color="fcx" />
        <StatCard icon={<Activity className="w-5 h-5" />} label="Ads Watched" value={profile.total_ads_watched.toString()} color="accent" />
        <StatCard icon={<Users className="w-5 h-5" />} label="Referrals" value={profile.referral_count.toString()} color="success" />
      </div>

      {/* Daily Bonus Check */}
      {profile.last_bonus_date !== new Date().toISOString().slice(0, 10) && (
        <GlassCard onClick={() => onNavigate('bonus')} className="bg-gradient-to-r from-accent-500/15 to-transparent border-accent-500/20">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-accent-500/20 flex items-center justify-center animate-float">
              <Gift className="w-6 h-6 text-accent-400" />
            </div>
            <div className="flex-1">
              <p className="font-semibold text-white">Daily Bonus Available!</p>
              <p className="text-xs text-white/50">Claim your free FCX now</p>
            </div>
            <Badge color="accent">Claim</Badge>
          </div>
        </GlassCard>
      )}

      {/* Recent Activity */}
      <div>
        <SectionHeader title="Recent Activity" action={
          <button onClick={() => onNavigate('wallet')} className="text-xs text-fcx-400 font-medium">View all</button>
        } />
        {loading ? (
          <SkeletonCard lines={3} />
        ) : recentTx.length > 0 ? (
          <div className="space-y-2">
            {recentTx.map((tx) => (
              <TransactionRow key={tx.id} tx={tx} />
            ))}
          </div>
        ) : (
          <GlassCard className="text-center py-8">
            <p className="text-sm text-white/40">No transactions yet. Start mining to earn FCX!</p>
          </GlassCard>
        )}
      </div>
    </div>
  );
}

function TransactionRow({ tx }: { tx: Transaction }) {
  const isPositive = tx.amount > 0;
  const iconMap: Record<string, typeof Coins> = {
    mining: Pickaxe,
    ad: Activity,
    task: ListChecks,
    bonus: Gift,
    referral: Users,
    withdrawal: ArrowUpFromLine,
    adjustment: Zap,
  };
  const Icon = iconMap[tx.type] || Coins;

  return (
    <GlassCard className="flex items-center gap-3 py-3">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${isPositive ? 'bg-success-500/10 text-success-400' : 'bg-error-500/10 text-error-400'}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-white truncate">{tx.description || tx.type}</p>
        <p className="text-xs text-white/40">{new Date(tx.created_at).toLocaleString()}</p>
      </div>
      <div className="text-right">
        <p className={`text-sm font-bold ${isPositive ? 'text-success-400' : 'text-error-400'}`}>
          {isPositive ? '+' : ''}{formatFCX(tx.amount)}
        </p>
        <p className="text-xs text-white/40">FCX</p>
      </div>
    </GlassCard>
  );
}

// Need to import ListChecks
import { ListChecks, ArrowUpFromLine } from 'lucide-react';
