import { Home, Pickaxe, ListChecks, Wallet, User } from 'lucide-react';
import { haptic } from '../lib/telegram';
import type { AppView } from '../lib/types';

const navItems: { view: AppView; icon: typeof Home; label: string }[] = [
  { view: 'home', icon: Home, label: 'Home' },
  { view: 'mining', icon: Pickaxe, label: 'Mine' },
  { view: 'tasks', icon: ListChecks, label: 'Tasks' },
  { view: 'wallet', icon: Wallet, label: 'Wallet' },
  { view: 'profile', icon: User, label: 'Profile' },
];

export function BottomNav({ current, onNavigate }: { current: AppView; onNavigate: (v: AppView) => void }) {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 glass border-t border-white/10 safe-bottom">
      <div className="flex items-stretch max-w-md mx-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = current === item.view ||
            (item.view === 'profile' && (current === 'profile' || current === 'settings' || current === 'notifications'));
          return (
            <button
              key={item.view}
              onClick={() => {
                haptic('light');
                onNavigate(item.view);
              }}
              className={`nav-item ${active ? 'nav-item-active' : 'nav-item-inactive'}`}
            >
              <Icon className={`w-6 h-6 ${active ? 'fill-fcx-500/20' : ''}`} strokeWidth={active ? 2.5 : 2} />
              <span className="text-[10px] font-medium">{item.label}</span>
              {active && <div className="w-1 h-1 rounded-full bg-fcx-400 mt-0.5" />}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
