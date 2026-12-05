import { useState } from 'react';
import { User, Settings, Bell, Shield, ChevronRight, Moon, Sun, LogOut, Building2, Crown, HelpCircle } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { formatFCX, getDisplayName, getInitials } from '../lib/format';
import { haptic } from '../lib/telegram';
import { Badge } from '../components/ui';
import { showToast } from '../components/ui/Toast';
import type { AppView } from '../lib/types';

export function ProfileScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, isAdmin, isAdvertiser, signOut } = useAuth();
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  if (!profile) return null;

  function toggleTheme() {
    haptic('light');
    setTheme(theme === 'dark' ? 'light' : 'dark');
    showToast('info', 'Theme', `${theme === 'dark' ? 'Light' : 'Dark'} mode coming soon`);
  }

  const menuItems: { icon: typeof User; label: string; view?: AppView; onClick?: () => void; badge?: string; color?: string }[] = [
    { icon: Bell, label: 'Notifications', view: 'notifications', color: 'text-fcx-400' },
    { icon: Crown, label: 'Leaderboard', view: 'leaderboard', color: 'text-warning-400' },
    { icon: Building2, label: 'Advertiser Dashboard', view: 'advertiser', badge: isAdvertiser ? 'Active' : undefined, color: 'text-success-400' },
    { icon: Shield, label: 'Admin Dashboard', view: 'admin', badge: isAdmin ? 'Admin' : undefined, color: 'text-accent-400' },
  ];

  return (
    <div className="space-y-4 pb-4">
      {/* Profile Header */}
      <div className="glass-card-dark p-6 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-40 h-40 bg-fcx-500/10 rounded-full blur-3xl" />
        <div className="relative flex items-center gap-4">
          {profile.photo_url ? (
            <img src={profile.photo_url} alt="avatar" className="w-20 h-20 rounded-full object-cover border-2 border-fcx-500/30" />
          ) : (
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-fcx-500/20 to-fcx-700/20 flex items-center justify-center text-2xl font-bold text-fcx-400">
              {getInitials(profile.first_name, profile.last_name)}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-bold text-white truncate">{getDisplayName(profile.first_name, profile.last_name, profile.username)}</h2>
            {profile.username && <p className="text-sm text-white/50">@{profile.username}</p>}
            <div className="flex items-center gap-2 mt-1">
              <Badge color="fcx" size="sm">Lv. {profile.mining_level}</Badge>
              <Badge color="accent" size="sm">{formatFCX(profile.wallet_balance)} FCX</Badge>
            </div>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-2">
        <div className="glass-card-dark p-3 text-center">
          <p className="text-lg font-bold text-white">{profile.total_mines}</p>
          <p className="text-[10px] text-white/40">Mines</p>
        </div>
        <div className="glass-card-dark p-3 text-center">
          <p className="text-lg font-bold text-white">{profile.total_ads_watched}</p>
          <p className="text-[10px] text-white/40">Ads</p>
        </div>
        <div className="glass-card-dark p-3 text-center">
          <p className="text-lg font-bold text-white">{profile.referral_count}</p>
          <p className="text-[10px] text-white/40">Refs</p>
        </div>
      </div>

      {/* Menu */}
      <div className="space-y-2">
        {menuItems.map((item) => {
          const Icon = item.icon;
          if (!item.badge && (item.label.includes('Admin') && !isAdmin) || (item.label.includes('Advertiser') && !isAdvertiser)) {
            return null;
          }
          return (
            <button
              key={item.label}
              onClick={() => { haptic('light'); item.view && onNavigate(item.view); }}
              className="glass-card-dark p-4 flex items-center gap-3 w-full active:scale-[0.98] transition-all"
            >
              <div className={`w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center ${item.color}`}>
                <Icon className="w-5 h-5" />
              </div>
              <span className="flex-1 text-left text-sm font-medium text-white">{item.label}</span>
              {item.badge && <Badge color="success" size="sm">{item.badge}</Badge>}
              <ChevronRight className="w-4 h-4 text-white/30" />
            </button>
          );
        })}
      </div>

      {/* Settings */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-white/40 uppercase tracking-wider px-2">Settings</h3>
        <button onClick={toggleTheme} className="glass-card-dark p-4 flex items-center gap-3 w-full active:scale-[0.98] transition-all">
          <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center text-white/60">
            {theme === 'dark' ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
          </div>
          <span className="flex-1 text-left text-sm font-medium text-white">Theme</span>
          <span className="text-xs text-white/40 capitalize">{theme}</span>
        </button>

        <button onClick={() => { haptic('light'); onNavigate('settings'); }} className="glass-card-dark p-4 flex items-center gap-3 w-full active:scale-[0.98] transition-all">
          <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center text-white/60">
            <Settings className="w-5 h-5" />
          </div>
          <span className="flex-1 text-left text-sm font-medium text-white">App Settings</span>
          <ChevronRight className="w-4 h-4 text-white/30" />
        </button>

        <button onClick={() => showToast('info', 'Support', 'Contact @FaucetXSupport on Telegram')} className="glass-card-dark p-4 flex items-center gap-3 w-full active:scale-[0.98] transition-all">
          <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center text-white/60">
            <HelpCircle className="w-5 h-5" />
          </div>
          <span className="flex-1 text-left text-sm font-medium text-white">Help & Support</span>
          <ChevronRight className="w-4 h-4 text-white/30" />
        </button>
      </div>

      {/* Sign Out */}
      <button
        onClick={() => { haptic('medium'); signOut(); }}
        className="glass-card-dark p-4 flex items-center gap-3 w-full active:scale-[0.98] transition-all border-error-500/20"
      >
        <div className="w-10 h-10 rounded-xl bg-error-500/10 flex items-center justify-center text-error-400">
          <LogOut className="w-5 h-5" />
        </div>
        <span className="flex-1 text-left text-sm font-medium text-error-400">Sign Out</span>
      </button>

      <p className="text-center text-xs text-white/30 py-2">FaucetX Rewards v1.0.0</p>
    </div>
  );
}
