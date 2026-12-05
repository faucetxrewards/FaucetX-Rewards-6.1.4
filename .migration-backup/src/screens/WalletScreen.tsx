import { useEffect, useState, useCallback } from 'react';
import { Wallet, ArrowDownToLine, ArrowUpFromLine, TrendingUp, RefreshCw } from 'lucide-react';
import { FCXCoin } from '../components/FCXCoin';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatUSD, fcxToUsd, timeAgo } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { GlassCard, StatCard, Badge, EmptyState } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import { Modal, showToast } from '../components/ui/Toast';
import type { Transaction, WithdrawalRequest } from '../lib/types';

export function WalletScreen() {
  const { profile, settings, refreshProfile } = useAuth();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('all');
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  const [wdAmount, setWdAmount] = useState('');
  const [wdCurrency, setWdCurrency] = useState<'USDT' | 'USDC'>('USDT');
  const [wdAddress, setWdAddress] = useState('');

  const load = useCallback(async () => {
    if (!profile) return;
    const [txRes, wdRes] = await Promise.all([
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
    ]);
    setTransactions((txRes.data as Transaction[]) ?? []);
    setWithdrawals((wdRes.data as WithdrawalRequest[]) ?? []);
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  async function submitWithdrawal() {
    if (!profile || !settings) return;
    const amount = parseFloat(wdAmount);
    if (!amount || amount < settings.min_withdrawal_fcx) {
      showToast('warning', 'Below Minimum', `Minimum withdrawal is ${formatFCX(settings.min_withdrawal_fcx)} FCX.`);
      return;
    }
    if (amount > profile.wallet_balance) {
      showToast('error', 'Insufficient Balance', 'You do not have enough FCX.');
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

  const usdValue = fcxToUsd(profile.wallet_balance, settings.exchange_rate_fcx_usd);
  const fee = settings.withdrawal_fee_percent;
  const filtered = filter === 'all' ? transactions : transactions.filter((t) => t.type === filter);

  const filters = ['all', 'mining', 'ad', 'task', 'bonus', 'referral', 'withdrawal'];

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-white">FCX Wallet</h1>
        <button onClick={load} className="w-10 h-10 rounded-xl glass-card-dark flex items-center justify-center active:scale-95">
          <RefreshCw className="w-5 h-5 text-white/60" />
        </button>
      </div>

      {/* Balance Card */}
      <div className="glass-card-dark p-6 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-40 h-40 bg-accent-500/10 rounded-full blur-3xl" />
        <div className="relative">
          <p className="text-sm text-white/50 mb-1">Available Balance</p>
          <div className="flex items-center gap-2 mb-3">
            <FCXCoin size={32} />
            <span className="text-4xl font-bold gradient-text-accent">{formatFCX(profile.wallet_balance)}</span>
            <span className="text-lg text-white/40">FCX</span>
          </div>
          <p className="text-sm text-white/50 mb-4">≈ {formatUSD(usdValue)} USD</p>
          <button onClick={() => setShowWithdraw(true)} className="btn-primary w-full">
            <span className="flex items-center justify-center gap-2">
              <ArrowUpFromLine className="w-4 h-4" />
              Withdraw to {wdCurrency}
            </span>
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={<TrendingUp className="w-5 h-5" />} label="Total Earned" value={formatFCX(profile.total_earned)} color="success" />
        <StatCard icon={<ArrowDownToLine className="w-5 h-5" />} label="Exchange Rate" value={`$${settings.exchange_rate_fcx_usd}`} color="fcx" />
      </div>

      {/* Withdrawal Info */}
      <GlassCard className="bg-gradient-to-br from-fcx-500/5 to-transparent">
        <h3 className="text-sm font-semibold text-white mb-2">Withdrawal Info</h3>
        <div className="space-y-2 text-xs text-white/50">
          <div className="flex justify-between"><span>Minimum withdrawal</span><span className="text-white/80">{formatFCX(settings.min_withdrawal_fcx)} FCX</span></div>
          <div className="flex justify-between"><span>Withdrawal fee</span><span className="text-white/80">{fee}%</span></div>
          <div className="flex justify-between"><span>Supported currencies</span><span className="text-white/80">USDT, USDC</span></div>
          <div className="flex justify-between"><span>Processing time</span><span className="text-white/80">Manual (1-3 days)</span></div>
        </div>
      </GlassCard>

      {/* Pending Withdrawals */}
      {withdrawals.filter((w) => w.status === 'pending').length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-white/90 mb-2">Pending Withdrawals</h3>
          <div className="space-y-2">
            {withdrawals.filter((w) => w.status === 'pending').map((w) => (
              <GlassCard key={w.id} className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-medium text-white">{formatFCX(w.amount_fcx)} FCX</p>
                  <p className="text-xs text-white/40">{w.currency} • {timeAgo(w.created_at)}</p>
                </div>
                <Badge color="warning" size="sm">Pending</Badge>
              </GlassCard>
            ))}
          </div>
        </div>
      )}

      {/* Transaction History */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-white/90">Transaction History</h3>
        </div>
        {/* Filter Pills */}
        <div className="flex gap-2 mb-3 overflow-x-auto pb-1">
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

        {filtered.length === 0 ? (
          <EmptyState icon={<Wallet className="w-8 h-8" />} title="No Transactions" message="Your transaction history will appear here." />
        ) : (
          <div className="space-y-2">
            {filtered.map((tx) => (
              <TxRow key={tx.id} tx={tx} rate={settings.exchange_rate_fcx_usd} />
            ))}
          </div>
        )}
      </div>

      {/* Withdraw Modal */}
      <Modal open={showWithdraw} onClose={() => setShowWithdraw(false)} title="Withdraw FCX">
        <div className="space-y-4">
          <div>
            <label className="text-xs text-white/50 mb-1.5 block">Currency</label>
            <div className="flex gap-2">
              {(['USDT', 'USDC'] as const).map((c) => (
                <button
                  key={c}
                  onClick={() => { haptic('light'); setWdCurrency(c); }}
                  className={`flex-1 py-2.5 rounded-xl font-medium text-sm transition-all ${
                    wdCurrency === c ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs text-white/50 mb-1.5 block">Amount (FCX)</label>
            <input
              type="number"
              value={wdAmount}
              onChange={(e) => setWdAmount(e.target.value)}
              placeholder={settings.min_withdrawal_fcx.toString()}
              className="input-field"
            />
            <p className="text-xs text-white/40 mt-1">
              Available: {formatFCX(profile.wallet_balance)} FCX • Min: {formatFCX(settings.min_withdrawal_fcx)} FCX
            </p>
          </div>

          <div>
            <label className="text-xs text-white/50 mb-1.5 block">{wdCurrency} Wallet Address</label>
            <input
              type="text"
              value={wdAddress}
              onChange={(e) => setWdAddress(e.target.value)}
              placeholder={`Enter your ${wdCurrency} wallet address`}
              className="input-field"
            />
          </div>

          {wdAmount && parseFloat(wdAmount) > 0 && (
            <div className="glass-card-dark p-3 space-y-1.5 text-xs">
              <div className="flex justify-between text-white/50">
                <span>Amount</span><span className="text-white/80">{formatFCX(parseFloat(wdAmount))} FCX</span>
              </div>
              <div className="flex justify-between text-white/50">
                <span>Fee ({fee}%)</span><span className="text-white/80">{formatFCX(parseFloat(wdAmount) * fee / 100)} FCX</span>
              </div>
              <div className="flex justify-between text-white/50 border-t border-white/10 pt-1.5">
                <span>You receive</span><span className="text-success-400 font-bold">{formatUSD(parseFloat(wdAmount) * (1 - fee / 100) * settings.exchange_rate_fcx_usd)} {wdCurrency}</span>
              </div>
            </div>
          )}

          <button onClick={submitWithdrawal} disabled={withdrawing} className="btn-primary w-full">
            {withdrawing ? 'Processing...' : 'Request Withdrawal'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function TxRow({ tx, rate }: { tx: Transaction; rate: number }) {
  const isPositive = tx.amount > 0;
  const usd = fcxToUsd(Math.abs(tx.amount), rate);

  const iconMap: Record<string, string> = {
    mining: '⛏️',
    ad: '📺',
    task: '✅',
    bonus: '🎁',
    referral: '👥',
    withdrawal: '💸',
    adjustment: '⚡',
    deposit: '💰',
    penalty: '⚠️',
  };

  return (
    <GlassCard className="flex items-center gap-3 py-3">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg ${isPositive ? 'bg-success-500/10' : 'bg-error-500/10'}`}>
        {iconMap[tx.type] || '🪙'}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-white truncate">{tx.description || tx.type}</p>
        <p className="text-xs text-white/40">{timeAgo(tx.created_at)}</p>
      </div>
      <div className="text-right">
        <p className={`text-sm font-bold ${isPositive ? 'text-success-400' : 'text-error-400'}`}>
          {isPositive ? '+' : ''}{formatFCX(tx.amount)}
        </p>
        <p className="text-xs text-white/40">{formatUSD(usd)}</p>
      </div>
    </GlassCard>
  );
}
