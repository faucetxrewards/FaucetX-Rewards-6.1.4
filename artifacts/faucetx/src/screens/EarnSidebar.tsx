import { motion, AnimatePresence } from 'framer-motion';
import {
  Home, CheckSquare, BarChart2, Gamepad2, Gift, Link as LinkIcon,
  MousePointerClick, Flame, Crown, Ticket, FerrisWheel, Map, Trophy, History, X,
} from 'lucide-react';
import { haptic } from '../lib/telegram';
import { FCXAmount } from '../components/FCXAmount';
import type { AppView, Profile } from '../lib/types';

interface EarnSidebarProps {
  profile: Profile;
  currentView: AppView;
  onClose: () => void;
  onNavigate: (v: AppView) => void;
}

interface MenuItemProps {
  icon: React.ElementType;
  label: string;
  view?: AppView;
  active?: boolean;
  comingSoon?: boolean;
  currentView: AppView;
  onNavigate: (v: AppView) => void;
  onClose: () => void;
}

function MenuItem({ icon: Icon, label, view, active, comingSoon, currentView, onNavigate, onClose }: MenuItemProps) {
  const isActive = active || (view && currentView === view);

  function handlePress() {
    if (comingSoon || !view) return;
    haptic('light');
    onNavigate(view);
    onClose();
  }

  return (
    <button
      onClick={handlePress}
      disabled={comingSoon}
      className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl transition-all ${
        isActive
          ? 'bg-brand-violet/15 text-brand-violet'
          : comingSoon
          ? 'opacity-40 cursor-default text-brand-cyan'
          : 'text-muted hover:bg-cardRaised hover:text-white active:scale-[0.98]'
      }`}
    >
      <div className="flex items-center gap-3.5">
        <Icon
          size={18}
          color={isActive ? 'var(--color-brand-cyan)' : comingSoon ? 'var(--color-brand-cyan)' : 'var(--color-muted)'}
          strokeWidth={isActive ? 2.5 : 2}
        />
        <span className={`text-sm font-semibold ${isActive ? 'text-brand-cyan' : comingSoon ? 'text-brand-cyan' : 'text-white'}`}>
          {label}
        </span>
      </div>
      {comingSoon && (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-card border border-card2 text-brand-cyan">
          Soon
        </span>
      )}
    </button>
  );
}

export function EarnSidebar({ profile, currentView, onClose, onNavigate }: EarnSidebarProps) {
  const initials = ((profile.first_name?.[0] || '') + (profile.last_name?.[0] || profile.username?.[0] || '')).toUpperCase() || 'U';

  return (
    <AnimatePresence>
      <motion.div
        key="sidebar-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
        className="fixed inset-0 z-[90] bg-card backdrop-blur-sm"
      />

      <motion.div
        key="sidebar-panel"
        initial={{ x: '-100%' }}
        animate={{ x: 0 }}
        exit={{ x: '-100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 220 }}
        className="fixed top-0 left-0 bottom-0 z-[100] w-[280px] bg-card border-r border-card2 flex flex-col "
      >
        <div className="p-5 pt-12 border-b border-card2 relative">
          <button
            onClick={onClose}
            className="absolute top-4 right-4 w-8 h-8 rounded-full bg-card border border-card2 flex items-center justify-center active:scale-90 transition-transform"
          >
            <X size={16} color="var(--color-muted)" />
          </button>

          <div className="flex items-center gap-3.5 mb-5">
            {profile.photo_url ? (
              <img
                src={profile.photo_url}
                alt="avatar"
                className="w-12 h-12 rounded-full object-cover border-2 border-card2"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-card border border-card2 flex items-center justify-center font-bold text-brand-cyan text-lg">
                {initials}
              </div>
            )}
            <div>
              <div className="text-white text-sm font-bold leading-tight">
                {profile.first_name || profile.username || 'User'}
                {profile.last_name ? ` ${profile.last_name}` : ''}
              </div>
              <div className="text-brand-cyan text-xs mt-0.5">
                @{profile.faucetx_handle || profile.username || 'user'}
              </div>
            </div>
          </div>

          <div className="bg-card border border-card2 flex items-center justify-between px-4 py-3 rounded-xl">
            <span className="text-muted text-xs font-semibold">Balance</span>
            <FCXAmount amount={profile.wallet_balance} size={14} className="text-brand-violet text-sm font-bold" />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-4 px-3 space-y-1" style={{ scrollbarWidth: 'none' }}>
          <MenuItem icon={Home} label="Earn Home" view="tasks" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={CheckSquare} label="Tasks" view="earn-tasks" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={BarChart2} label="Surveys" view="surveys" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={Gamepad2} label="Games" view="games" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={Gift} label="Offerwalls" view="offerwalls" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={LinkIcon} label="Shortlinks" view="shortlinks" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={MousePointerClick} label="Paid Clicks" view="paid-clicks" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={Flame} label="Daily Streak" view="bonus" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
           <MenuItem icon={Ticket} label="Bonus Code" view="bonus-code" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={Crown} label="Hourly Crown" view="hourly-crown" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />

          <div className="h-px mx-3 my-3 bg-cardRaised" />

          <MenuItem icon={FerrisWheel} label="Lucky Spin" comingSoon currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={Map} label="Quests" comingSoon currentView={currentView} onNavigate={onNavigate} onClose={onClose} />

          <div className="h-px mx-3 my-3 bg-cardRaised" />

          <MenuItem icon={Trophy} label="Leaderboard" view="leaderboard" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
          <MenuItem icon={History} label="Rewards History" view="rewards-history" currentView={currentView} onNavigate={onNavigate} onClose={onClose} />
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
