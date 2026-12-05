import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, FileText, Menu, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { AppView, SponsoredTask, TaskCompletion, TaskDispute, TaskSession } from '../lib/types';
import {
  detectCountryCode,
  detectDeviceType,
  fetchApprovedTaskHistory,
  fetchAvailableTasks,
  fetchTaskDisputes,
  fetchTaskServerTime,
  fetchTaskSubmissions,
} from '../lib/tasks';
import {
  fetchOfferwallMeRewards,
  fetchOfferwallMeTaskSessions,
  fetchOfferwallMeTasks,
  type OfferwallMeReward,
  type OfferwallMeTask,
  type OfferwallMeTaskSession,
} from '../lib/offerwallMeTasks';
import { SkeletonList } from '../components/ui/Skeleton';
import { showToast } from '../components/ui/Toast';
import { DisputesTab } from '../components/tasks/DisputesTab';
import { UnifiedTaskMarketplace } from '../components/tasks/UnifiedTaskMarketplace';
import { TaskSidebar } from './TaskSidebar';

type MarketplaceView = 'available' | 'submissions' | 'approved';
type ActiveView = MarketplaceView | 'disputes';

const VIEW_TABS: { id: MarketplaceView; label: string; icon: typeof Sparkles }[] = [
  { id: 'available', label: 'Available', icon: Sparkles },
  { id: 'submissions', label: 'Submissions', icon: FileText },
  { id: 'approved', label: 'Approved', icon: ShieldCheck },
];

export function TasksScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, session, refreshProfile } = useAuth();
  const token = session?.access_token ?? null;

  const [activeView, setActiveView] = useState<ActiveView>('available');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const [tasks, setTasks] = useState<SponsoredTask[]>([]);
  const [completions, setCompletions] = useState<TaskCompletion[]>([]);
  const [sessions, setSessions] = useState<TaskSession[]>([]);
  const [disputes, setDisputes] = useState<TaskDispute[]>([]);

  const [offerwallTasks, setOfferwallTasks] = useState<OfferwallMeTask[]>([]);
  const [offerwallSessions, setOfferwallSessions] = useState<OfferwallMeTaskSession[]>([]);
  const [offerwallRewards, setOfferwallRewards] = useState<OfferwallMeReward[]>([]);
  const [offerwallError, setOfferwallError] = useState<string | null>(null);
  const [offerwallLoading, setOfferwallLoading] = useState(true);

  const [serverNow, setServerNow] = useState(() => new Date().toISOString());

  const load = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const [available, approvedHistory, subs, disps, serverTime] = await Promise.all([
        fetchAvailableTasks(detectCountryCode(), detectDeviceType()),
        fetchApprovedTaskHistory(profile.id),
        fetchTaskSubmissions(profile.id),
        fetchTaskDisputes(profile.id),
        fetchTaskServerTime().catch(() => null),
      ]);
      setTasks(available);
      setCompletions(approvedHistory);
      setSessions(subs);
      setDisputes(disps);
      if (serverTime) setServerNow(serverTime);
    } catch (error) {
      console.error(error);
      showToast('error', 'Unable to load tasks', 'Please try again later.');
    } finally {
      setLoading(false);
    }
  }, [profile]);

  const loadPartner = useCallback(async () => {
    if (!token) {
      setOfferwallTasks([]);
      setOfferwallSessions([]);
      setOfferwallRewards([]);
      setOfferwallLoading(false);
      return;
    }
    setOfferwallLoading(true);
    try {
      const [partnerTasks, partnerSessionData, partnerRewards] = await Promise.all([
        fetchOfferwallMeTasks(token),
        fetchOfferwallMeTaskSessions(token),
        fetchOfferwallMeRewards(token),
      ]);
      setOfferwallTasks(partnerTasks);
      setOfferwallSessions(partnerSessionData.sessions);
      setOfferwallRewards(partnerRewards);
      if (partnerSessionData.serverNow) setServerNow(partnerSessionData.serverNow);
      setOfferwallError(null);
    } catch (error) {
      console.error(error);
      setOfferwallError(error instanceof Error ? error.message : 'Partner tasks are unavailable.');
    } finally {
      setOfferwallLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadPartner(); }, [loadPartner]);

  const handleRefresh = useCallback(async () => {
    await Promise.all([refreshProfile(), load(), loadPartner()]);
  }, [refreshProfile, load, loadPartner]);

  const handleSidebarSelect = useCallback((tab: 'available' | 'submissions' | 'disputes') => {
    setActiveView(tab === 'available' ? 'available' : tab);
    setSidebarOpen(false);
  }, []);

  const pendingSubmissionsCount = sessions.filter(s => ['pending_review', 'verification'].includes(s.status)).length;
  const activeDisputesCount = disputes.filter(d => !['resolved_approved', 'resolved_rejected', 'closed'].includes(d.status)).length;

  return (
    <div className="space-y-5 pb-6">
      {sidebarOpen && profile && (
        <TaskSidebar
          profile={profile}
          activeTab={activeView === 'disputes' ? 'disputes' : activeView === 'submissions' ? 'submissions' : 'available'}
          pendingSubmissionsCount={pendingSubmissionsCount}
          activeDisputesCount={activeDisputesCount}
          onClose={() => setSidebarOpen(false)}
          onSelect={handleSidebarSelect}
        />
      )}

      <div className="flex items-center justify-between">
        <button
          data-testid="button-back-tasks"
          onClick={() => onNavigate('home')}
          aria-label="Back to Earn"
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.035] text-white transition active:scale-95"
        ><ArrowLeft className="h-5 w-5" /></button>
        <div className="flex items-center gap-2">
          <button
            data-testid="button-open-task-menu"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open task menu"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.035] text-white transition active:scale-95"
          ><Menu className="h-5 w-5" /></button>
          <button
            data-testid="button-refresh-tasks"
            onClick={() => void handleRefresh()}
            aria-label="Refresh tasks"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.035] text-white transition active:scale-95 disabled:opacity-50"
            disabled={loading || offerwallLoading}
          ><RefreshCw className={`h-4 w-4 ${loading || offerwallLoading ? 'animate-spin' : ''}`} /></button>
        </div>
      </div>

      <section className="relative overflow-hidden rounded-2xl border border-cardLine bg-card p-4 sm:p-5">
        <div className="relative flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-violet/15 text-brand-violet">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted">Earn FCX</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Task</h1>
            <p className="mt-1.5 max-w-sm text-sm leading-5 text-muted">
              Complete Simple tasks to earn FCX
            </p>
          </div>
        </div>
        <div className="relative mt-4 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-black/15 px-2.5 py-1.5 text-[11px] font-medium text-white">
            <ShieldCheck className="h-3.5 w-3.5 text-brand-success" /> Verified reward flow
          </span>
          <span className="rounded-full border border-white/[0.08] bg-black/15 px-2.5 py-1.5 text-[11px] font-medium text-muted">FaucetX + Offerwall.me</span>
        </div>
      </section>

      <nav aria-label="Task views" className="grid grid-cols-3 gap-2 rounded-2xl border border-white/[0.06] bg-card p-1.5">
        {VIEW_TABS.map((tab) => {
          const Icon = tab.icon;
          const selected = activeView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveView(tab.id)}
              aria-pressed={selected}
              className={`min-w-0 rounded-xl border px-1.5 py-3 text-center transition-all active:scale-[0.98] ${selected ? 'border-tealLine/20 bg-cardRaised  ' : 'border-transparent bg-transparent hover:bg-white/[0.03]'}`}
            >
              <Icon className={`mx-auto h-4 w-4 ${selected ? 'text-brand-cyan' : 'text-muted'}`} />
              <span className={`mt-1.5 block truncate text-[11px] font-bold ${selected ? 'text-white' : 'text-muted'}`}>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <div>
        {loading ? (
          <SkeletonList count={4} />
        ) : activeView === 'disputes' ? (
          <DisputesTab disputes={disputes} />
        ) : (
          <UnifiedTaskMarketplace
            view={activeView}
            tasks={tasks}
            sessions={sessions}
            completions={completions}
            offerwallTasks={offerwallTasks}
            offerwallSessions={offerwallSessions}
            offerwallRewards={offerwallRewards}
            offerwallError={offerwallError}
            offerwallLoading={offerwallLoading}
            serverNow={serverNow}
            token={token}
            onRefresh={handleRefresh}
          />
        )}
      </div>
    </div>
  );
}
