import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, ExternalLink, FileUp, Flame, ListChecks, Lock, Search, Star } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { FCXAmount } from '../FCXAmount';
import { formatFCX } from '../../lib/format';
import { haptic, hapticNotify, openExternalLink } from '../../lib/telegram';
import { Badge, EmptyState, GlassCard, SectionHeader, StatCard } from '../ui';
import { SkeletonList } from '../ui/Skeleton';
import { showToast } from '../ui/Toast';
import { supabase } from '../../lib/supabase';
import { SponsoredTask, TaskCategory, TaskSession } from '../../lib/types';
import { detectCountryCode, detectDeviceType, getTaskBanner, markTaskActionOpened, startTaskSession, verifyTaskSession } from '../../lib/tasks';

type Filter = TaskCategory | 'all';
const labels: Record<Filter, string> = { all: 'All', telegram_join: 'Telegram', website_visit: 'Website', app_install: 'Apps', social_follow: 'Social', survey: 'Surveys', custom: 'Other' };
const completeStatuses = new Set(['verified', 'rewarded']);

function duration(task: SponsoredTask) {
  return `${task.task_config?.reward.estimated_completion_minutes ?? 1} min`;
}

function verification(task: SponsoredTask) {
  return task.task_config?.verification.method ?? (task.verification_method === 'proof_upload' ? 'screenshot_proof' : task.verification_method);
}

function resultSession(data: unknown, fallback: TaskSession): TaskSession {
  if (data && typeof data === 'object') {
    const value = data as Record<string, unknown>;
    return (value.session ?? value) as TaskSession;
  }
  return fallback;
}

interface Props {
  tasks: SponsoredTask[];
  completed: Set<string>;
  sessions: Record<string, TaskSession>;
  onRefresh: () => Promise<void>;
  loading: boolean;
}

export function AvailableTasksTab({ tasks, completed, sessions: initialSessions, onRefresh, loading }: Props) {
  const { profile } = useAuth();
  const [selected, setSelected] = useState<SponsoredTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [secret, setSecret] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [proofFallback, setProofFallback] = useState(false);
  const [localSessions, setLocalSessions] = useState<Record<string, TaskSession>>({});
  const proofInput = useRef<HTMLInputElement>(null);

  // Merge initial and local sessions
  const sessions = { ...initialSessions, ...localSessions };

  const activeSession = selected ? sessions[selected.id] : undefined;
  const method = selected ? verification(selected) : '';
  const needsProof = method === 'screenshot_proof'
    || method === 'manual'
    || (method === 'automatic' && (selected?.category !== 'telegram_join' || proofFallback || Boolean(activeSession?.verification_data?.can_submit_proof)));

  async function start() {
    if (!selected) return;
    setBusy(true); haptic('medium');
    try {
      const { data, error } = await startTaskSession(selected.id, detectCountryCode(), detectDeviceType());
      if (error) throw error;
      const session = resultSession(data, { id: '', task_id: selected.id, user_id: profile?.id ?? '', status: 'in_progress', verification_data: null, proof_url: null, review_note: null, created_at: new Date().toISOString() } as TaskSession);
      if (!session.id) throw new Error('Task session was not returned.');
      setLocalSessions((prev) => ({ ...prev, [selected.id]: session }));
      showToast('success', 'Task started', 'Complete the instructions, then verify your task.');
      hapticNotify('success');
    } catch (error) { showToast('error', 'Unable to start task', error instanceof Error ? error.message : 'Please try again.'); hapticNotify('error'); }
    finally { setBusy(false); }
  }

  async function openTask() {
    if (!selected || !activeSession) return;
    setBusy(true);
    try {
      const { data, error } = await markTaskActionOpened(activeSession.id);
      if (error) throw error;
      setLocalSessions((prev) => ({ ...prev, [selected.id]: resultSession(data, { ...activeSession, status: 'in_progress' }) }));
      if (selected.url) openExternalLink(selected.url);
    } catch (error) { showToast('error', 'Unable to open task', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  async function uploadProof(session: TaskSession) {
    if (!proof || !profile) throw new Error('Please choose an image proof first.');
    if (!proof.type.startsWith('image/')) throw new Error('Proof must be an image.');
    const extension = proof.name.split('.').pop() || 'jpg';
    const path = `${profile.id}/${session.id}/${crypto.randomUUID()}.${extension}`;
    const { error } = await supabase.storage.from('task-proofs').upload(path, proof, { contentType: proof.type, upsert: false });
    if (error) throw error;
    return path;
  }

  async function verify() {
    if (!selected || !activeSession) return;
    setBusy(true); haptic('medium');
    try {
      let verificationData: Record<string, unknown> = {};
      if (method === 'secret_code') {
        if (!secret.trim()) throw new Error('Enter the secret code before verifying.');
        verificationData.secret_code = secret.trim();
      } else if (needsProof) verificationData.proof_url = await uploadProof(activeSession);
      
      let data: unknown;
      if (method === 'automatic' && selected.category === 'telegram_join' && !needsProof) {
        const response = await supabase.functions.invoke('verify-task', { body: { action: 'verify', session_id: activeSession.id } });
        if (response.error) throw response.error;
        data = response.data;
      } else {
        const response = await verifyTaskSession(activeSession.id, verificationData);
        if (response.error) throw response.error;
        data = response.data;
      }
      
      const session = resultSession(data, { ...activeSession, status: needsProof ? 'pending_review' : 'verified', verification_data: verificationData, proof_url: typeof verificationData.proof_url === 'string' ? verificationData.proof_url : null });
      const responseCanSubmitProof = Boolean((data as { can_submit_proof?: unknown } | null)?.can_submit_proof);
      if (responseCanSubmitProof) session.verification_data = { ...session.verification_data, can_submit_proof: true };
      
      setLocalSessions((prev) => ({ ...prev, [selected.id]: session }));
      
      if (session.status === 'verification_failed' && method === 'automatic' && selected.category === 'telegram_join' && (responseCanSubmitProof || Boolean(session.verification_data?.can_submit_proof))) setProofFallback(true);
      
      if (completeStatuses.has(session.status)) {
        await onRefresh();
        showToast('success', 'Task completed!', `+${formatFCX(session.reward_amount ?? selected.reward_amount)} FCX earned.`);
        hapticNotify('success');
      } else if (session.status === 'pending_review') showToast('info', 'Submitted for review', 'Your proof is pending an admin review.');
      else if (session.status === 'verification_failed' && method === 'automatic' && selected.category === 'telegram_join' && Boolean(session.verification_data?.can_submit_proof)) {
        showToast('warning', 'Automatic verification unavailable', 'Submit an image proof for manual review.');
      } else showToast('warning', 'Verification incomplete', session.last_error || 'Complete all task requirements and try again.');
    } catch (error) {
      showToast('error', 'Verification failed', error instanceof Error ? error.message : 'Missing requirements or task is unavailable.');
      hapticNotify('error');
    } finally { setBusy(false); }
  }

  const categories = useMemo(() => ['all', ...Array.from(new Set(tasks.map((task) => task.category)))] as Filter[], [tasks]);
  const shown = tasks.filter((task) => {
    const matchesFilter = filter === 'all' || task.category === filter;
    const needle = query.trim().toLowerCase();
    const matchesQuery = !needle || `${task.title} ${task.description ?? ''}`.toLowerCase().includes(needle);
    return matchesFilter && matchesQuery;
  });

  if (loading && tasks.length === 0) return <SkeletonList count={4} />;

  if (selected) {
    const selectedDone = completed.has(selected.id) || completeStatuses.has(activeSession?.status ?? '');
    return (
      <div className="space-y-5 animate-in slide-in-from-right-4 duration-300">
        <div className="flex items-center gap-3">
          <button
            data-testid="button-back-task-overview"
            onClick={() => { haptic('light'); setSelected(null); }}
            className="w-11 h-11 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-white active:scale-95 transition-transform"
            aria-label="Back to available tasks"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-[.2em] text-muted">Task overview</p>
            <h1 className="text-xl font-semibold text-white truncate">{selected.title}</h1>
          </div>
        </div>

        <GlassCard className="overflow-hidden p-0">
          {getTaskBanner(selected) ? (
            <img src={getTaskBanner(selected) ?? ''} alt="" className="w-full aspect-[2/1] object-cover" />
          ) : (
            <div className="flex aspect-[2/1] w-full items-center justify-center bg-cardRaised text-brand-violet">
              <ListChecks className="w-14 h-14" />
            </div>
          )}
          <div className="p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-[.18em] text-muted">{labels[selected.category]}</p>
                <h2 className="text-2xl font-semibold text-white mt-1">{selected.title}</h2>
              </div>
              {selectedDone ? <Badge color="success" size="sm">Completed</Badge> : activeSession && <Badge color="warning" size="sm">{activeSession.status.replace('_', ' ')}</Badge>}
            </div>

            <p className="text-sm leading-6 text-muted">{selected.description || 'Complete the activity below to earn your FCX reward.'}</p>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-cardLine bg-brand-violet/15 p-4">
                <p className="text-xs text-muted">Reward</p>
                <FCXAmount amount={selected.reward_amount} size={20} prefix="+" />
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <p className="text-xs text-muted">Estimated time</p>
                <p className="text-lg font-bold text-white mt-1">{duration(selected)}</p>
              </div>
            </div>
          </div>
        </GlassCard>

        <GlassCard className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ListChecks className="w-5 h-5 text-brand-cyan" />
            <h2 className="font-bold text-white">How to complete</h2>
          </div>
          <p className="text-sm leading-6 text-muted whitespace-pre-wrap">
            {selected.instructions || 'Open the task, complete the required action, then return here and verify your task.'}
          </p>
          <div className="flex items-center gap-2 text-xs text-muted pt-1">
            <Lock className="w-3.5 h-3.5" />
            Your reward is checked and credited securely after verification.
          </div>
        </GlassCard>

        {activeSession?.status === 'rejected' || activeSession?.status === 'expired' ? (
          <div className="rounded-2xl border border-violetLine/30 bg-brand-violet/10 p-4 text-sm text-brand-violet">
            {activeSession.status === 'expired' ? 'This task session has expired.' : activeSession.last_error || 'Your submission was rejected.'}
          </div>
        ) : selectedDone ? (
          <div className="rounded-2xl border border-brand-success/35 bg-brand-success/10 p-4 text-brand-success font-bold">
            Task completed and reward credited.
          </div>
        ) : activeSession?.status === 'pending_review' ? (
          <div className="rounded-2xl border border-violetLine/30 bg-brand-violet/10 p-4 text-brand-violet font-bold">
            Proof submitted. Your task is pending review.
          </div>
        ) : !activeSession ? (
          <button data-testid="button-start-task" disabled={busy} onClick={start} className="btn-primary w-full py-4 rounded-2xl text-base">
            {busy ? 'Starting…' : 'Start Task'}
          </button>
        ) : (
          <GlassCard className="p-5 space-y-3">
            <p className="text-xs uppercase tracking-[.18em] text-muted">Your task session</p>
            <button data-testid="button-open-task" disabled={busy || !selected.url} onClick={openTask} className="w-full py-3.5 rounded-xl bg-white/10 text-white font-bold flex items-center justify-center gap-2 active:scale-95 transition-transform">
              <ExternalLink className="w-4 h-4" /> Open Task
            </button>
            {method === 'secret_code' && (
              <input data-testid="input-task-secret-code" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Enter secret code" className="input-field" />
            )}
            {needsProof && (
              <>
                <input ref={proofInput} data-testid="input-task-proof" type="file" accept="image/*" onChange={(e) => setProof(e.target.files?.[0] ?? null)} className="hidden" />
                <button data-testid="button-select-task-proof" onClick={() => proofInput.current?.click()} className="w-full py-3.5 rounded-xl border border-white/10 text-white active:scale-95 transition-transform">
                  {proof ? proof.name : 'Submit image proof'}
                </button>
              </>
            )}
            <button data-testid="button-verify-task" disabled={busy} onClick={verify} className="btn-primary w-full py-3.5 rounded-xl flex items-center justify-center gap-2">
              {busy ? 'Verifying…' : <><FileUp className="w-4 h-4" />{needsProof ? 'Submit Proof' : 'Verify Task'}</>}
            </button>
          </GlassCard>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="grid sm:grid-cols-3 gap-3">
        <StatCard icon={<Star className="w-5 h-5"/>} label="Total Earnings" value={<FCXAmount amount={profile?.total_earned ?? 0} size={18} prefix="+" />} color="fcx" />
        <StatCard icon={<CheckCircle2 className="w-5 h-5"/>} label="Tasks Completed" value={`${profile?.total_tasks_done ?? 0}`} color="success" />
        <StatCard icon={<Flame className="w-5 h-5"/>} label="Available Tasks" value={`${tasks.length}`} color="accent" />
      </div>

      <label className="relative block">
        <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          data-testid="input-task-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search tasks"
          className="input-field w-full pl-11"
        />
      </label>
      
      <div className="flex gap-2 overflow-x-auto pb-2 hide-scrollbar">
        {categories.map((item) => (
          <button 
            data-testid={`button-task-filter-${item}`} 
            key={item} 
            onClick={() => setFilter(item)} 
            className={`px-4 py-2 rounded-full border text-xs font-bold whitespace-nowrap transition-colors ${filter === item ? 'bg-btn border-cardLine text-white  ' : 'bg-white/5 border-white/10 text-muted hover:bg-white/10'}`}
          >
            {labels[item]}
          </button>
        ))}
      </div>
      
      <SectionHeader title="Available tasks" />
      
      {shown.length === 0 ? (
        <EmptyState
          icon={<Star className="w-8 h-8"/>}
          title={query.trim() ? 'No matching tasks' : 'No Tasks Available'}
          message={query.trim() ? 'Try another search or category.' : undefined}
        />
      ) : (
        <div className="space-y-3">
          {shown.map((task) => {
            const session = sessions[task.id];
            const done = completed.has(task.id);
            const unavailable = task.budget > 0 && task.spent + task.reward_amount > task.budget;
            return (
              <GlassCard key={task.id} className="p-4 cursor-pointer hover:bg-white/5 transition-colors" onClick={() => { setSelected(task); setSecret(''); setProof(null); setProofFallback(Boolean(sessions[task.id]?.verification_data?.can_submit_proof)); }}>
                <div className="flex gap-4">
                  {getTaskBanner(task) ? (
                    <img src={getTaskBanner(task) ?? ''} alt="" className="w-20 h-16 rounded-xl object-cover shrink-0"/>
                  ) : (
                    <div className="w-14 h-14 rounded-2xl bg-cardRaised text-brand-cyan flex items-center justify-center shrink-0"><ListChecks/></div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-white truncate">{task.title}</p>
                    <p className="text-sm text-muted line-clamp-1 mt-0.5">{task.description}</p>
                    <p className="mt-2 text-xs text-muted font-medium">{duration(task)}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <FCXAmount amount={task.reward_amount} size={14} prefix="+" />
                    {done ? <Badge color="success" size="sm">Completed</Badge> : session && <Badge color="warning" size="sm">{session.status.replace('_', ' ')}</Badge>}
                  </div>
                </div>
                {unavailable && <p className="mt-2 text-xs text-brand-violet font-medium">Budget exhausted</p>}
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
}
