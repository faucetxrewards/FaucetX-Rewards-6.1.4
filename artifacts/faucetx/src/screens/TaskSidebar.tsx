import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckSquare, FileText, LayoutList, X } from 'lucide-react';
import { haptic } from '../lib/telegram';
import { FCXAmount } from '../components/FCXAmount';
import type { Profile } from '../lib/types';

type TaskTab = 'available' | 'submissions' | 'disputes';

interface TaskSidebarProps {
  profile: Profile;
  activeTab: TaskTab;
  pendingSubmissionsCount: number;
  activeDisputesCount: number;
  onClose: () => void;
  onSelect: (tab: TaskTab) => void;
}

const items = [
  { tab: 'available' as const, label: 'Available Tasks', icon: LayoutList },
  { tab: 'submissions' as const, label: 'Submissions', icon: FileText },
  { tab: 'disputes' as const, label: 'Disputes', icon: AlertCircle },
];

export function TaskSidebar({ profile, activeTab, pendingSubmissionsCount, activeDisputesCount, onClose, onSelect }: TaskSidebarProps) {
  const initials = ((profile.first_name?.[0] || '') + (profile.last_name?.[0] || profile.username?.[0] || '')).toUpperCase() || 'U';

  return (
    <AnimatePresence>
      <motion.div
        key="task-sidebar-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-[90] bg-card backdrop-blur-sm"
      />
      <motion.aside
        key="task-sidebar-panel"
        initial={{ x: '-100%' }}
        animate={{ x: 0 }}
        exit={{ x: '-100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 220 }}
        onClick={(event) => event.stopPropagation()}
        className="fixed top-0 left-0 bottom-0 z-[100] w-[280px] bg-card border-r border-card2 flex flex-col "
      >
        <div className="p-5 pt-12 border-b border-card2 relative">
          <button onClick={onClose} className="absolute top-4 right-4 w-8 h-8 rounded-full bg-card border border-card2 flex items-center justify-center active:scale-90 transition-transform" aria-label="Close task menu">
            <X size={16} color="var(--color-muted)" />
          </button>
          <div className="flex items-center gap-3.5 mb-5">
            {profile.photo_url ? (
              <img src={profile.photo_url} alt="avatar" className="w-12 h-12 rounded-full object-cover border-2 border-card2" />
            ) : (
              <div className="w-12 h-12 rounded-full bg-card border border-card2 flex items-center justify-center font-bold text-brand-cyan text-lg">{initials}</div>
            )}
            <div>
              <div className="text-white text-sm font-bold leading-tight">{profile.first_name || profile.username || 'User'}{profile.last_name ? ` ${profile.last_name}` : ''}</div>
              <div className="text-brand-cyan text-xs mt-0.5">@{profile.faucetx_handle || profile.username || 'user'}</div>
            </div>
          </div>
          <div className="bg-card border border-card2 flex items-center justify-between px-4 py-3 rounded-xl">
            <span className="text-muted text-xs font-semibold">Balance</span>
            <FCXAmount amount={profile.wallet_balance} size={14} className="text-brand-violet text-sm font-bold" />
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1" aria-label="Task menu">
          {items.map(({ tab, label, icon: Icon }) => {
            const active = activeTab === tab;
            const count = tab === 'submissions' ? pendingSubmissionsCount : tab === 'disputes' ? activeDisputesCount : 0;
            return (
              <button
                key={tab}
                onClick={() => { haptic('light'); onSelect(tab); }}
                className={`flex w-full items-center justify-between rounded-xl px-4 py-3.5 transition-all ${active ? 'bg-brand-violet/15 text-brand-violet' : 'text-muted hover:bg-cardRaised hover:text-white active:scale-[0.98]'}`}
              >
                <span className="flex items-center gap-3.5">
                  <Icon size={18} color={active ? 'var(--color-brand-cyan)' : 'var(--color-muted)'} strokeWidth={active ? 2.5 : 2} />
                  <span className={`text-sm font-semibold ${active ? 'text-brand-cyan' : 'text-white'}`}>{label}</span>
                </span>
                {count > 0 && <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${active ? 'bg-brand-violet/15 text-brand-violet' : 'bg-white/10 text-muted'}`}>{count}</span>}
              </button>
            );
          })}
        </nav>
      </motion.aside>
    </AnimatePresence>
  );
}