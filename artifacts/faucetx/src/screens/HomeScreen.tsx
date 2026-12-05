import { useEffect, useState } from 'react';
import { Pickaxe, TrendingUp, Gift, Users, Zap, Activity, ListChecks, Trophy, Megaphone, ClipboardList } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatUSD, fcxToUsd } from '../lib/format';
import { haptic, openExternalLink } from '../lib/telegram';
import { FCXCoin } from '../components/FCXCoin';
import { FCXAmount } from '../components/FCXAmount';
import { GlassCard, StatCard, SectionHeader, AnimatedNumber } from '../components/ui';
import { SkeletonCard } from '../components/ui/Skeleton';
import type { AppView, MiningSession, Transaction } from '../lib/types';
import { ArrowUpFromLine } from 'lucide-react';
import { Coins } from 'lucide-react';
import { DailyMissionsSection } from '../components/DailyMissionsSection';
import { AppHeader, BalanceCard, ChannelButtons, QuickActionTile, RecentActivityItem } from '../components/AppTheme';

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
  const officialChannelUrl = settings?.telegram_official_channel_url?.trim() || 'https://t.me/FaucetX_officials';
  const paymentChannelUrl = settings?.telegram_payment_channel_url?.trim() || 'https://t.me/faucetx_pay';

  const quickActions = [
    { icon: <Gift className="h-5 w-5" />, label: 'Daily Bonus', view: 'bonus' as AppView, accent: 'violet' as const },
    { icon: <ListChecks className="h-5 w-5" />, label: 'Earn', view: 'tasks' as AppView, accent: 'cyan' as const },
    { icon: <Trophy className="h-5 w-5" />, label: 'Leaderboard', view: 'leaderboard' as AppView, accent: 'blue' as const },
    { icon: <Users className="h-5 w-5" />, label: 'Referrals', view: 'referrals' as AppView, accent: 'violet' as const },
    ...(settings?.advertising_enabled !== false ? [{ icon: <Megaphone className="h-5 w-5" />, label: 'Advertise', view: 'advertiser' as AppView, accent: 'cyan' as const }] : []),
    { icon: <ClipboardList className="h-5 w-5" />, label: 'Task', view: 'earn-tasks' as AppView, accent: 'blue' as const },
  ];

  const miningProgress = activeSession?.status === 'active'
    ? Math.max(0, Math.min(10, Math.floor(
        ((Date.now() - new Date(activeSession.started_at).getTime()) /
          (new Date(activeSession.ends_at).getTime() - new Date(activeSession.started_at).getTime())) * 10,
      )))
    : 0;

  return (
    <div className="space-y-5 pb-4">
      <AppHeader
        avatar={profile.photo_url}
        initials={profile.first_name?.[0] || profile.username?.[0] || 'U'}
        greeting={`Hi, ${profile.first_name || profile.username}`}
        onNotifications={() => onNavigate('notifications')}
        unreadCount={unreadCount}
      />

      {/* Balance Card */}
      <BalanceCard
        label={<><FCXCoin size={16} />Available Balance</>}
        amount={
            <FCXAmount
              size={44}
              value={<AnimatedNumber value={profile.wallet_balance} formatFn={formatFCX} />}
              className="items-baseline justify-center gap-2 text-[42px] font-extrabold tracking-tight text-white"
              amountClassName="font-extrabold"
              symbolClassName="text-lg font-semibold text-cyan-100"
            />
        }
        usdValue={<>≈ <AnimatedNumber value={usdValue} formatFn={formatUSD} /></>}
        progress={miningProgress}
        onMiningClick={() => onNavigate('mining')}
      />

      <ChannelButtons
        onOfficial={() => {
            haptic('light');
            openExternalLink(officialChannelUrl);
        }}
        onPayment={() => {
            haptic('light');
            openExternalLink(paymentChannelUrl);
        }}
      />

      {/* Swipeable shortcuts */}
      <div
        role="region"
        aria-label="Quick shortcuts"
        className="-mx-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-2"
      >
        {quickActions.map((action) => (
          <div key={action.label} className="w-[116px] shrink-0 snap-start">
            <QuickActionTile
              icon={action.icon}
              accent={action.accent}
              label={action.label}
              onClick={() => {
                haptic('light');
                onNavigate(action.view);
              }}
            />
          </div>
        ))}
      </div>

      <DailyMissionsSection onNavigate={onNavigate} />

      {/* Stats Row */}
      <div className="grid grid-cols-2 gap-2.5">
        <StatCard
          icon={<TrendingUp className="w-5 h-5" />}
          label="Total Earned"
          value={
            <FCXAmount
              amount={profile.total_earned}
              size={16}
              className="gap-1 whitespace-nowrap"
              amountClassName="text-[21px] font-bold text-white"
              symbolClassName="text-sm font-medium text-muted"
            />
          }
          color="success"
        />
        <StatCard icon={<Users className="w-5 h-5" />} label="Referrals" value={profile.referral_count.toString()} color="fcx" />
      </div>

      {/* Recent Activity */}
      <div>
        <SectionHeader title="Recent Activity" action={
          <button onClick={() => onNavigate('wallet')} className="text-xs font-bold text-brand-violet transition-colors hover:text-brand-cyan">View All</button>
        } />
        {loading ? (
          <SkeletonCard lines={3} />
        ) : recentTx.length > 0 ? (
          <div className="space-y-3">
            {recentTx.map((tx) => (
              <TransactionRow key={tx.id} tx={tx} />
            ))}
          </div>
        ) : (
          <GlassCard className="text-center py-8">
            <p className="text-sm text-muted">No transactions yet. Start mining to earn FCX!</p>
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
      <RecentActivityItem
        icon={<Icon className="h-5 w-5" />}
        title={tx.description || tx.type}
        date={new Date(tx.created_at).toLocaleString()}
        reward={
          <FCXAmount
          amount={tx.amount}
          size={16}
          prefix={isPositive ? '+' : ''}
          className={`justify-end text-base font-extrabold tracking-tight ${isPositive ? 'text-brand-cyan' : 'text-brand-violet'}`}
          symbolClassName="text-xs font-medium text-muted"
          />
        }
      />
  );
}