import { useEffect, useState, useCallback } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  Check,
  ChevronRight,
  CircleDollarSign,
  Copy,
  Clock3,
  Gift,
  Link2,
  Share2,
  Sparkles,
  Users,
  WalletCards,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, getDisplayName } from '../lib/format';
import { FCXAmount } from '../components/FCXAmount';
import { haptic, openExternalLink } from '../lib/telegram';
import { GlassCard, StatCard, Badge, EmptyState, AnimatedNumber } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import { showToast } from '../components/ui/Toast';
import type { AppView } from '../lib/types';
import { motion } from 'framer-motion';

interface ReferralRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
  joined_at: string;
  status: 'pending' | 'active' | 'disqualified' | 'completed';
  reward: number;
}

interface ReferralDashboard {
  total_referrals: number;
  active_referrals: number;
  pending_referrals: number;
  disqualified_referrals: number;
  fcx_earned: number;
  referral_code: string;
  referral_link: string;
  ledger: ReferralLedgerEntry[];
  referrals: ReferralRow[];
}

interface ReferralLedgerEntry {
  id: string;
  amount: number;
  description: string | null;
  created_at: string;
}

export function ReferralsScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings } = useAuth();
  const [dashboard, setDashboard] = useState<ReferralDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    setError(null);
    const { data, error: dashboardError } = await supabase.rpc('get_referral_dashboard');
    if (dashboardError) {
      setError('Referral data could not be loaded.');
    } else {
      setDashboard(data as ReferralDashboard);
    }
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  if (!profile || !settings) return <SkeletonList count={3} />;

  const referralStartParam = encodeURIComponent(`ref_${profile.telegram_id}`);
  const referralLink = `https://t.me/FaucetXbot/Rewards?startapp=${referralStartParam}`;
  const telegramShareLink = `https://t.me/share/url?url=${encodeURIComponent(`t.me/FaucetXbot/Rewards?startapp=${referralStartParam}`)}`;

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
    openExternalLink(telegramShareLink);
  }

  const referrals = dashboard?.referrals ?? [];
  const referralEarnings = dashboard?.fcx_earned ?? 0;
  const nextMilestone = Math.max(500, (Math.floor(referralEarnings / 500) + 1) * 500);
  const milestoneProgress = Math.min(100, Math.round((referralEarnings / nextMilestone) * 100));
  const milestoneRemaining = Math.max(0, nextMilestone - referralEarnings);

  return (
    <div className="-mx-4 min-h-screen overflow-hidden bg-ink px-4 pb-28 pt-4 text-white sm:-mx-0 sm:px-0">
      <div className="relative mx-auto w-full max-w-[1180px]">
        <motion.header
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className="flex items-center justify-between"
        >
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              aria-label="Go back"
              onClick={() => { haptic('light'); onNavigate('home'); }}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-cardLine bg-card text-white transition-colors hover:bg-cardRaised active:scale-[0.98]"
            >
              <ArrowLeft className="h-[18px] w-[18px]" />
            </button>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">FaucetX Rewards</p>
              <h1 className="mt-0.5 text-[21px] font-bold tracking-[-0.03em] text-white sm:text-2xl">Referrals</h1>
            </div>
          </div>
          <div className="hidden items-center gap-2 rounded-full border border-cardLine bg-card px-3 py-2 text-[11px] font-semibold text-muted sm:flex">
            <WalletCards className="h-3.5 w-3.5" />
            FCX wallet
          </div>
        </motion.header>

        <div className="mt-7 grid gap-5 lg:mt-10 lg:grid-cols-[1.35fr_0.65fr]">
          <motion.section
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.08 }}
            className="relative isolate overflow-hidden rounded-card border border-cardLine bg-card px-5 pb-5 pt-6 sm:px-8 sm:pb-8 sm:pt-8"
          >
            <div className="relative z-10 flex items-start justify-between">
              <div className="max-w-[430px]">
                <div className="mb-5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                  <span className="h-1.5 w-1.5 rounded-full bg-btn" />
                  Network rewards
                </div>
                <h2 className="max-w-[410px] text-[clamp(2rem,10vw,3.8rem)] font-bold leading-[0.98] tracking-[-0.05em] text-white">
                  Your network
                  <span className="block text-brand-violet">is working.</span>
                </h2>
                <p className="mt-4 max-w-[390px] text-sm leading-6 text-muted sm:text-[15px]">
                  Bring good people in. When they earn, your FCX balance moves with them.
                </p>
              </div>
              <div className="hidden h-16 w-16 items-center justify-center rounded-2xl border border-cardLine bg-cardRaised text-brand-violet sm:flex">
                <Gift className="h-8 w-8" strokeWidth={1.6} />
              </div>
            </div>

            <div className="relative z-10 mt-8 rounded-2xl border border-cardLine bg-cardRaised p-4 sm:mt-10 sm:p-5">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Reward per active invite</p>
                <Sparkles className="h-4 w-4 text-brand-violet" />
              </div>
              <div className="mt-2 flex items-end justify-between gap-4">
                <FCXAmount
                  amount={settings.referral_reward_referrer}
                  size={26}
                  className="items-end gap-2"
                  amountClassName="text-[clamp(2.6rem,10vw,4.15rem)] font-bold leading-none tracking-[-0.06em] text-white"
                  symbolClassName="mb-1 text-base font-semibold text-brand-cyan sm:text-lg"
                />
                <p className="mb-1 max-w-[130px] text-right text-[11px] font-medium leading-4 text-muted">Paid when your invite completes their first earn</p>
              </div>
            </div>

            <div className="relative z-10 mt-3 rounded-2xl border border-cardLine bg-ink/70 p-4">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Your referral code: <span className="font-mono text-white">{dashboard?.referral_code ?? profile.referral_code}</span></p>
              <div className="flex min-w-0 items-start gap-3">
                <Link2 className="h-4 w-4 shrink-0 text-brand-violet" />
                <span className="min-w-0 break-all font-mono text-xs font-medium leading-5 tracking-[0.02em] text-white sm:text-sm">{referralLink}</span>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  aria-label="Copy referral link"
                  onClick={copyLink}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-cardLine bg-card px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-cardRaised active:scale-[0.98]"
                >
                  {copied ? <Check className="h-[17px] w-[17px] text-brand-success" /> : <Copy className="h-[17px] w-[17px]" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  aria-label="Share referral link to Telegram"
                  onClick={shareLink}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-btn px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-btn active:scale-[0.98]"
                >
                  <Share2 className="h-[17px] w-[17px]" />
                  Share
                </button>
              </div>
            </div>
          </motion.section>

          <motion.aside
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.16 }}
            className="relative overflow-hidden rounded-card border border-cardLine bg-card p-5 sm:p-6"
          >
            <div className="relative">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Referral balance</p>
                <CircleDollarSign className="h-[18px] w-[18px] text-brand-violet" />
              </div>
              <div className="mt-7">
                <FCXAmount
                  size={22}
                  value={<AnimatedNumber value={referralEarnings} formatFn={formatFCX} />}
                  className="items-baseline gap-2"
                  amountClassName="text-[clamp(2.8rem,12vw,4.25rem)] font-bold leading-none tracking-[-0.06em] text-white"
                  symbolClassName="font-semibold text-brand-cyan"
                />
              </div>
              <p className="mt-3 text-sm leading-5 text-muted">Lifetime value from your growing network.</p>
              <div className="mt-8 h-px bg-cardLine" />
              <div className="mt-5 flex items-center justify-between text-sm">
                <span className="text-muted">Next milestone</span>
                <FCXAmount amount={nextMilestone} size={12} className="font-semibold text-white" symbolClassName="text-white" />
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${milestoneProgress}%` }}
                  transition={{ duration: 0.9, delay: 0.6, ease: 'easeOut' }}
                  className="h-full rounded-full bg-btn"
                />
              </div>
              <div className="mt-2 flex justify-between text-[11px] font-medium text-muted">
                <FCXAmount amount={referralEarnings} size={10} showSymbol={false} />
                <span>{formatFCX(milestoneRemaining)} FCX to go</span>
              </div>
            </div>
          </motion.aside>
        </div>

        <motion.section
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.22 }}
          className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="flex items-center gap-3 rounded-[22px] border border-cardLine bg-card p-4 sm:p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-cardRaised text-brand-violet"><Users className="h-5 w-5" /></div>
            <div><p className="text-[27px] font-bold leading-none tracking-[-0.04em]">{dashboard?.total_referrals ?? 0}</p><p className="mt-1 text-[11px] font-medium text-muted">Total referrals</p></div>
          </div>
          <div className="flex items-center gap-3 rounded-[22px] border border-cardLine bg-card p-4 sm:p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-success/15 text-brand-success"><Check className="h-5 w-5" /></div>
            <div><p className="text-[27px] font-bold leading-none tracking-[-0.04em]">{dashboard?.active_referrals ?? 0}</p><p className="mt-1 text-[11px] font-medium text-muted">Active referrals</p></div>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-[22px] border border-cardLine bg-card p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-cardRaised text-brand-violet"><Award className="h-5 w-5" /></div>
              <div>
                <FCXAmount
                  size={13}
                  value={<AnimatedNumber value={referralEarnings} formatFn={formatFCX} />}
                  className="items-baseline gap-1"
                  amountClassName="text-[27px] font-bold leading-none tracking-[-0.04em] text-white"
                  symbolClassName="text-sm tracking-normal text-brand-cyan"
                />
                <p className="mt-1 text-[11px] font-medium text-muted">Earned from referrals</p>
              </div>
            </div>
            <ArrowUpRight className="mr-1 h-5 w-5 text-brand-violet" />
          </div>
          <div className="flex items-center gap-3 rounded-[22px] border border-cardLine bg-card p-4 sm:p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-violet/15 text-brand-violet"><Clock3 className="h-5 w-5" /></div>
            <div><p className="text-[27px] font-bold leading-none tracking-[-0.04em]">{dashboard?.pending_referrals ?? 0}</p><p className="mt-1 text-[11px] font-medium text-muted">Pending referrals</p></div>
          </div>
        </motion.section>

        <GlassCard className="mt-5 p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">How referrals work</p>
          <p className="mt-2 text-sm leading-6 text-muted">
            Share your unique Telegram link. New users are attached to the first valid referrer once, begin as Pending, and become Active only after they complete the configured qualification action. Rewards are calculated and written to the FCX ledger server-side after qualification.
          </p>
        </GlassCard>

        <div className="mt-9 grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
          <motion.section
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.3 }}
          >
            <div className="mb-4 flex items-end justify-between">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">People you invited</p>
                <h3 className="mt-1 text-xl font-extrabold tracking-[-0.04em]">Your network</h3>
              </div>
              {referrals.length > 0 && <button type="button" aria-label="View all network members" onClick={() => {}} className="flex min-h-11 items-center gap-1 text-xs font-semibold text-brand-violet transition-colors hover:text-white">View all <ChevronRight className="h-3.5 w-3.5" /></button>}
            </div>
            {loading ? (
              <SkeletonList count={3} />
            ) : error ? (
              <GlassCard className="text-center py-8">
                <p className="font-semibold text-white">{error}</p>
                <button onClick={load} className="mt-4 rounded-xl bg-white/10 px-4 py-2 text-sm font-bold text-white">Try again</button>
              </GlassCard>
            ) : referrals.length === 0 ? (
              <div className="rounded-[24px] border border-cardLine bg-card">
                <EmptyState icon={<Users className="h-8 w-8" />} title="Empty Network" message="Share your link above to invite your first friend." />
              </div>
            ) : (
              <div className="overflow-hidden rounded-[24px] border border-cardLine bg-card">
                {referrals.map((ref, i) => (
                  <motion.div key={ref.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className={`flex items-center gap-3.5 px-4 py-4 sm:px-5 ${i !== referrals.length - 1 ? 'border-b border-white/[0.07]' : ''}`}>
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[15px] bg-cardRaised text-sm font-semibold text-brand-violet">
                      {(ref.first_name?.[0] || '?').toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-white">{getDisplayName(ref.first_name, ref.last_name, ref.username)}</p>
                      <p className="mt-1 text-[11px] font-medium text-muted">Joined {new Date(ref.joined_at).toLocaleDateString()}</p>
                    </div>
                    <div className="text-right">
                      <p className={`text-sm font-semibold ${ref.status === 'active' || ref.status === 'completed' ? 'text-brand-success' : ref.status === 'disqualified' ? 'text-brand-violet' : 'text-muted'}`}>{ref.status === 'active' || ref.status === 'completed' ? <FCXAmount amount={ref.reward} size={11} prefix="+" /> : '0 FCX'}</p>
                      <span className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[9px] font-semibold ${ref.status === 'active' || ref.status === 'completed' ? 'border-brand-success/35 bg-brand-success/15 text-brand-success' : ref.status === 'disqualified' ? 'border-violetLine bg-cardRaised text-brand-violet' : 'border-cardLine bg-ink text-muted'}`}>
                        {ref.status === 'active' || ref.status === 'completed' ? 'Active' : ref.status === 'disqualified' ? 'Disqualified' : 'Pending'}
                      </span>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.38 }}
          >
            <div className="mb-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">Every reward, accounted for</p>
              <h3 className="mt-1 text-xl font-extrabold tracking-[-0.04em]">Earnings history</h3>
            </div>
            {!loading && (dashboard?.ledger.length ?? 0) === 0 ? (
              <GlassCard className="py-6 text-center text-sm text-muted">Referral rewards appear here after a friend completes a qualifying earning action.</GlassCard>
            ) : (
              <div className="rounded-[24px] border border-cardLine bg-card p-2">
                {dashboard?.ledger.map((entry) => (
                  <div key={entry.id} className="flex items-center gap-3 rounded-[18px] px-3 py-3.5 transition-colors hover:bg-white/[0.035]">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-success/15 text-brand-success"><Check className="h-4 w-4" /></div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-white">{entry.description || 'Referral reward'}</p>
                      <p className="mt-1 text-[10px] font-medium text-muted">{new Date(entry.created_at).toLocaleDateString()}</p>
                    </div>
                    <FCXAmount amount={entry.amount} size={10} prefix="+" className="shrink-0 text-xs font-semibold text-brand-success" />
                  </div>
                ))}
              </div>
            )}
          </motion.section>
        </div>
      </div>
    </div>
  );
}