import { useEffect, useState, useCallback } from 'react';
import { Gift, Flame, Check, Calendar, ArrowLeft } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX } from '../lib/format';
import { FCXAmount } from '../components/FCXAmount';
import { haptic, hapticNotify } from '../lib/telegram';
import { openMonetagDirectLink } from '../lib/monetag';
import { GlassCard, Badge, AnimatedNumber } from '../components/ui';
import { showToast } from '../components/ui/Toast';
import type { AppView, DailyBonus } from '../lib/types';
import { motion } from 'framer-motion';

export function BonusScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings, refreshProfile } = useAuth();
  const [bonuses, setBonuses] = useState<DailyBonus[]>([]);
  const [claiming, setClaiming] = useState(false);
  const [justClaimed, setJustClaimed] = useState(false);
  const [claimAmount, setClaimAmount] = useState(0);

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
        openMonetagDirectLink();
        setClaimAmount(data.reward);
        setJustClaimed(true);
        setTimeout(() => setJustClaimed(false), 3000);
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
    <div className="space-y-6 pb-4">
      <div className="flex items-center gap-4">
        <button
          onClick={() => { haptic('light'); onNavigate('home'); }}
          className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all text-white"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">Daily Rewards</h1>
          <p className="text-sm text-muted">Maintain your streak</p>
        </div>
      </div>

      {/* Hero Streak Card */}
      <div className="relative overflow-hidden rounded-[24px] border border-violetLine bg-violetCard p-8 text-center">
        
        <div className="relative z-10">
          <div className="mx-auto mb-4 flex h-24 w-24 items-center justify-center rounded-full border border-white/15 bg-white/10">
            <Flame className="w-12 h-12 text-white" />
          </div>
          
          <div className="flex items-center justify-center gap-2 mb-1">
            <span className="text-6xl font-extrabold text-white tracking-tighter ">{currentStreak}</span>
            <span className="text-xl font-bold text-white/80">Days</span>
          </div>
          <p className="text-sm text-white/80 font-bold uppercase tracking-widest mb-6">Current Streak</p>

          {justClaimed ? (
            <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="bg-white rounded-xl py-4 flex flex-col items-center">
              <Check className="w-8 h-8 text-brand-success mb-1" />
              <FCXAmount amount={claimAmount} size={22} prefix="+" className="text-brand-success font-extrabold text-xl" />
            </motion.div>
          ) : (
            <button
              onClick={claimBonus}
              disabled={claiming || claimedToday}
              className={`w-full py-4 rounded-xl font-extrabold text-lg transition-all ${
                claimedToday
                  ? 'bg-black/20 text-white/50 cursor-not-allowed'
                  : 'bg-white text-brand-violet active:scale-95 '
              }`}
            >
              {claiming ? 'Claiming...' : claimedToday ? 'Come Back Tomorrow' : 'Claim Daily Reward'}
            </button>
          )}
          {!claimedToday && (
            <p className="text-xs text-white/80 font-medium mt-3">
               Next reward:{' '}
               <FCXAmount
                 amount={Math.min(settings.daily_bonus_base * todayDay, settings.daily_bonus_max)}
                 size={13}
                 className="font-bold"
               />
            </p>
          )}
        </div>
      </div>

      {/* 7-Day Calendar Strip */}
      <div>
        <h3 className="text-lg font-bold text-white mb-4">7-Day Journey</h3>
        <div className="flex gap-2 overflow-x-auto pb-4 scrollbar-hide -mx-4 px-4 snap-x">
          {days.map((day, i) => (
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: i * 0.05 }}
              key={day.dayNum}
              className={`snap-center flex-shrink-0 w-24 rounded-[20px] p-4 flex flex-col items-center border transition-all ${
                day.isToday && !claimedToday
                  ? 'bg-brand-violet/15 border-cardLine '
                  : day.isClaimed
                  ? 'bg-brand-success/10 border-brand-success/35 opacity-80'
                  : 'bg-white/5 border-white/10 opacity-50'
              }`}
            >
              <p className={`text-xs font-bold uppercase tracking-widest mb-3 ${day.isToday && !claimedToday ? 'text-brand-violet' : 'text-muted'}`}>
                Day {day.dayNum}
              </p>
              <div className={`w-12 h-12 rounded-full flex items-center justify-center mb-3 ${
                day.isClaimed ? 'bg-brand-success/15 text-white' :
                day.isToday && !claimedToday ? 'bg-brand-violet/15 text-brand-violet' :
                'bg-white/10 text-muted'
              }`}>
                {day.isClaimed ? <Check className="w-6 h-6" /> : <Gift className="w-6 h-6" />}
              </div>
               <FCXAmount amount={day.reward} size={13} className={`text-sm font-bold ${day.isClaimed ? 'text-brand-success' : 'text-white'}`} />
            </motion.div>
          ))}
        </div>
      </div>

      {/* Claim History */}
      {bonuses.length > 0 && (
        <div>
          <h3 className="text-lg font-bold text-white mb-3">Recent Claims</h3>
          <div className="space-y-3">
            {bonuses.slice(0, 10).map((bonus) => (
              <GlassCard key={bonus.id} className="flex items-center gap-4 py-4 px-4">
                <div className="w-12 h-12 rounded-full bg-brand-violet/15 flex items-center justify-center border border-cardLine">
                  <Calendar className="w-5 h-5 text-brand-violet" />
                </div>
                <div className="flex-1">
                  <p className="text-base font-bold text-white">Day {bonus.day_number} Reward</p>
                  <p className="text-xs text-muted mt-0.5">{new Date(bonus.claim_date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</p>
                </div>
                <Badge color="success"><FCXAmount amount={bonus.reward_amount} size={12} prefix="+" /></Badge>
              </GlassCard>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}