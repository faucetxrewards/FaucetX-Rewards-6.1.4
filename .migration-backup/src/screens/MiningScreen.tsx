import { useEffect, useState, useCallback } from 'react';
import { Pickaxe, Zap, Clock, CheckCircle2, Play, Gift, TrendingUp, Flame } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatTimeRemaining } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { showAdsgramAd, showMonetagAd, isAdsgramReady, isMonetagReady } from '../lib/ads';
import { GlassCard, Badge, ProgressBar, StatCard } from '../components/ui';
import { showToast } from '../components/ui/Toast';
import { FCXCoin } from '../components/FCXCoin';
import type { MiningSession, AdView } from '../lib/types';

export function MiningScreen() {
  const { profile, settings, refreshProfile } = useAuth();
  const [session, setSession] = useState<MiningSession | null>(null);
  const [adViews, setAdViews] = useState<AdView[]>([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [watchingAd, setWatchingAd] = useState(false);
  const [adStep, setAdStep] = useState<'idle' | 'adsgram' | 'monetag' | 'done'>('idle');
  const [, setTick] = useState(0);

  const loadSession = useCallback(async () => {
    if (!profile) return;
    const { data } = await supabase
      .from('mining_sessions')
      .select('*')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    setSession(data as MiningSession | null);

    if (data && (data as MiningSession).status === 'active') {
      const { data: adData } = await supabase
        .from('ad_views')
        .select('*')
        .eq('mining_session_id', (data as MiningSession).id)
        .order('created_at', { ascending: true });
      setAdViews((adData as AdView[]) ?? []);
    } else {
      setAdViews([]);
    }
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  async function startMining() {
    if (!profile || !settings) return;
    setStarting(true);
    haptic('medium');
    try {
      const durationMs = settings.mining_duration_hours * 60 * 60 * 1000;
      const baseReward = settings.base_mining_reward * profile.mining_power;
      const { data, error } = await supabase
        .from('mining_sessions')
        .insert({
          user_id: profile.id,
          started_at: new Date().toISOString(),
          ends_at: new Date(Date.now() + durationMs).toISOString(),
          base_reward: baseReward,
          total_reward: baseReward,
          status: 'active',
        })
        .select('*')
        .single();
      if (error) throw error;
      setSession(data as MiningSession);
      setAdViews([]);
      hapticNotify('success');
      showToast('success', 'Mining Started!', `Come back in ${settings.mining_duration_hours} hours to claim your FCX.`);
    } catch {
      hapticNotify('error');
      showToast('error', 'Failed to Start', 'Please try again.');
    } finally {
      setStarting(false);
    }
  }

  async function watchAd() {
    if (!session || !settings) return;
    const maxAds = settings.max_ads_per_session || 10;
    if (session.ads_watched >= maxAds) {
      showToast('info', 'Max Ads Reached', `You've already watched ${maxAds} ads for this session.`);
      return;
    }

    setWatchingAd(true);
    setAdStep('adsgram');
    haptic('medium');

    try {
      const { data: newAdView, error: insertError } = await supabase
        .from('ad_views')
        .insert({
          user_id: profile!.id,
          mining_session_id: session.id,
          adsgram_verified: false,
          monetag_verified: false,
        })
        .select('*')
        .single();
      if (insertError) throw insertError;

      const currentAdView = newAdView as AdView;

      const adsgramOk = await showAdsgramAd();
      if (!adsgramOk) {
        showToast('warning', 'Adsgram Unavailable', 'Skipping to next ad provider...');
      }

      const { error: adsgramError } = await supabase.rpc('verify_ad_view', {
        p_ad_view_id: currentAdView.id,
        p_provider: 'adsgram',
      });
      if (adsgramError) throw adsgramError;

      setAdStep('monetag');
      haptic('light');

      const monetagOk = await showMonetagAd(profile!.telegram_id.toString());
      if (!monetagOk) {
        showToast('warning', 'Monetag Unavailable', 'Ad may not have loaded. Please try again later.');
      }

      const { data: result, error: monetagError } = await supabase.rpc('verify_ad_view', {
        p_ad_view_id: currentAdView.id,
        p_provider: 'monetag',
      });
      if (monetagError) throw monetagError;

      setAdStep('done');
      hapticNotify('success');

      if (result?.rewarded) {
        const remaining = maxAds - (session.ads_watched + 1);
        showToast(
          'success',
          'Ad Reward Earned!',
          `+${formatFCX(result.reward)} FCX.${remaining > 0 ? ` ${remaining} ad${remaining > 1 ? 's' : ''} remaining.` : ' All ads watched!'}`,
        );
        await refreshProfile();
        await loadSession();
      } else {
        showToast('info', 'Ad Verified', 'Waiting for second provider verification.');
      }
    } catch {
      hapticNotify('error');
      showToast('error', 'Ad Failed', 'Could not verify ad. Please try again.');
    } finally {
      setWatchingAd(false);
      setTimeout(() => setAdStep('idle'), 2000);
    }
  }

  async function claimMining() {
    if (!session) return;
    setClaiming(true);
    haptic('medium');
    try {
      const { data, error } = await supabase.rpc('claim_mining', { p_session_id: session.id });
      if (error) throw error;
      if (data?.success) {
        hapticNotify('success');
        showToast('success', 'Mining Claimed!', `+${formatFCX(data.reward)} FCX added to your wallet.`);
        await refreshProfile();
        await loadSession();
      } else {
        hapticNotify('warning');
        showToast('warning', 'Cannot Claim', data?.error || 'Mining not ready yet.');
      }
    } catch {
      hapticNotify('error');
      showToast('error', 'Claim Failed', 'Please try again.');
    } finally {
      setClaiming(false);
    }
  }

  if (loading || !profile || !settings) {
    return (
      <div className="space-y-3">
        <div className="skeleton h-48 rounded-2xl" />
        <div className="skeleton h-32 rounded-2xl" />
      </div>
    );
  }

  const isActive = session?.status === 'active';
  const isCompleted = session && (session.status === 'completed' || (session.status === 'active' && Date.now() >= new Date(session.ends_at).getTime()));
  const isClaimed = session?.status === 'claimed';
  const elapsed = session ? Date.now() - new Date(session.started_at).getTime() : 0;
  const totalDur = session ? new Date(session.ends_at).getTime() - new Date(session.started_at).getTime() : 0;
  const miningProgress = totalDur > 0 ? Math.min(100, (elapsed / totalDur) * 100) : 0;

  const maxAds = settings.max_ads_per_session || 10;
  const adsWatched = session?.ads_watched ?? 0;
  const adsRemaining = Math.max(0, maxAds - adsWatched);
  const adsProgress = maxAds > 0 ? (adsWatched / maxAds) * 100 : 0;

  return (
    <div className="space-y-4 pb-4">
      <div className="text-center py-2">
        <h1 className="text-2xl font-bold text-white mb-1">Cloud Mining</h1>
        <p className="text-sm text-white/50">Mine FCX coins every {settings.mining_duration_hours} hours</p>
      </div>

      {!session || isClaimed ? (
        <div className="glass-card-dark p-8 text-center relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-fcx-500/10 to-transparent" />
          <div className="relative">
            <div className="w-24 h-24 mx-auto mb-4 rounded-3xl bg-gradient-to-br from-fcx-500/20 to-fcx-700/20 flex items-center justify-center animate-float">
              <Pickaxe className="w-12 h-12 text-fcx-400" />
            </div>
            <h2 className="text-xl font-bold text-white mb-2">Ready to Mine</h2>
            <p className="text-sm text-white/50 mb-1">Base reward: {formatFCX(settings.base_mining_reward * profile.mining_power)} FCX</p>
            <p className="text-sm text-white/50 mb-6">Duration: {settings.mining_duration_hours} hours</p>
            <button onClick={startMining} disabled={starting} className="btn-primary w-full">
              {starting ? 'Starting...' : 'Start Mining'}
            </button>
          </div>
        </div>
      ) : isActive && !isCompleted ? (
        <div className="glass-card-dark p-6 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-32 h-32 bg-fcx-500/10 rounded-full blur-3xl animate-pulse" />
          <div className="relative">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <div className="w-12 h-12 rounded-xl bg-fcx-500/20 flex items-center justify-center">
                  <Pickaxe className="w-6 h-6 text-fcx-400 animate-pulse" />
                </div>
                <div>
                  <p className="font-semibold text-white">Mining in Progress</p>
                  <Badge color="success" size="sm">
                    <span className="w-1.5 h-1.5 rounded-full bg-success-400 animate-pulse" />
                    Active
                  </Badge>
                </div>
              </div>
            </div>

            <div className="text-center py-4">
              <div className="flex items-center justify-center gap-2 mb-2">
                <Clock className="w-5 h-5 text-white/40" />
                <span className="text-3xl font-bold text-white tabular-nums tracking-wider">
                  {formatTimeRemaining(session.ends_at)}
                </span>
              </div>
              <p className="text-xs text-white/40">Time remaining</p>
            </div>

            <ProgressBar value={miningProgress} max={100} className="mb-4" />

            <div className="flex items-center justify-between text-sm mb-4">
              <span className="text-white/50">Pending reward</span>
              <div className="flex items-center gap-1">
                <FCXCoin size={16} />
                <span className="font-bold text-white">{formatFCX(session.total_reward)} FCX</span>
              </div>
            </div>

            {session.boost_multiplier > 1 && (
              <div className="flex items-center gap-1.5 text-xs text-accent-400 mb-4">
                <Flame className="w-3.5 h-3.5" />
                <span>Boosted: {session.boost_multiplier.toFixed(1)}x multiplier</span>
              </div>
            )}

            <div className="border-t border-white/10 pt-4">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-accent-400" />
                  <p className="text-sm font-medium text-white">Boost with Ads</p>
                </div>
                {adsWatched > 0 && (
                  <span className="text-xs text-white/40">{adsWatched}/{maxAds} watched</span>
                )}
              </div>

              {adsWatched > 0 && (
                <div className="mb-3">
                  <ProgressBar value={adsProgress} max={100} color="accent" />
                </div>
              )}

              <p className="text-xs text-white/40 mb-3">
                {adsRemaining > 0
                  ? `Watch ads to boost your reward by ${settings.ad_boost_multiplier}x per ad. ${adsRemaining} ad${adsRemaining > 1 ? 's' : ''} remaining.`
                  : 'All ads watched for this session!'}
              </p>

              {(!isAdsgramReady() && !isMonetagReady()) && adsRemaining > 0 && (
                <p className="text-xs text-warning-400/60 mb-3">Ad providers loading... If ads don't appear, try again in a moment.</p>
              )}

              {adsRemaining === 0 ? (
                <div className="flex items-center gap-2 p-3 rounded-xl bg-success-500/10 text-success-400 text-sm">
                  <CheckCircle2 className="w-5 h-5" />
                  All {maxAds} ads watched! Multiplier: {session.boost_multiplier.toFixed(1)}x
                </div>
              ) : watchingAd ? (
                <div className="p-4 rounded-xl bg-accent-500/10 border border-accent-500/20">
                  <div className="flex items-center gap-3 mb-3">
                    {adStep === 'adsgram' && (
                      <>
                        <div className="w-8 h-8 rounded-lg bg-accent-500/20 flex items-center justify-center animate-pulse">
                          <Play className="w-4 h-4 text-accent-400" />
                        </div>
                        <div>
                          <p className="text-sm font-medium text-white">Playing Adsgram...</p>
                          <p className="text-xs text-white/40">Ad {adsWatched + 1} of {maxAds}</p>
                        </div>
                      </>
                    )}
                    {adStep === 'monetag' && (
                      <>
                        <CheckCircle2 className="w-5 h-5 text-success-400" />
                        <div className="flex-1" />
                        <div className="w-8 h-8 rounded-lg bg-accent-500/20 flex items-center justify-center animate-pulse">
                          <Play className="w-4 h-4 text-accent-400" />
                        </div>
                        <p className="text-sm font-medium text-white">Playing Monetag...</p>
                      </>
                    )}
                    {adStep === 'done' && (
                      <>
                        <CheckCircle2 className="w-5 h-5 text-success-400" />
                        <p className="text-sm font-medium text-white">Ads completed!</p>
                      </>
                    )}
                  </div>
                  <ProgressBar value={50} max={100} color="accent" />
                </div>
              ) : (
                <button onClick={watchAd} className="btn-accent w-full">
                  <span className="flex items-center justify-center gap-2">
                    <Play className="w-4 h-4" />
                    Watch Ad to Boost ({adsRemaining} left)
                  </span>
                </button>
              )}

              {adViews.length > 0 && !watchingAd && adsRemaining > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {Array.from({ length: maxAds }, (_, i) => (
                    <div
                      key={i}
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold ${
                        i < adsWatched
                          ? 'bg-success-500/20 text-success-400'
                          : 'bg-white/5 text-white/30'
                      }`}
                    >
                      {i < adsWatched ? <CheckCircle2 className="w-3.5 h-3.5" /> : i + 1}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : isCompleted ? (
        <div className="glass-card-dark p-8 text-center relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-success-500/10 to-transparent" />
          <div className="relative">
            <div className="w-24 h-24 mx-auto mb-4 rounded-3xl bg-gradient-to-br from-success-500/20 to-success-700/20 flex items-center justify-center animate-float">
              <Gift className="w-12 h-12 text-success-400" />
            </div>
            <h2 className="text-xl font-bold text-white mb-2">Mining Complete!</h2>
            <p className="text-sm text-white/50 mb-1">Your reward is ready to claim</p>
            <div className="flex items-center justify-center gap-2 mb-6">
              <FCXCoin size={24} />
              <span className="text-3xl font-bold gradient-text-accent">{formatFCX(session.total_reward)}</span>
              <span className="text-lg text-white/40">FCX</span>
            </div>
            {session.ads_watched > 0 && (
              <p className="text-xs text-accent-400 mb-4">
                <Flame className="w-3.5 h-3.5 inline mr-1" />
                {session.ads_watched} ad{session.ads_watched > 1 ? 's' : ''} watched — {session.boost_multiplier.toFixed(1)}x boost
              </p>
            )}
            <button onClick={claimMining} disabled={claiming} className="btn-primary w-full">
              {claiming ? 'Claiming...' : 'Claim Reward'}
            </button>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={<TrendingUp className="w-5 h-5" />} label="Mining Level" value={`Lv. ${profile.mining_level}`} color="fcx" />
        <StatCard icon={<Pickaxe className="w-5 h-5" />} label="Mining Power" value={`${profile.mining_power.toFixed(1)}x`} color="accent" />
        <StatCard icon={<FCXCoin size={20} />} label="Total Mines" value={profile.total_mines.toString()} color="success" />
        <StatCard icon={<Zap className="w-5 h-5" />} label="Ads Watched" value={profile.total_ads_watched.toString()} color="warning" />
      </div>

      <GlassCard className="bg-gradient-to-br from-white/5 to-transparent">
        <h3 className="font-semibold text-white mb-3 text-sm">How Mining Works</h3>
        <div className="space-y-3">
          {[
            { icon: Pickaxe, title: 'Start a Session', desc: `Begin a ${settings.mining_duration_hours}-hour mining cycle` },
            { icon: Zap, title: 'Boost with Ads', desc: `Watch up to ${maxAds} ads to multiply your rewards` },
            { icon: Gift, title: 'Claim Your FCX', desc: 'Collect your coins when mining completes' },
          ].map((step, i) => {
            const Icon = step.icon;
            return (
              <div key={i} className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-fcx-500/10 flex items-center justify-center flex-shrink-0">
                  <Icon className="w-4 h-4 text-fcx-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-white">{step.title}</p>
                  <p className="text-xs text-white/40">{step.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </GlassCard>
    </div>
  );
}
