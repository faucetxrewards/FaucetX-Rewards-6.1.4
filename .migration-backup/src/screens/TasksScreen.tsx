import { useEffect, useState, useCallback } from 'react';
import { ListChecks, ExternalLink, CheckCircle2, Lock, RefreshCw } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { FCXCoin } from '../components/FCXCoin';
import { formatFCX } from '../lib/format';
import { haptic, hapticNotify, openExternalLink } from '../lib/telegram';
import { GlassCard, Badge, EmptyState } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import { showToast } from '../components/ui/Toast';
import type { SponsoredTask, TaskCompletion } from '../lib/types';

export function TasksScreen() {
  const { profile, refreshProfile } = useAuth();
  const [tasks, setTasks] = useState<SponsoredTask[]>([]);
  const [completions, setCompletions] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [completing, setCompleting] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!profile) return;
    const [taskRes, compRes] = await Promise.all([
      supabase
        .from('sponsored_tasks')
        .select('*')
        .eq('status', 'active')
        .order('reward_amount', { ascending: false }),
      supabase
        .from('task_completions')
        .select('task_id')
        .eq('user_id', profile.id),
    ]);
    setTasks((taskRes.data as SponsoredTask[]) ?? []);
    setCompletions(new Set((compRes.data as TaskCompletion[])?.map((c) => c.task_id) ?? []));
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  async function completeTask(task: SponsoredTask) {
    if (!profile || completions.has(task.id)) return;
    setCompleting(task.id);
    haptic('medium');
    try {
      // If task has a URL, open it first
      if (task.url) {
        openExternalLink(task.url);
        // Wait a bit for the user to visit
        await new Promise((r) => setTimeout(r, 2000));
      }

      const { data, error } = await supabase.rpc('complete_task', {
        p_task_id: task.id,
        p_verification_data: { url: task.url, timestamp: Date.now() },
      });

      if (error) throw error;
      if (data?.success) {
        hapticNotify('success');
        showToast('success', 'Task Completed!', `+${formatFCX(data.reward)} FCX earned.`);
        setCompletions((prev) => new Set([...prev, task.id]));
        await refreshProfile();
      } else {
        hapticNotify('warning');
        showToast('warning', 'Cannot Complete', data?.error || 'Task unavailable.');
      }
    } catch {
      hapticNotify('error');
      showToast('error', 'Task Failed', 'Please try again.');
    } finally {
      setCompleting(null);
    }
  }

  if (loading) return <SkeletonList count={4} />;

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Sponsored Tasks</h1>
          <p className="text-sm text-white/50">Complete tasks to earn FCX</p>
        </div>
        <button onClick={load} className="w-10 h-10 rounded-xl glass-card-dark flex items-center justify-center active:scale-95">
          <RefreshCw className="w-5 h-5 text-white/60" />
        </button>
      </div>

      {tasks.length === 0 ? (
        <EmptyState
          icon={<ListChecks className="w-8 h-8" />}
          title="No Tasks Available"
          message="Check back later for new sponsored tasks and earning opportunities."
        />
      ) : (
        <div className="space-y-3">
          {tasks.map((task) => {
            const completed = completions.has(task.id);
            const budgetExhausted = task.budget > 0 && task.spent >= task.budget;
            const disabled = completed || budgetExhausted || completing === task.id;

            return (
              <GlassCard key={task.id} className={`${completed ? 'opacity-60' : ''}`}>
                <div className="flex items-start gap-3">
                  <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${
                    completed ? 'bg-success-500/10 text-success-400' :
                    budgetExhausted ? 'bg-white/5 text-white/30' :
                    'bg-fcx-500/10 text-fcx-400'
                  }`}>
                    {completed ? <CheckCircle2 className="w-6 h-6" /> :
                     budgetExhausted ? <Lock className="w-6 h-6" /> :
                     getTaskIcon(task.task_type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <h3 className="font-semibold text-white text-sm">{task.title}</h3>
                      <Badge color="accent" size="sm">
                        <FCXCoin size={12} />
                        {formatFCX(task.reward_amount)}
                      </Badge>
                    </div>
                    {task.description && <p className="text-xs text-white/50 mb-2">{task.description}</p>}
                    <div className="flex items-center gap-3 text-xs text-white/40">
                      <span className="capitalize">{task.task_type}</span>
                      <span>•</span>
                      <span>{task.completed_count} done</span>
                      {task.budget > 0 && (
                        <>
                          <span>•</span>
                          <span>{formatFCX(task.budget - task.spent)} left</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => completeTask(task)}
                  disabled={disabled}
                  className={`w-full mt-3 py-2.5 rounded-xl font-medium text-sm transition-all ${
                    completed ? 'bg-success-500/10 text-success-400' :
                    budgetExhausted ? 'bg-white/5 text-white/30' :
                    'btn-primary'
                  } ${completing === task.id ? 'opacity-50' : ''}`}
                >
                  {completed ? '✓ Completed' :
                   budgetExhausted ? 'Budget Exhausted' :
                   completing === task.id ? 'Verifying...' :
                   task.url ? 'Visit & Complete' : 'Complete Task'}
                </button>
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
}

function getTaskIcon(type: string) {
  switch (type) {
    case 'visit': return <ExternalLink className="w-6 h-6" />;
    case 'join': return <ListChecks className="w-6 h-6" />;
    case 'follow': return <ListChecks className="w-6 h-6" />;
    case 'subscribe': return <ListChecks className="w-6 h-6" />;
    default: return <ListChecks className="w-6 h-6" />;
  }
}
