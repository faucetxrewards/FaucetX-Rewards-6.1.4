import { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './lib/auth';
import { initTelegram } from './lib/telegram';
import { ToastContainer } from './components/ui/Toast';
import { BottomNav } from './components/BottomNav';
import { HomeScreen } from './screens/HomeScreen';
import { MiningScreen } from './screens/MiningScreen';
import { TasksScreen } from './screens/TasksScreen';
import { WalletScreen } from './screens/WalletScreen';
import { ReferralsScreen } from './screens/ReferralsScreen';
import { LeaderboardScreen } from './screens/LeaderboardScreen';
import { BonusScreen } from './screens/BonusScreen';
import { NotificationsScreen } from './screens/NotificationsScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { AdvertiserScreen } from './screens/AdvertiserScreen';
import { AdminScreen } from './screens/AdminScreen';
import { SkeletonCard } from './components/ui/Skeleton';
import { Coins } from 'lucide-react';
import type { AppView } from './lib/types';

function AppContent() {
  const { profile, loading, settings } = useAuth();
  const [view, setView] = useState<AppView>('home');

  useEffect(() => {
    initTelegram();
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-4">
        <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-fcx-500/20 to-fcx-700/20 flex items-center justify-center animate-pulse-glow">
          <Coins className="w-10 h-10 text-fcx-400 animate-float" />
        </div>
        <div className="text-center">
          <h1 className="text-xl font-bold gradient-text mb-1">FaucetX Rewards</h1>
          <p className="text-sm text-white/40">Loading...</p>
        </div>
        <div className="w-full max-w-sm space-y-3 mt-4">
          <SkeletonCard lines={3} />
          <SkeletonCard lines={2} />
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-4">
        <div className="w-24 h-24 rounded-3xl bg-gradient-to-br from-fcx-500/20 to-fcx-700/20 flex items-center justify-center animate-float">
          <Coins className="w-12 h-12 text-fcx-400" />
        </div>
        <div className="text-center">
          <h1 className="text-2xl font-bold gradient-text mb-2">FaucetX Rewards</h1>
          <p className="text-sm text-white/50 max-w-xs">
            Please open this app through Telegram to start earning FCX coins.
          </p>
        </div>
      </div>
    );
  }

  // Maintenance mode check
  if (settings?.maintenance_mode && !view.startsWith('admin')) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-4">
        <div className="w-20 h-20 rounded-3xl bg-warning-500/20 flex items-center justify-center">
          <Coins className="w-10 h-10 text-warning-400" />
        </div>
        <div className="text-center">
          <h1 className="text-xl font-bold text-white mb-2">Under Maintenance</h1>
          <p className="text-sm text-white/50 max-w-xs">
            FaucetX Rewards is currently undergoing maintenance. Please check back soon.
          </p>
        </div>
      </div>
    );
  }

  // Show bottom nav for main app views
  const showNav = ['home', 'mining', 'tasks', 'wallet', 'profile', 'settings', 'notifications'].includes(view);

  return (
    <div className="min-h-screen pb-20">
      <div className="max-w-md mx-auto px-4 pt-4 safe-top">
        {view === 'home' && <HomeScreen onNavigate={setView} />}
        {view === 'mining' && <MiningScreen />}
        {view === 'tasks' && <TasksScreen />}
        {view === 'wallet' && <WalletScreen />}
        {view === 'referrals' && <ReferralsScreen />}
        {view === 'leaderboard' && <LeaderboardScreen />}
        {view === 'bonus' && <BonusScreen />}
        {view === 'notifications' && <NotificationsScreen />}
        {view === 'profile' && <ProfileScreen onNavigate={setView} />}
        {view === 'settings' && <SettingsScreen />}
        {view === 'advertiser' && <AdvertiserScreen onNavigate={setView} />}
        {view === 'admin' && <AdminScreen onNavigate={setView} />}
      </div>

      {showNav && <BottomNav current={view} onNavigate={setView} />}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
      <ToastContainer />
    </AuthProvider>
  );
}
