import { useState } from 'react';
import { Gift, ArrowRight, Sparkles } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { redeemBonusCode, normalizeBonusCode } from '../lib/bonusCodes';
import { formatFCX } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { showToast } from './ui/Toast';

export function BonusCodeCard() {
  const { profile, refreshProfile } = useAuth();
  const [code, setCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  async function redeem() {
    if (!profile || redeeming || !code.trim()) return;
    setRedeeming(true);
    haptic('medium');
    try {
      const result = await redeemBonusCode(code);
      if (!result.success) {
        hapticNotify('warning');
        showToast('warning', bonusCodeErrorTitle(result.error_code), result.error || 'This code cannot be redeemed.');
        return;
      }
      setCode('');
      await refreshProfile();
      hapticNotify('success');
      showToast('success', 'Bonus claimed!', `+${formatFCX(result.reward ?? 0)} FCX added to your balance.`);
    } catch (error) {
      hapticNotify('error');
      showToast('error', 'Redemption failed', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setRedeeming(false);
    }
  }

  if (!profile) return null;

  return (
    <section className="relative overflow-hidden rounded-2xl border border-cardLine bg-card p-5">
      <div className="relative flex items-start gap-3 mb-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-violet/15">
          <Gift className="h-5 w-5 text-brand-violet" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-white font-bold text-base">Enter Bonus Code</h2>
            <Sparkles className="w-4 h-4 text-brand-violet" />
          </div>
          <p className="text-muted text-xs mt-1">Enter a code and unlock extra FCX instantly.</p>
        </div>
      </div>
      <div className="relative flex gap-2">
        <input
          value={code}
          onChange={(event) => setCode(normalizeBonusCode(event.target.value).slice(0, 40))}
          onKeyDown={(event) => { if (event.key === 'Enter') void redeem(); }}
          placeholder="ENTER CODE"
          aria-label="Bonus code"
          className="min-w-0 flex-1 rounded-xl border border-cardLine bg-card px-4 py-3 font-extrabold tracking-widest text-white outline-none placeholder:tracking-normal placeholder:text-muted focus:border-brand-violet"
          maxLength={40}
        />
        <button
          onClick={() => void redeem()}
          disabled={redeeming || !code.trim()}
          className="flex items-center gap-1.5 rounded-xl bg-btn px-4 text-sm font-bold text-white transition-all active:scale-95 disabled:opacity-50"
        >
          {redeeming ? '…' : 'Redeem'}
          {!redeeming && <ArrowRight className="w-4 h-4" />}
        </button>
      </div>
    </section>
  );
}

function bonusCodeErrorTitle(code?: string) {
  switch (code) {
    case 'invalid_code': return 'Invalid code';
    case 'expired': return 'Code expired';
    case 'inactive': return 'Code inactive';
    case 'not_started': return 'Not available yet';
    case 'already_used': return 'Already redeemed';
    case 'limit_reached':
    case 'user_limit_reached': return 'Claim limit reached';
    case 'account_too_new':
    case 'level_required': return 'Not eligible';
    default: return 'Could not redeem';
  }
}