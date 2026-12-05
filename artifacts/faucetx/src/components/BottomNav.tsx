import { House, Pickaxe, Sparkles, UserRound, Wallet, type LucideIcon } from 'lucide-react';
import { haptic } from '../lib/telegram';
import type { AppView } from '../lib/types';

const navItems: { view: AppView; icon: LucideIcon; label: string }[] = [
  { view: 'home', icon: House, label: 'Home' },
  { view: 'mining', icon: Pickaxe, label: 'Mine' },
  { view: 'tasks', icon: Sparkles, label: 'Earn' },
  { view: 'wallet', icon: Wallet, label: 'Wallet' },
  { view: 'profile', icon: UserRound, label: 'Profile' },
];

export function BottomNav({ current, onNavigate }: { current: AppView; onNavigate: (v: AppView) => void }) {
  return (
    <nav
      aria-label="Main navigation"
      className="fixed inset-x-3.5 bottom-[calc(14px+env(safe-area-inset-bottom))] z-50 flex h-[68px] items-center gap-1 rounded-full border border-cardLine bg-navbg px-2 shadow-nav"
    >
      {navItems.map((item) => {
        const earnViews: AppView[] = ['tasks', 'earn-tasks', 'surveys', 'games', 'offerwalls', 'shortlinks', 'paid-clicks', 'hourly-crown', 'rewards-history'];
        const active = current === item.view ||
          (item.view === 'profile' && (current === 'profile' || current === 'settings' || current === 'notifications')) ||
          (item.view === 'tasks' && earnViews.includes(current));
        const Icon = item.icon;
        return (
          <button
            key={item.view}
            type="button"
            aria-label={item.label}
            aria-current={active ? 'page' : undefined}
            onClick={() => {
              haptic('light');
              onNavigate(item.view);
            }}
            className={active
              ? 'flex h-[54px] shrink-0 items-center justify-center gap-2 rounded-full bg-btn px-5 text-white'
              : 'flex h-[54px] flex-1 items-center justify-center rounded-full text-muted transition-colors hover:bg-cardRaised hover:text-white'}
          >
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            {active && <span className="text-xs font-bold">{item.label}</span>}
          </button>
        );
      })}
    </nav>
  );
}
