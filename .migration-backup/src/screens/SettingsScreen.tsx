import { Globe, Bell, Shield, Info } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { haptic } from '../lib/telegram';
import { GlassCard } from '../components/ui';
import { showToast } from '../components/ui/Toast';

export function SettingsScreen() {
  const { profile, settings } = useAuth();

  if (!profile) return null;

  return (
    <div className="space-y-4 pb-4">
      <div>
        <h1 className="text-2xl font-bold text-white">Settings</h1>
        <p className="text-sm text-white/50">Manage your app preferences</p>
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-white/40 uppercase tracking-wider px-2">Account</h3>
        <GlassCard className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-fcx-500/10 flex items-center justify-center text-fcx-400">
            <Globe className="w-5 h-5" />
          </div>
          <div className="flex-1">
            <p className="text-sm font-medium text-white">Language</p>
            <p className="text-xs text-white/40">{profile.language_code.toUpperCase()}</p>
          </div>
        </GlassCard>
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-white/40 uppercase tracking-wider px-2">Notifications</h3>
        <ToggleRow icon={Bell} label="Push notifications" defaultOn onClick={() => showToast('info', 'Settings', 'Notification preferences saved')} />
        <ToggleRow icon={Info} label="Reward alerts" defaultOn onClick={() => showToast('info', 'Settings', 'Notification preferences saved')} />
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-white/40 uppercase tracking-wider px-2">Privacy</h3>
        <ToggleRow icon={Shield} label="Show on leaderboard" defaultOn onClick={() => showToast('info', 'Settings', 'Privacy preferences saved')} />
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-white/40 uppercase tracking-wider px-2">About</h3>
        <GlassCard>
          <p className="text-sm text-white/80 mb-2">FaucetX Rewards</p>
          <p className="text-xs text-white/40 leading-relaxed">
            FaucetX Rewards is a Web3-inspired rewards platform where users earn internal FaucetX Coins (FCX) through cloud mining, ads, tasks, and referrals. FCX is an off-chain in-app reward coin, not a cryptocurrency.
          </p>
          <div className="mt-3 pt-3 border-t border-white/10 space-y-1.5 text-xs">
            <div className="flex justify-between"><span className="text-white/40">Exchange Rate</span><span className="text-white/70">1 FCX = ${settings?.exchange_rate_fcx_usd ?? 0.001}</span></div>
            <div className="flex justify-between"><span className="text-white/40">Version</span><span className="text-white/70">1.0.0</span></div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

function ToggleRow({ icon: Icon, label, defaultOn = false, onClick }: { icon: typeof Bell; label: string; defaultOn?: boolean; onClick: () => void }) {
  const [on, setOn] = useState(defaultOn);
  return (
    <GlassCard className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center text-white/60">
        <Icon className="w-5 h-5" />
      </div>
      <span className="flex-1 text-sm font-medium text-white">{label}</span>
      <button
        onClick={() => { haptic('light'); setOn(!on); onClick(); }}
        className={`w-12 h-7 rounded-full transition-all relative ${on ? 'bg-fcx-500' : 'bg-white/10'}`}
      >
        <div className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${on ? 'left-6' : 'left-1'}`} />
      </button>
    </GlassCard>
  );
}

import { useState } from 'react';
