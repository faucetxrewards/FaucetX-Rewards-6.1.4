import { Globe, Bell, Shield, Info, ArrowLeft } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { haptic } from '../lib/telegram';
import { GlassCard } from '../components/ui';
import { showToast } from '../components/ui/Toast';
import type { AppView } from '../lib/types';
import { useState } from 'react';
import { motion } from 'framer-motion';

export function SettingsScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings } = useAuth();

  if (!profile) return null;

  return (
    <div className="space-y-6 pb-4">
      <div className="flex items-center gap-4">
        <button
          onClick={() => { haptic('light'); onNavigate('profile'); }}
          className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all text-white"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">Settings</h1>
          <p className="text-sm text-muted">Manage app preferences</p>
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-xs font-bold text-muted uppercase tracking-widest px-2">Account</h3>
        <div className="bg-white/5 border border-white/10 rounded-[24px] overflow-hidden">
          <div className="flex items-center gap-4 p-5">
            <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center text-white">
              <Globe className="w-6 h-6" />
            </div>
            <div className="flex-1">
              <p className="text-base font-bold text-white">Language</p>
              <p className="text-sm font-medium text-muted mt-0.5">{profile.language_code.toUpperCase()}</p>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-xs font-bold text-muted uppercase tracking-widest px-2">Notifications</h3>
        <div className="bg-white/5 border border-white/10 rounded-[24px] overflow-hidden">
          <ToggleRow icon={Bell} label="Push notifications" defaultOn onClick={() => showToast('info', 'Settings', 'Preferences saved')} />
          <div className="h-px bg-white/5 mx-5" />
          <ToggleRow icon={Info} label="Reward alerts" defaultOn onClick={() => showToast('info', 'Settings', 'Preferences saved')} />
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-xs font-bold text-muted uppercase tracking-widest px-2">Privacy</h3>
        <div className="bg-white/5 border border-white/10 rounded-[24px] overflow-hidden">
          <ToggleRow icon={Shield} label="Show on leaderboard" defaultOn onClick={() => showToast('info', 'Settings', 'Privacy saved')} />
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-xs font-bold text-muted uppercase tracking-widest px-2">About Platform</h3>
        <GlassCard className="p-6">
          <div className="flex items-center justify-center mb-4">
            <div className="rounded-full border border-cardLine bg-cardRaised px-4 py-1.5 text-sm font-bold text-muted">
              FaucetX v1.0.0
            </div>
          </div>
          <p className="text-sm text-muted leading-relaxed text-center font-medium">
            A premium Web3-inspired rewards platform where users earn FaucetX Coins (FCX) through cloud mining, tasks, and network building.
          </p>
          <div className="mt-6 pt-5 border-t border-white/10 flex items-center justify-between text-sm font-bold">
            <span className="text-muted">Exchange Rate</span>
            <span className="text-white">1 FCX = <span className="text-brand-success">${settings?.exchange_rate_fcx_usd ?? 0.001}</span></span>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

function ToggleRow({ icon: Icon, label, defaultOn = false, onClick }: { icon: typeof Bell; label: string; defaultOn?: boolean; onClick: () => void }) {
  const [on, setOn] = useState(defaultOn);
  return (
    <div className="flex items-center gap-4 p-5">
      <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center text-muted">
        <Icon className="w-6 h-6" />
      </div>
      <span className="flex-1 text-base font-bold text-white">{label}</span>
      <button
        onClick={() => { haptic('light'); setOn(!on); onClick(); }}
        className={`relative h-8 w-14 rounded-full outline-none transition-all ${on ? 'bg-brand-violet' : 'bg-white/10'}`}
      >
        <motion.div 
          animate={{ x: on ? 26 : 4 }}
          transition={{ type: "spring", stiffness: 500, damping: 30 }}
          className="absolute top-1 w-6 h-6 rounded-full bg-white"
        />
      </button>
    </div>
  );
}