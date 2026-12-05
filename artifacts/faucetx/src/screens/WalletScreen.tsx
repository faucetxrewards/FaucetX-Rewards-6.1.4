import { useEffect, useState, useCallback } from 'react';
import { Wallet, ArrowDownToLine, ArrowUpFromLine, TrendingUp, RefreshCw, History, CreditCard, ArrowLeft, Pickaxe, Tv, Check, Gift, Users, Zap, Coins, AlertTriangle, type LucideIcon } from 'lucide-react';
import { FCXAmount } from '../components/FCXAmount';
import { FCXCoin } from '../components/FCXCoin';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatUSD, fcxToUsd, timeAgo } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { GlassCard, StatCard, Badge, EmptyState, AnimatedNumber } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import { Modal, showToast } from '../components/ui/Toast';
import type { AppView, Transaction, WithdrawalRequest, WithdrawalLevelSummary } from '../lib/types';
import { motion } from 'framer-motion';

export function WalletScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings, refreshProfile } = useAuth();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [levelSummary, setLevelSummary] = useState<WithdrawalLevelSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('all');
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  const [wdAmount, setWdAmount] = useState('');
  const [wdCurrency, setWdCurrency] = useState<'USDT' | 'USDC'>('USDT');
  const [wdAddress, setWdAddress] = useState('');

  const minimumWithdrawal = Math.max(0.05, levelSummary?.minimum_withdrawal ?? settings?.min_withdrawal_fcx ?? 0.05);

  const load = useCallback(async () => {
    if (!profile) return;
    const [txRes, wdRes, levelRes] = await Promise.all([
      supabase
        .from('transactions')
        .select('*')
        .eq('user_id', profile.id)
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('withdrawal_requests')
        .select('*')
        .eq('user_id', profile.id)
        .order('created_at', { ascending: false })
        .limit(10),
      supabase.rpc('get_user_withdrawal_summary', { p_user_id: profile.id }),
    ]);
    setTransactions((txRes.data as Transaction[]) ?? []);
    setWithdrawals((wdRes.data as WithdrawalRequest[]) ?? []);
    setLevelSummary((levelRes.data as WithdrawalLevelSummary | null) ?? null);
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  async function submitWithdrawal() {
    if (!profile || !settings) return;
    const amount = parseFloat(wdAmount);
    if (!Number.isFinite(amount) || amount < minimumWithdrawal) {
      showToast('warning', 'Below Minimum', `Minimum withdrawal is ${formatFCX(minimumWithdrawal)} FCX.`);
      return;
    }
    if (amount > profile.earned_balance) {
      showToast('error', 'Insufficient Earned Balance', 'Your Earned Balance is not sufficient for withdrawal. Promotional FCX cannot currently be withdrawn.');
      return;
    }
    if (!wdAddress.trim() || wdAddress.length < 10) {
      showToast('warning', 'Invalid Address', 'Please enter a valid wallet address.');
      return;
    }
    setWithdrawing(true);
    haptic('medium');
    try {
      const { data, error } = await supabase.rpc('request_withdrawal', {
        p_amount_fcx: amount,
        p_currency: wdCurrency,
        p_wallet_address: wdAddress.trim(),
      });
      if (error) throw error;
      if (data?.success) {
        hapticNotify('success');
        showToast('success', 'Withdrawal Requested', `${formatUSD(data.amount_usd)} ${wdCurrency} will be sent to your wallet.`);
        setShowWithdraw(false);
        setWdAmount('');
        setWdAddress('');
        await refreshProfile();
        await load();
      } else {
        hapticNotify('warning');
        showToast('warning', 'Withdrawal Failed', data?.error || 'Could not process withdrawal.');
      }
    } catch {
      hapticNotify('error');
      showToast('error', 'Withdrawal Failed', 'Please try again.');
    } finally {
      setWithdrawing(false);
    }
  }

  if (loading || !profile || !settings) return <SkeletonList count={5} />;

  const usdValue = fcxToUsd(profile.earned_balance, settings.exchange_rate_fcx_usd);
  const fee = settings.withdrawal_fee_percent;
  const cooldownUntil = levelSummary?.cooldown_until ? new Date(levelSummary.cooldown_until) : null;
  const cooldownActive = cooldownUntil ? cooldownUntil.getTime() > Date.now() : false;
  const filtered = filter === 'all' ? transactions : transactions.filter((t) => t.type === filter);
  const withdrawalAmount = Number(wdAmount);
  const withdrawalAmountValid = Number.isFinite(withdrawalAmount) && withdrawalAmount >= minimumWithdrawal;

  const filters = ['all', 'mining', 'ad', 'task', 'bonus', 'referral', 'withdrawal'];

  return (
    <div className="space-y-5 pb-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button
            onClick={() => { haptic('light'); onNavigate('home'); }}
            className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all text-white"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">Your Wallet</h1>
            <p className="text-sm text-muted">Manage funds and withdraw</p>
          </div>
        </div>
        <button onClick={load} className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all">
          <RefreshCw className="w-5 h-5 text-white/80" />
        </button>
      </div>

      {/* Hero Balance Card */}
      <div className="relative overflow-hidden rounded-card border border-cardLine bg-card p-8">
        <div className="relative z-10 flex flex-col items-center text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-cardLine bg-brand-violet/15">
            <Wallet className="w-8 h-8 text-brand-cyan" />
          </div>
          <p className="mb-2 text-sm font-semibold uppercase tracking-widest text-muted">Total Balance</p>
          <div className="mb-2">
            <FCXAmount
              size={30}
              value={<AnimatedNumber value={profile.earned_balance + profile.promotional_balance} formatFn={formatFCX} />}
              className="items-baseline gap-2 text-5xl font-extrabold text-white tracking-tighter"
              symbolClassName="text-xl font-semibold text-muted"
            />
          </div>
          <p className="rounded-full border border-cardLine bg-brand-violet/15 px-4 py-1.5 text-base font-semibold text-brand-violet">
            ≈ <AnimatedNumber value={usdValue} formatFn={formatUSD} />
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <GlassCard className="border-tealLine bg-tealCard p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Earned Balance</p>
          <FCXAmount amount={profile.earned_balance} size={20} className="mt-2 text-xl font-bold text-white" />
          <p className="mt-1 text-xs font-semibold text-brand-success">Withdrawable</p>
        </GlassCard>
        <GlassCard className="border-violetLine bg-violetCard p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Promotional Balance</p>
          <FCXAmount amount={profile.promotional_balance} size={20} className="mt-2 text-xl font-bold text-white" />
          <p className="mt-1 text-xs text-brand-violet">Non-withdrawable. Transferable to FaucetX users.</p>
        </GlassCard>
      </div>

      {levelSummary && (
        <GlassCard className="border-cardLine bg-card p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-muted">Withdrawal Level</p>
              <p className="mt-1 text-lg font-extrabold text-white">Lv.{levelSummary.current_level} <span className="text-sm font-medium text-muted">• min {formatFCX(minimumWithdrawal)} FCX</span></p>
            </div>
            <Badge color={cooldownActive ? 'warning' : 'success'}>{cooldownActive ? 'Cooldown active' : 'Available'}</Badge>
          </div>
          <p className="mt-2 text-xs text-muted">
            {cooldownActive
              ? `Next withdrawal available ${cooldownUntil?.toLocaleString()}`
              : levelSummary.upgrade_required
                ? `Complete ${Math.max(0, levelSummary.required_active_referrals - levelSummary.active_referrals)} more active referral(s) to unlock Lv.${levelSummary.next_level ?? 5}.`
                : levelSummary.next_level
                  ? `${levelSummary.successful_withdrawals_at_level}/${levelSummary.withdrawals_before_upgrade} successful withdrawals toward Lv.${levelSummary.next_level}.`
                  : 'Maximum withdrawal level reached.'}
          </p>
        </GlassCard>
      )}

      {/* Action Buttons */}
      <div className="flex gap-3">
        <button onClick={() => setShowWithdraw(true)} className="flex-1 bg-white/10 border border-white/10 rounded-[20px] p-4 flex flex-col items-center gap-2 active:scale-95 transition-all hover:bg-white/15">
          <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center">
            <ArrowUpFromLine className="w-6 h-6 text-white" />
          </div>
          <span className="text-sm font-bold text-white">Withdraw</span>
        </button>
        <button className="flex-1 bg-white/10 border border-white/10 rounded-[20px] p-4 flex flex-col items-center gap-2 active:scale-95 transition-all hover:bg-white/15">
          <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center">
            <History className="w-6 h-6 text-white" />
          </div>
          <span className="text-sm font-bold text-white">History</span>
        </button>
        <button className="flex-1 bg-white/10 border border-white/10 rounded-[20px] p-4 flex flex-col items-center gap-2 active:scale-95 transition-all hover:bg-white/15">
          <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center">
            <CreditCard className="w-6 h-6 text-white" />
          </div>
          <span className="text-sm font-bold text-white">Buy FCX</span>
        </button>
      </div>

      {/* Pending Withdrawals */}
      {withdrawals.filter((w) => w.status === 'pending').length > 0 && (
        <div>
          <h3 className="text-lg font-bold text-white mb-3">Pending Withdrawals</h3>
          <div className="space-y-3">
            {withdrawals.filter((w) => w.status === 'pending').map((w) => (
              <GlassCard key={w.id} className="flex items-center justify-between p-4 bg-brand-violet/5 border-violetLine/20">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-full bg-brand-violet/20 flex items-center justify-center">
                    <ArrowUpFromLine className="w-5 h-5 text-brand-violet" />
                  </div>
                  <div>
                    <FCXAmount amount={w.amount_fcx} size={14} className="text-base font-bold text-white" />
                    <p className="text-xs text-muted">{w.currency} • {timeAgo(w.created_at)}</p>
                  </div>
                </div>
                <Badge color="warning">{w.risk_review_required ? 'Pending review' : 'Processing'}</Badge>
              </GlassCard>
            ))}
          </div>
        </div>
      )}

      {/* Transaction History */}
      <div>
        <h3 className="text-lg font-bold text-white mb-3">Transactions</h3>
        <div className="flex gap-2 mb-4 overflow-x-auto pb-2 scrollbar-hide -mx-4 px-4">
          {filters.map((f) => (
            <button
              key={f}
              onClick={() => { haptic('light'); setFilter(f); }}
              className={`px-4 py-2 rounded-full text-xs font-bold capitalize transition-all whitespace-nowrap border ${
                filter === f 
                  ? 'bg-btn border-cardLine text-white'
                  : 'bg-white/5 border-white/10 text-muted hover:bg-white/10'
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <EmptyState icon={<History className="w-8 h-8" />} title="No Transactions" message="Your transaction history will appear here." />
        ) : (
          <div className="space-y-3">
            {filtered.map((tx, i) => (
              <motion.div
                key={tx.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i * 0.05, 0.5) }}
              >
                <TxRow tx={tx} rate={settings.exchange_rate_fcx_usd} />
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Withdraw Modal */}
      <Modal open={showWithdraw} onClose={() => setShowWithdraw(false)} title="Withdraw Funds">
        <div className="space-y-6">
          <div className="flex items-center justify-between rounded-xl border border-tealLine bg-tealCard p-4">
            <div>
              <p className="text-xs text-muted font-bold uppercase tracking-wider mb-1">Available to Withdraw</p>
              <FCXAmount amount={profile.earned_balance} size={18} className="text-xl font-bold text-white" />
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-cyan/15">
              <FCXCoin size={20} />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-muted uppercase tracking-wider mb-2 block">Select Network</label>
            <div className="grid grid-cols-2 gap-3">
              {(['USDT', 'USDC'] as const).map((c) => (
                <button
                  key={c}
                  onClick={() => { haptic('light'); setWdCurrency(c); }}
                  className={`p-4 rounded-xl font-bold text-sm transition-all border ${
                    wdCurrency === c 
                      ? 'bg-brand-violet/15 border-cardLine text-brand-violet'
                      : 'bg-white/5 border-white/10 text-muted'
                  }`}
                >
                  <span className="flex flex-col items-center gap-2">
                    <span className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-xs">
                      {c === 'USDT' ? '₮' : 'C'}
                    </span>
                    {c} (TRC20)
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-muted uppercase tracking-wider mb-2 block">Amount (FCX)</label>
            <div className="relative">
              <input
                type="number"
                min={minimumWithdrawal}
                value={wdAmount}
                onChange={(e) => setWdAmount(e.target.value)}
                placeholder={minimumWithdrawal.toString()}
                className="w-full rounded-xl border border-white/10 bg-white/5 px-5 py-4 text-lg font-bold text-white outline-none transition-all duration-200 placeholder-[var(--color-muted)]/50 focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/20"
              />
              <button 
                onClick={() => setWdAmount(profile.earned_balance.toString())}
                className="absolute right-3 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-bold text-white transition-colors"
              >
                MAX
              </button>
            </div>
            <p className="text-xs text-muted mt-2 flex justify-between">
               <FCXAmount amount={minimumWithdrawal} size={12} className="text-xs" />
              <span>Fee: {fee}%</span>
            </p>
          </div>

          <div>
            <label className="text-xs font-bold text-muted uppercase tracking-wider mb-2 block">{wdCurrency} Address</label>
            <input
              type="text"
              value={wdAddress}
              onChange={(e) => setWdAddress(e.target.value)}
              placeholder={`Enter destination ${wdCurrency} address`}
              className="w-full rounded-xl border border-white/10 bg-white/5 px-5 py-4 text-sm font-medium text-white outline-none transition-all duration-200 placeholder-[var(--color-muted)]/50 focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/20"
            />
          </div>

          {wdAmount && parseFloat(wdAmount) > 0 && (
            <div className="bg-white/5 border border-white/10 rounded-xl p-4 space-y-3">
              <div className="flex justify-between text-sm">
                <span className="text-muted">Withdrawal Amount</span>
                <FCXAmount amount={parseFloat(wdAmount)} size={14} className="text-white font-bold" />
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted">Network Fee</span>
                <FCXAmount amount={parseFloat(wdAmount) * fee / 100} size={14} prefix="-" className="text-brand-violet font-bold" />
              </div>
              <div className="h-px bg-white/10 w-full" />
              <div className="flex justify-between text-base">
                <span className="text-white font-bold">You will receive</span>
                <span className="text-brand-success font-extrabold text-lg">
                  {formatUSD(parseFloat(wdAmount) * (1 - fee / 100) * settings.exchange_rate_fcx_usd)} {wdCurrency}
                </span>
              </div>
            </div>
          )}

          <button onClick={submitWithdrawal} disabled={withdrawing || !withdrawalAmountValid || cooldownActive || levelSummary?.upgrade_required} className="btn-primary w-full text-lg py-4">
            {withdrawing ? 'Processing Request...' : 'Confirm Withdrawal'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function TxRow({ tx, rate }: { tx: Transaction; rate: number }) {
  const isPositive = tx.amount > 0;
  const usd = fcxToUsd(Math.abs(tx.amount), rate);

  const iconMap: Record<string, LucideIcon> = {
    mining: Pickaxe,
    ad: Tv,
    task: Check,
    bonus: Gift,
    referral: Users,
    withdrawal: ArrowUpFromLine,
    adjustment: Zap,
    deposit: ArrowDownToLine,
    penalty: AlertTriangle,
  };
  const Icon = iconMap[tx.type] ?? Coins;

  return (
    <GlassCard className="flex items-center gap-4 py-4 px-4">
      <div className={`w-12 h-12 rounded-full flex items-center justify-center text-xl ${isPositive ? 'bg-brand-success/10 border border-brand-success/35' : 'bg-brand-violet/10 border border-violetLine/20'}`}>
        <Icon className={`h-5 w-5 ${isPositive ? 'text-brand-success' : 'text-brand-violet'}`} aria-hidden="true" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-base font-bold text-white truncate">{tx.description || tx.type}</p>
        <p className="text-xs text-muted mt-0.5">{timeAgo(tx.created_at)}</p>
      </div>
      <div className="text-right">
        <FCXAmount
          amount={tx.amount}
          size={16}
          prefix={isPositive ? '+' : ''}
          className={`justify-end text-base font-extrabold tracking-tight ${isPositive ? 'text-brand-success' : 'text-brand-violet'}`}
        />
        <p className="text-xs text-muted font-medium">{formatUSD(usd)}</p>
      </div>
    </GlassCard>
  );
}