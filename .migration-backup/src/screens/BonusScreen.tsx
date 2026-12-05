import { useEffect, useState, useCallback } from 'react';
import { Gift, Flame, Check, Calendar } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { GlassCard, Badge } from '../components/ui';
import { showToast } from '../components/ui/Toast';
import type { DailyBonus } from '../lib/types';

export function BonusScreen() {
  const { profile, settings, refreshProfile } = useAuth();
  const [bonuses, setBonuses] = useState<DailyBonus[]>([]);
  const [claiming, setClaiming] = useState(false);

  const load = useCallback(async () => {
    if (!profile) return;
    const { data } = await supabase
      .from('daily_bonuses')
      .select('*')
      .eq('user_id', profile.id)
      .order('claim_date', { ascending: false })
      .limit(30);
    setBonuses((data as DailyBonus[]) ?? []);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  async function claimBonus() {
    setClaiming(true);
    haptic('medium');
    try {
      const { data, error } = await supabase.rpc('claim_daily_bonus');
      if (error) throw error;
      if (data?.success) {
        hapticNotify('success');
        showToast('success', 'Bonus Claimed!', `+${formatFCX(data.reward)} FCX • Day ${data.day_number} streak!`);
        await refreshProfile();
        await load();
      } else {
        hapticNotify('warning');
        showToast('warning', 'Already Claimed', data?.error || 'Come back tomorrow!');
      }
    } catch {
      hapticNotify('error');
      showToast('error', 'Claim Failed', 'Please try again.');
    } finally {
      setClaiming(false);
    }
  }

  if (!profile || !settings) return null;

  const claimedToday = profile.last_bonus_date === new Date().toISOString().slice(0, 10);
  const currentStreak = profile.streak_days || 0;
  const todayDay = claimedToday ? currentStreak : currentStreak + 1;

  // 7-day bonus schedule
  const days = Array.from({ length: 7 }, (_, i) => {
    const dayNum = i + 1;
    const reward = Math.min(settings.daily_bonus_base * dayNum, settings.daily_bonus_max);
    const isClaimed = i < (claimedToday ? currentStreak : currentStreak);
    const isToday = dayNum === todayDay;
    const isFuture = dayNum > todayDay;
    return { dayNum, reward, isClaimed, isToday, isFuture };
  });

  return (
    <div className="space-y-4 pb-4">
      <div>
        <h1 className="text-2xl font-bold text-white">Daily Bonus</h1>
        <p className="text-sm text-white/50">Claim free FCX every day and build your streak</p>
      </div>

      {/* Streak Card */}
      <div className="glass-card-dark p-6 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-32 h-32 bg-accent-500/10 rounded-full blur-3xl" />
        <div className="relative text-center">
          <div className="w-20 h-20 mx-auto mb-3 rounded-3xl bg-gradient-to-br from-accent-500/20 to-accent-700/20 flex items-center justify-center animate-float">
            <Flame className="w-10 h-10 text-accent-400" />
          </div>
          <p className="text-4xl font-bold gradient-text-accent mb-1">{currentStreak}</p>
          <p className="text-sm text-white/50 mb-4">Day Streak</p>
          <button
            onClick={claimBonus}
            disabled={claiming || claimedToday}
            className={`w-full py-3 rounded-xl font-semibold transition-all ${
              claimedToday
                ? 'bg-white/5 text-white/30'
                : 'bg-gradient-to-r from-accent-400 to-accent-500 text-white active:scale-95 shadow-lg shadow-accent-500/30'
            }`}
          >
            {claiming ? 'Claiming...' : claimedToday ? '✓ Claimed Today' : 'Claim Daily Bonus'}
          </button>
          {!claimedToday && (
            <p className="text-xs text-white/40 mt-2">
              Today's reward: {formatFCX(Math.min(settings.daily_bonus_base * todayDay, settings.daily_bonus_max))} FCX
            </p>
          )}
        </div>
      </div>

      {/* 7-Day Calendar */}
      <div>
        <h3 className="text-sm font-semibold text-white/90 mb-3">7-Day Bonus Schedule</h3>
        <div className="grid grid-cols-4 gap-2">
          {days.map((day) => (
            <div
              key={day.dayNum}
              className={`glass-card-dark p-3 text-center relative ${
                day.isToday ? 'border-accent-500/40 bg-accent-500/5' : ''
              } ${day.isFuture ? 'opacity-40' : ''}`}
            >
              {day.isToday && <Badge color="accent" size="sm">Today</Badge>}
              <div className={`w-10 h-10 mx-auto rounded-xl flex items-center justify-center mb-2 ${
                day.isClaimed ? 'bg-success-500/10 text-success-400' : 'bg-white/5 text-white/30'
              }`}>
                {day.isClaimed ? <Check className="w-5 h-5" /> : <Gift className="w-5 h-5" />}
              </div>
              <p className="text-xs text-white/50">Day {day.dayNum}</p>
              <p className="text-sm font-bold text-white">{formatFCX(day.reward)}</p>
              <p className="text-[10px] text-white/40">FCX</p>
            </div>
          ))}
        </div>
      </div>

      {/* History */}
      {bonuses.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-white/90 mb-3">Recent Claims</h3>
          <div className="space-y-2">
            {bonuses.slice(0, 10).map((bonus) => (
              <GlassCard key={bonus.id} className="flex items-center gap-3 py-3">
                <div className="w-10 h-10 rounded-xl bg-accent-500/10 flex items-center justify-center">
                  <Calendar className="w-5 h-5 text-accent-400" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium text-white">Day {bonus.day_number} Bonus</p>
                  <p className="text-xs text-white/40">{new Date(bonus.claim_date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</p>
                </div>
                <Badge color="success" size="sm">+{formatFCX(bonus.reward_amount)}</Badge>
              </GlassCard>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
