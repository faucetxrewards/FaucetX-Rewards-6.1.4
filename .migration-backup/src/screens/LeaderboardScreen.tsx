import { useEffect, useState, useCallback } from 'react';
import { Trophy, Medal, Crown, Coins, Pickaxe, Users, Flame } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, getDisplayName } from '../lib/format';
import { haptic } from '../lib/telegram';
import { GlassCard, Badge, EmptyState } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import type { LeaderboardEntry } from '../lib/types';

type SortBy = 'wallet_balance' | 'total_earned' | 'referral_count' | 'mining_level';

export function LeaderboardScreen() {
  const { profile } = useAuth();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<SortBy>('wallet_balance');

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('leaderboard_view')
      .select('*')
      .order('wallet_balance', { ascending: false })
      .limit(100);
    if (!error && data) {
      setEntries(data as LeaderboardEntry[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function getSorted(): LeaderboardEntry[] {
    const sorted = [...entries];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'total_earned': return b.total_earned - a.total_earned;
        case 'referral_count': return b.referral_count - a.referral_count;
        case 'mining_level': return b.mining_level - a.mining_level;
        default: return b.wallet_balance - a.wallet_balance;
      }
    });
    return sorted;
  }

  const sorted = getSorted();
  const myRank = sorted.findIndex((e) => e.id === profile?.id) + 1;
  const top3 = sorted.slice(0, 3);
  const rest = sorted.slice(3, 50);

  const sortOptions: { key: SortBy; label: string; icon: typeof Coins }[] = [
    { key: 'wallet_balance', label: 'Balance', icon: Coins },
    { key: 'total_earned', label: 'Earned', icon: Trophy },
    { key: 'referral_count', label: 'Referrals', icon: Users },
    { key: 'mining_level', label: 'Level', icon: Pickaxe },
  ];

  if (loading) return <SkeletonList count={5} />;

  return (
    <div className="space-y-4 pb-4">
      <div>
        <h1 className="text-2xl font-bold text-white">Leaderboard</h1>
        <p className="text-sm text-white/50">Top FaucetX miners and earners</p>
      </div>

      {/* Sort Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {sortOptions.map((opt) => {
          const Icon = opt.icon;
          return (
            <button
              key={opt.key}
              onClick={() => { haptic('light'); setSortBy(opt.key); }}
              className={`px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all flex-shrink-0 ${
                sortBy === opt.key ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* My Rank */}
      {myRank > 0 && (
        <GlassCard className="bg-gradient-to-r from-fcx-500/10 to-transparent border-fcx-500/20">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-fcx-500/20 flex items-center justify-center font-bold text-fcx-400">
              #{myRank}
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium text-white">Your Rank</p>
              <p className="text-xs text-white/50">{getDisplayName(profile?.first_name, profile?.last_name, profile?.username)}</p>
            </div>
            <div className="text-right">
              <p className="text-sm font-bold text-fcx-400">{formatFCX(profile?.wallet_balance ?? 0)}</p>
              <p className="text-xs text-white/40">FCX</p>
            </div>
          </div>
        </GlassCard>
      )}

      {/* Top 3 Podium */}
      {top3.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {/* 2nd */}
          {top3[1] && <PodiumCard entry={top3[1]} place={2} />}
          {/* 1st */}
          {top3[0] && <PodiumCard entry={top3[0]} place={1} />}
          {/* 3rd */}
          {top3[2] && <PodiumCard entry={top3[2]} place={3} />}
        </div>
      )}

      {/* Rest of leaderboard */}
      {rest.length === 0 && top3.length === 0 ? (
        <EmptyState icon={<Trophy className="w-8 h-8" />} title="No Data Yet" message="Be the first to earn FCX and claim the top spot!" />
      ) : (
        <div className="space-y-2">
          {rest.map((entry) => {
            const isMe = entry.id === profile?.id;
            return (
              <GlassCard key={entry.id} className={`flex items-center gap-3 py-3 ${isMe ? 'border-fcx-500/30 bg-fcx-500/5' : ''}`}>
                <div className="w-8 h-8 rounded-lg bg-white/5 flex items-center justify-center text-xs font-bold text-white/40">
                  {entry.rank}
                </div>
                <div className="w-9 h-9 rounded-full bg-gradient-to-br from-fcx-500/20 to-fcx-700/20 flex items-center justify-center text-sm font-bold text-fcx-400">
                  {(entry.first_name?.[0] || entry.username?.[0] || '?').toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">
                    {getDisplayName(entry.first_name, null, entry.username)}
                    {isMe && <Badge color="fcx" size="sm">You</Badge>}
                  </p>
                  <div className="flex items-center gap-3 text-xs text-white/40">
                    <span className="flex items-center gap-1"><Pickaxe className="w-3 h-3" />Lv.{entry.mining_level}</span>
                    <span className="flex items-center gap-1"><Users className="w-3 h-3" />{entry.referral_count}</span>
                    <span className="flex items-center gap-1"><Flame className="w-3 h-3" />{entry.streak_days}d</span>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-sm font-bold text-accent-400">{formatFCX(entry.wallet_balance)}</p>
                  <p className="text-xs text-white/40">FCX</p>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PodiumCard({ entry, place }: { entry: LeaderboardEntry; place: number }) {
  const config = {
    1: { icon: Crown, color: 'text-accent-400 bg-accent-500/20', border: 'border-accent-500/30', height: 'mt-0', label: '1st' },
    2: { icon: Medal, color: 'text-slate-300 bg-slate-500/20', border: 'border-slate-500/30', height: 'mt-4', label: '2nd' },
    3: { icon: Medal, color: 'text-orange-400 bg-orange-500/20', border: 'border-orange-500/30', height: 'mt-6', label: '3rd' },
  };
  const c = config[place as 1 | 2 | 3];
  const Icon = c.icon;

  return (
    <div className={`${c.height}`}>
      <div className={`glass-card-dark p-3 text-center ${c.border} border`}>
        <div className={`w-12 h-12 mx-auto rounded-full ${c.color} flex items-center justify-center mb-2`}>
          <Icon className="w-6 h-6" />
        </div>
        <p className="text-xs font-medium text-white truncate">{getDisplayName(entry.first_name, null, entry.username)}</p>
        <p className="text-sm font-bold text-accent-400 mt-1">{formatFCX(entry.wallet_balance)}</p>
        <p className="text-[10px] text-white/40">{c.label} Place</p>
      </div>
    </div>
  );
}
