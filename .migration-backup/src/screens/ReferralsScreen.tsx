import { useEffect, useState, useCallback } from 'react';
import { Users, Gift, Copy, Check, Share2, Award } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, getDisplayName } from '../lib/format';
import { haptic } from '../lib/telegram';
import { GlassCard, StatCard, Badge, EmptyState } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import { showToast } from '../components/ui/Toast';
import type { Profile, Referral } from '../lib/types';

export function ReferralsScreen() {
  const { profile, settings } = useAuth();
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [referredProfiles, setReferredProfiles] = useState<Map<string, Profile>>(new Map());
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (!profile) return;
    const { data } = await supabase
      .from('referrals')
      .select('*')
      .eq('referrer_id', profile.id)
      .order('created_at', { ascending: false });
    const refs = (data as Referral[]) ?? [];
    setReferrals(refs);

    // Fetch referred profiles
    if (refs.length > 0) {
      const ids = refs.map((r) => r.referred_id);
      const { data: profiles } = await supabase
        .from('profiles')
        .select('*')
        .in('id', ids);
      const map = new Map<string, Profile>();
      (profiles as Profile[])?.forEach((p) => map.set(p.id, p));
      setReferredProfiles(map);
    }
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  if (!profile || !settings) return <SkeletonList count={3} />;

  const referralLink = `https://t.me/FaucetXBot?start=ref_${profile.referral_code}`;

  async function copyLink() {
    haptic('light');
    try {
      await navigator.clipboard.writeText(referralLink);
      setCopied(true);
      showToast('success', 'Copied!', 'Referral link copied to clipboard.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('error', 'Copy Failed', 'Could not copy to clipboard.');
    }
  }

  function shareLink() {
    haptic('light');
    const text = `Join FaucetX Rewards and start earning FCX coins! Use my referral link: ${referralLink}`;
    if (navigator.share) {
      navigator.share({ title: 'FaucetX Rewards', text, url: referralLink }).catch(() => {});
    } else {
      copyLink();
    }
  }

  return (
    <div className="space-y-4 pb-4">
      <div>
        <h1 className="text-2xl font-bold text-white">Referrals</h1>
        <p className="text-sm text-white/50">Invite friends and earn FCX together</p>
      </div>

      {/* Referral Link Card */}
      <div className="glass-card-dark p-6 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-32 h-32 bg-success-500/10 rounded-full blur-3xl" />
        <div className="relative">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-12 h-12 rounded-xl bg-success-500/20 flex items-center justify-center">
              <Gift className="w-6 h-6 text-success-400" />
            </div>
            <div>
              <h2 className="font-bold text-white">Invite & Earn</h2>
              <p className="text-xs text-white/50">Get {formatFCX(settings.referral_reward_referrer)} FCX per friend</p>
            </div>
          </div>

          <div className="glass-card-dark p-3 mb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs text-white/40 flex-shrink-0">Code:</span>
                <span className="font-mono font-bold text-fcx-400 truncate">{profile.referral_code}</span>
              </div>
              <button onClick={copyLink} className="p-2 rounded-lg bg-white/5 hover:bg-white/10 active:scale-95 transition-all">
                {copied ? <Check className="w-4 h-4 text-success-400" /> : <Copy className="w-4 h-4 text-white/60" />}
              </button>
            </div>
          </div>

          <div className="glass-card-dark p-3 mb-4">
            <p className="text-xs text-white/40 mb-1">Your referral link:</p>
            <p className="text-xs text-white/60 truncate font-mono">{referralLink}</p>
          </div>

          <div className="flex gap-2">
            <button onClick={copyLink} className="btn-secondary flex-1 text-sm py-2.5">
              <span className="flex items-center justify-center gap-2">
                <Copy className="w-4 h-4" /> Copy
              </span>
            </button>
            <button onClick={shareLink} className="btn-primary flex-1 text-sm py-2.5">
              <span className="flex items-center justify-center gap-2">
                <Share2 className="w-4 h-4" /> Share
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={<Users className="w-5 h-5" />} label="Total Referrals" value={profile.referral_count.toString()} color="success" />
        <StatCard icon={<Award className="w-5 h-5" />} label="Earned from Refs" value={`${formatFCX(referrals.reduce((sum, r) => sum + r.referrer_reward, 0))} FCX`} color="accent" />
      </div>

      {/* How it works */}
      <GlassCard className="bg-gradient-to-br from-success-500/5 to-transparent">
        <h3 className="text-sm font-semibold text-white mb-3">How Referrals Work</h3>
        <div className="space-y-3">
          {[
            { step: '1', title: 'Share your link', desc: `Friends join using your referral code` },
            { step: '2', title: 'You earn FCX', desc: `Get ${formatFCX(settings.referral_reward_referrer)} FCX for each referral` },
            { step: '3', title: 'They earn too', desc: `They get ${formatFCX(settings.referral_reward_referred)} FCX as signup bonus` },
          ].map((item) => (
            <div key={item.step} className="flex items-start gap-3">
              <div className="w-7 h-7 rounded-full bg-success-500/20 flex items-center justify-center flex-shrink-0">
                <span className="text-xs font-bold text-success-400">{item.step}</span>
              </div>
              <div>
                <p className="text-sm font-medium text-white">{item.title}</p>
                <p className="text-xs text-white/40">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </GlassCard>

      {/* Referred Users */}
      <div>
        <h3 className="text-sm font-semibold text-white/90 mb-3">Your Referrals</h3>
        {loading ? (
          <SkeletonList count={3} />
        ) : referrals.length === 0 ? (
          <EmptyState
            icon={<Users className="w-8 h-8" />}
            title="No Referrals Yet"
            message="Share your referral link to start earning FCX from friends."
          />
        ) : (
          <div className="space-y-2">
            {referrals.map((ref) => {
              const p = referredProfiles.get(ref.referred_id);
              return (
                <GlassCard key={ref.id} className="flex items-center gap-3 py-3">
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-fcx-500/20 to-fcx-700/20 flex items-center justify-center text-sm font-bold text-fcx-400">
                    {(p?.first_name?.[0] || '?').toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-white truncate">{getDisplayName(p?.first_name, p?.last_name, p?.username)}</p>
                    <p className="text-xs text-white/40">Joined {new Date(ref.created_at).toLocaleDateString()}</p>
                  </div>
                  <Badge color="success" size="sm">+{formatFCX(ref.referrer_reward)}</Badge>
                </GlassCard>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
