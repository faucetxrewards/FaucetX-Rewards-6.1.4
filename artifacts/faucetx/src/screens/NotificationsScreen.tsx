import { useEffect, useState, useCallback } from 'react';
import { BellOff, CheckCheck, Gift, Trophy, Info, AlertTriangle, CheckCircle2, ArrowLeft } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { timeAgo } from '../lib/format';
import { haptic } from '../lib/telegram';
import { GlassCard, EmptyState } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import type { AppView, Notification } from '../lib/types';
import { motion } from 'framer-motion';

export function NotificationsScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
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
    info: { icon: Info, color: 'text-brand-violet bg-brand-violet/15 border-violetLine' },
    success: { icon: CheckCircle2, color: 'text-brand-success bg-brand-success/10 border-brand-success/35' },
    warning: { icon: AlertTriangle, color: 'text-brand-violet bg-brand-violet/10 border-violetLine/20' },
    error: { icon: AlertTriangle, color: 'text-brand-violet bg-brand-violet/10 border-violetLine/20' },
    reward: { icon: Gift, color: 'text-brand-violet bg-brand-violet/15 border-cardLine' },
    system: { icon: Trophy, color: 'text-brand-violet bg-brand-violet/15 border-violetLine' },
  };

  if (loading) return <SkeletonList count={4} />;

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="space-y-5 pb-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button
            onClick={() => { haptic('light'); onNavigate('home'); }}
            className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all text-white"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">Alerts</h1>
            <p className="text-sm text-muted">{unreadCount > 0 ? `${unreadCount} new` : 'All caught up'}</p>
          </div>
        </div>
        {unreadCount > 0 && (
          <button onClick={markAllRead} className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all text-white">
            <CheckCheck className="w-5 h-5" />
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
        <div className="space-y-3">
          {notifications.map((notif, i) => {
            const config = iconMap[notif.type] || iconMap.info;
            const Icon = config.icon;
            return (
              <motion.div
                key={notif.id}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: Math.min(i * 0.05, 0.5) }}
              >
                <GlassCard
                  onClick={() => !notif.is_read && markRead(notif.id)}
                  className={`flex items-start gap-4 py-4 px-4 cursor-pointer ${!notif.is_read ? 'border-violetLine bg-violetCard ' : 'opacity-70'}`}
                >
                  <div className={`w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0 border ${config.color}`}>
                    <Icon className="w-6 h-6" />
                  </div>
                  <div className="flex-1 min-w-0 pt-0.5">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <p className="text-base font-bold text-white leading-tight">{notif.title}</p>
                      {!notif.is_read && <span className="mt-1 h-2.5 w-2.5 flex-shrink-0 rounded-full bg-brand-violet" />}
                    </div>
                    {notif.body && <p className="text-sm text-muted leading-snug mb-2">{notif.body}</p>}
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted">{timeAgo(notif.created_at)}</p>
                  </div>
                </GlassCard>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}