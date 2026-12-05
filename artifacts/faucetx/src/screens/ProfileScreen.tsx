import { useState, useCallback } from 'react';
import { User, Settings, Bell, Shield, ChevronRight, Moon, Sun, LogOut, Building2, Crown, HelpCircle, Wallet, QrCode, Copy, Check, CheckCircle, X, Pickaxe, Activity, Users } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { formatFCX, getDisplayName, getInitials } from '../lib/format';
import { haptic } from '../lib/telegram';
import { supabase } from '../lib/supabase';
import { Badge, StatCard } from '../components/ui';
import { showToast } from '../components/ui/Toast';
import { Modal } from '../components/ui/Toast';
import type { AppView } from '../lib/types';
import { motion, AnimatePresence } from 'framer-motion';

export function ProfileScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings, isAdmin, isAdvertiser, signOut, refreshProfile } = useAuth();
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [showHandleModal, setShowHandleModal] = useState(false);
  const [handleInput, setHandleInput] = useState('');
  const [handleLoading, setHandleLoading] = useState(false);
  const [handleCheck, setHandleCheck] = useState<{ available: boolean; message: string } | null>(null);

  const checkHandle = useCallback(async (value: string) => {
    const cleaned = value.toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (cleaned.length < 3) { setHandleCheck(null); return; }
    if (cleaned.length > 20) { setHandleCheck({ available: false, message: 'Max 20 characters' }); return; }
    const { data, error } = await supabase
      .from('profiles')
      .select('id')
      .ilike('faucetx_handle', cleaned)
      .neq('id', profile?.id || '')
      .maybeSingle();
    if (error) { setHandleCheck(null); return; }
    setHandleCheck(data ? { available: false, message: 'Handle taken' } : { available: true, message: 'Available!' });
  }, [profile]);

  const claimHandle = useCallback(async () => {
    if (!profile || !handleCheck?.available) return;
    setHandleLoading(true);
    const cleaned = handleInput.toLowerCase().replace(/[^a-z0-9_]/g, '');
    const { error } = await supabase
      .from('profiles')
      .update({ faucetx_handle: cleaned })
      .eq('id', profile.id);
    if (error) {
      showToast('error', 'Failed', error.message);
    } else {
      showToast('success', 'Handle Set!', `$${cleaned} is now your FaucetX Pay handle`);
      setShowHandleModal(false);
      await refreshProfile();
    }
    setHandleLoading(false);
  }, [profile, handleCheck, handleInput, refreshProfile]);

  if (!profile) return null;

  function toggleTheme() {
    haptic('light');
    setTheme(theme === 'dark' ? 'light' : 'dark');
    showToast('info', 'Theme', `${theme === 'dark' ? 'Light' : 'Dark'} mode coming soon`);
  }

  const menuItems: { icon: typeof User; label: string; view?: AppView; onClick?: () => void; badge?: string; color?: string }[] = [
    { icon: Bell, label: 'Notifications', view: 'notifications', color: 'text-brand-violet' },
    { icon: Crown, label: 'Leaderboard', view: 'leaderboard', color: 'text-brand-violet' },
    ...(settings?.advertising_enabled !== false ? [{ icon: Building2, label: 'Advertiser Dashboard', view: 'advertiser' as AppView, badge: isAdvertiser ? 'Active' : undefined, color: 'text-brand-success' }] : []),
    { icon: Shield, label: 'Admin Dashboard', view: 'admin', badge: isAdmin ? 'Admin' : undefined, color: 'text-brand-violet' },
  ];

  return (
    <div className="space-y-5 pb-4">
      <div className="text-center pt-2">
        <h1 className="text-2xl font-bold text-white tracking-tight">Profile</h1>
      </div>

      {/* Profile Avatar Card */}
      <div className="relative flex flex-col items-center mt-8">
        <div className="relative z-10 mb-4 h-24 w-24 rounded-full bg-btn p-1">
          <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-ink">
            {profile.photo_url ? (
              <img src={profile.photo_url} alt="avatar" className="w-full h-full object-cover" />
            ) : (
              <span className="text-3xl font-extrabold text-brand-cyan">
                {getInitials(profile.first_name, profile.last_name)}
              </span>
            )}
          </div>
        </div>
        
        <h2 className="text-2xl font-bold text-white tracking-tight">{getDisplayName(profile.first_name, profile.last_name, profile.username)}</h2>
        {profile.username && <p className="text-sm text-muted mt-1">@{profile.username}</p>}
        
        {/* FaucetX Pay Handle */}
        <button
          onClick={() => { haptic('light'); setShowHandleModal(true); }}
          className="mt-3 flex min-h-11 items-center gap-2 rounded-xl border border-cardLine bg-brand-violet/15 px-5 py-2 transition-transform active:scale-95"
        >
          <Wallet className="w-4 h-4 text-brand-violet" />
          {profile.faucetx_handle ? (
            <span className="text-sm font-bold text-brand-violet">${profile.faucetx_handle}</span>
          ) : (
            <span className="text-sm font-bold text-brand-violet">Claim FaucetX Pay Handle</span>
          )}
          {profile.is_verified && <CheckCircle className="w-4 h-4 text-brand-cyan" />}
        </button>
        
        <div className="flex gap-2 mt-4">
          <Badge color="fcx">Level {profile.mining_level}</Badge>
        </div>
      </div>

      {/* FaucetX Pay Handle Modal */}
      <Modal open={showHandleModal} onClose={() => setShowHandleModal(false)} title="FaucetX Pay Handle">
        <div className="space-y-4 p-2">
          <p className="text-sm text-muted">Choose a unique handle so others can send you FCX instantly.</p>
          {profile.faucetx_handle ? (
            <div className="space-y-2 rounded-xl border border-cardLine bg-brand-violet/15 p-4 text-center">
              <p className="text-xs text-muted uppercase tracking-wider">Your Handle</p>
              <p className="text-2xl font-extrabold text-brand-cyan">${profile.faucetx_handle}</p>
              <button
                onClick={() => { navigator.clipboard.writeText(`$${profile.faucetx_handle}`); showToast('success', 'Copied!', 'Handle copied to clipboard'); }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-violet"
              >
                <Copy className="w-3 h-3" /> Copy Handle
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-muted">$</span>
                <input
                  value={handleInput}
                  onChange={e => {
                    const v = e.target.value.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20);
                    setHandleInput(v);
                    checkHandle(v);
                  }}
                  placeholder="yourhandle"
                  className="w-full rounded-xl border border-cardLine bg-card py-3 pl-8 pr-4 text-lg font-bold text-white outline-none focus:border-cardLine"
                  maxLength={20}
                />
              </div>
              {handleCheck && (
                <div className={`flex items-center gap-2 text-sm font-semibold ${handleCheck.available ? 'text-brand-success' : 'text-brand-violet'}`}>
                  {handleCheck.available ? <CheckCircle className="w-4 h-4" /> : <X className="w-4 h-4" />}
                  {handleCheck.message}
                </div>
              )}
              <button
                onClick={claimHandle}
                disabled={!handleCheck?.available || handleLoading}
                className="w-full rounded-xl bg-btn py-4 text-lg font-semibold text-white transition-colors hover:bg-btn disabled:opacity-50"
              >
                {handleLoading ? 'Claiming...' : 'Claim Handle'}
              </button>
              <p className="text-xs text-muted text-center">3–20 characters · letters, numbers, underscores</p>
            </div>
          )}
        </div>
      </Modal>

      {/* Mini Stats Row */}
      <div className="grid grid-cols-3 gap-2.5">
        <StatCard icon={<Pickaxe className="h-5 w-5" />} label="Mines" value={Math.round(Number(profile.total_mines ?? 0)).toLocaleString('en-US')} color="accent" />
        <StatCard icon={<Activity className="h-5 w-5" />} label="Ads" value={Math.round(Number(profile.total_ads_watched ?? 0)).toLocaleString('en-US')} color="fcx" />
        <StatCard icon={<Users className="h-5 w-5" />} label="Refs" value={Math.round(Number(profile.referral_count ?? 0)).toLocaleString('en-US')} color="success" />
      </div>

      {/* Referral Quick Card */}
      <motion.div 
        whileTap={{ scale: 0.98 }}
        onClick={() => { haptic('light'); onNavigate('referrals'); }}
        className="relative cursor-pointer overflow-hidden rounded-card border border-cardLine bg-card p-5"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="mb-1 text-lg font-semibold text-white">Invite Friends</h3>
            <p className="text-sm text-muted">Earn rewards for every invite</p>
          </div>
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-violet/15 text-brand-violet">
            <Users className="w-6 h-6" />
          </div>
        </div>
      </motion.div>

      {/* Menu List */}
      <div className="overflow-hidden rounded-card border border-cardLine bg-card">
        {menuItems.map((item, i) => {
          const Icon = item.icon;
          if (!item.badge && (item.label.includes('Admin') && !isAdmin) || (item.label.includes('Advertiser') && !isAdvertiser)) {
            return null;
          }
          return (
            <div key={item.label}>
              {i > 0 && <div className="mx-4 h-px bg-cardLine" />}
              <button
                onClick={() => { haptic('light'); item.view && onNavigate(item.view); }}
                className="flex min-h-14 w-full items-center gap-4 p-4 transition-colors hover:bg-cardRaised active:bg-cardRaised"
              >
                <div className={`flex h-10 w-10 items-center justify-center rounded-xl bg-cardRaised ${item.color}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <span className="flex-1 text-left text-base font-semibold text-white">{item.label}</span>
                {item.badge && <Badge color="success" size="sm">{item.badge}</Badge>}
                <ChevronRight className="w-5 h-5 text-muted" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Settings List */}
      <div className="overflow-hidden rounded-card border border-cardLine bg-card">
        <button onClick={toggleTheme} className="flex min-h-14 w-full items-center gap-4 p-4 transition-colors hover:bg-cardRaised active:bg-cardRaised">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cardRaised text-muted">
            {theme === 'dark' ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
          </div>
          <span className="flex-1 text-left text-base font-semibold text-white">Appearance</span>
          <span className="text-sm font-bold text-muted capitalize mr-2">{theme}</span>
        </button>
        <div className="mx-4 h-px bg-cardLine" />
        <button onClick={() => { haptic('light'); onNavigate('settings'); }} className="flex min-h-14 w-full items-center gap-4 p-4 transition-colors hover:bg-cardRaised active:bg-cardRaised">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cardRaised text-muted">
            <Settings className="w-5 h-5" />
          </div>
          <span className="flex-1 text-left text-base font-semibold text-white">App Settings</span>
          <ChevronRight className="w-5 h-5 text-muted" />
        </button>
        <div className="mx-4 h-px bg-cardLine" />
        <button onClick={() => showToast('info', 'Support', 'Contact @FaucetXSupport')} className="flex min-h-14 w-full items-center gap-4 p-4 transition-colors hover:bg-cardRaised active:bg-cardRaised">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cardRaised text-muted">
            <HelpCircle className="w-5 h-5" />
          </div>
          <span className="flex-1 text-left text-base font-semibold text-white">Support</span>
          <ChevronRight className="w-5 h-5 text-muted" />
        </button>
      </div>

      {/* Sign Out */}
      <button
        onClick={() => { haptic('medium'); signOut(); }}
        className="w-full flex items-center justify-center gap-3 p-4 rounded-[20px] border border-violetLine/20 text-brand-violet font-bold active:scale-95 transition-all hover:bg-brand-violet/10"
      >
        <LogOut className="w-5 h-5" />
        Sign Out Securely
      </button>

      <p className="text-center text-xs font-bold text-white/20 uppercase tracking-widest pt-4">FaucetX v1.0.0</p>
    </div>
  );
}
