import { useEffect, useState, useCallback } from 'react';
import { BellOff, CheckCheck, Gift, Trophy, Info, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { timeAgo } from '../lib/format';
import { haptic } from '../lib/telegram';
import { GlassCard, EmptyState } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import type { Notification } from '../lib/types';

export function NotificationsScreen() {
  const { profile } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!profile) return;
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(50);
    setNotifications((data as Notification[]) ?? []);
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  async function markAllRead() {
    if (!profile) return;
    haptic('medium');
    await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', profile.id)
      .eq('is_read', false);
    await load();
  }

  async function markRead(id: string) {
    haptic('light');
    await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', id);
    await load();
  }

  const iconMap = {
    info: { icon: Info, color: 'text-fcx-400 bg-fcx-500/10' },
    success: { icon: CheckCircle2, color: 'text-success-400 bg-success-500/10' },
    warning: { icon: AlertTriangle, color: 'text-warning-400 bg-warning-500/10' },
    error: { icon: AlertTriangle, color: 'text-error-400 bg-error-500/10' },
    reward: { icon: Gift, color: 'text-accent-400 bg-accent-500/10' },
    system: { icon: Trophy, color: 'text-fcx-400 bg-fcx-500/10' },
  };

  if (loading) return <SkeletonList count={4} />;

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Notifications</h1>
          <p className="text-sm text-white/50">{unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}</p>
        </div>
        {unreadCount > 0 && (
          <button onClick={markAllRead} className="flex items-center gap-2 px-3 py-2 rounded-xl glass-card-dark text-sm text-white/60 active:scale-95">
            <CheckCheck className="w-4 h-4" />
            Mark all read
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <EmptyState
          icon={<BellOff className="w-8 h-8" />}
          title="No Notifications"
          message="You'll see reward alerts, announcements, and updates here."
        />
      ) : (
        <div className="space-y-2">
          {notifications.map((notif) => {
            const config = iconMap[notif.type] || iconMap.info;
            const Icon = config.icon;
            return (
              <GlassCard
                key={notif.id}
                onClick={() => !notif.is_read && markRead(notif.id)}
                className={`${!notif.is_read ? 'border-fcx-500/20 bg-fcx-500/5' : 'opacity-70'}`}
              >
                <div className="flex items-start gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${config.color}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-white">{notif.title}</p>
                      {!notif.is_read && <span className="w-2 h-2 rounded-full bg-fcx-400 flex-shrink-0 mt-1.5" />}
                    </div>
                    {notif.body && <p className="text-xs text-white/50 mt-0.5">{notif.body}</p>}
                    <p className="text-[10px] text-white/30 mt-1">{timeAgo(notif.created_at)}</p>
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
}
