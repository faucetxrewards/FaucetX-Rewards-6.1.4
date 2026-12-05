import { ArrowLeft, CheckCircle2, LockKeyhole, Ticket } from 'lucide-react';
import { motion } from 'framer-motion';
import { BonusCodeCard } from '../components/BonusCodeCard';
import { GlassCard } from '../components/ui';
import { haptic } from '../lib/telegram';
import type { AppView } from '../lib/types';

export function BonusCodeScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  return (
    <div className="space-y-6 pb-4">
      <div className="flex items-center gap-4">
        <button
          onClick={() => { haptic('light'); onNavigate('tasks'); }}
          aria-label="Back to Earn"
          className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all text-white"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">Bonus Code</h1>
          <p className="text-sm text-muted">Unlock extra FCX rewards</p>
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative overflow-hidden rounded-[24px] border border-cardLine bg-card p-6"
      >
        <div className="relative flex items-start gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand-violet/15">
            <Ticket className="h-7 w-7 text-brand-violet" />
          </div>
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-[0.18em] text-muted">Exclusive rewards</p>
            <h2 className="text-2xl font-extrabold tracking-tight text-white">Claim your bonus</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Got a code from FaucetX? Enter it below and the reward will be added to your wallet instantly.
            </p>
          </div>
        </div>
      </motion.div>

      <BonusCodeCard />

      <GlassCard className="p-5">
        <h3 className="text-sm font-bold text-white mb-4">How bonus codes work</h3>
        <div className="space-y-4">
          <GuideRow icon={<Ticket className="w-4 h-4" />} title="Enter your code" description="Paste or type the code exactly as you received it." />
          <GuideRow icon={<CheckCircle2 className="w-4 h-4" />} title="Redeem once" description="Each code has its own claim and eligibility rules." />
          <GuideRow icon={<LockKeyhole className="w-4 h-4" />} title="Get credited securely" description="Your reward and transaction history update together." />
        </div>
      </GlassCard>
    </div>
  );
}

function GuideRow({ icon, title, description }: { icon: React.ReactNode; title: string; description: string }) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-violet/15 text-brand-violet">
        {icon}
      </div>
      <div>
        <p className="text-sm text-white font-bold">{title}</p>
        <p className="text-xs text-muted mt-0.5 leading-relaxed">{description}</p>
      </div>
    </div>
  );
}