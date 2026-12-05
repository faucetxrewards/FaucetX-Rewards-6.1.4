import { useState } from 'react';
import { TaskDispute, TaskSession } from '../../lib/types';
import { ArrowLeft, FileWarning, AlertTriangle, FileText, ChevronRight, Image as ImageIcon } from 'lucide-react';
import { Badge, GlassCard, EmptyState } from '../ui';
import { FCXAmount } from '../FCXAmount';
import { getSubmissionTimeline, TaskTimeline } from './TaskTimeline';
import { fileTaskDispute } from '../../lib/tasks';
import { showToast } from '../ui/Toast';

export function SubmissionsTab({ submissions, disputes, onRefresh }: { submissions: TaskSession[], disputes: TaskDispute[], onRefresh: () => Promise<void> }) {
  const [selected, setSelected] = useState<TaskSession | null>(null);

  if (selected) {
    return <SubmissionDetail session={selected} disputes={disputes} onBack={() => setSelected(null)} onRefresh={onRefresh} />;
  }

  if (submissions.length === 0) {
    return <EmptyState icon={<FileText className="w-8 h-8"/>} title="No Submissions Yet" message="When you complete tasks, your submissions will appear here for tracking." />;
  }

  return (
    <div className="space-y-3 animate-in fade-in duration-300">
      {submissions.map(session => {
        const task = session.sponsored_tasks;
        if (!task) return null;
        
        return (
          <GlassCard key={session.id} className="p-4 cursor-pointer hover:bg-white/5 transition-colors" onClick={() => setSelected(session)}>
            <div className="flex items-center gap-4">
              {task.banner_image ? (
                <img src={task.banner_image} alt="" className="w-12 h-12 rounded-xl object-cover shrink-0" />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-cardRaised text-brand-cyan flex items-center justify-center shrink-0">
                  <FileText className="w-6 h-6" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-white truncate">{task.title}</h3>
                <p className="text-xs text-muted mt-1 font-medium">
                  {new Date(session.created_at).toLocaleDateString()} · ID {session.id.slice(0, 8).toUpperCase()}
                </p>
                <p className="text-[11px] text-brand-violet mt-1">
                  {session.proof_url ? 'Proof attached' : session.verification_started_at ? 'Verification submitted' : 'Task started'}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <FCXAmount amount={session.reward_amount ?? task.reward_amount} size={14} prefix="+" />
                <SubmissionBadge status={session.status} />
              </div>
              <ChevronRight className="w-5 h-5 text-muted ml-1 shrink-0" />
            </div>
          </GlassCard>
        );
      })}
    </div>
  );
}

export function SubmissionBadge({ status }: { status: string }) {
  switch (status) {
    case 'verified':
    case 'rewarded':
      return <Badge color="success" size="sm">Approved</Badge>;
    case 'rejected':
    case 'verification_failed':
      return <Badge color="error" size="sm">Rejected</Badge>;
    case 'expired':
      return <Badge color="neutral" size="sm">Expired</Badge>;
    case 'pending_review':
      return <Badge color="warning" size="sm">Pending Review</Badge>;
    case 'verification':
      return <Badge color="warning" size="sm">Verifying</Badge>;
    case 'in_progress':
      return <Badge color="accent" size="sm">In Progress</Badge>;
    default:
      return <Badge color="neutral" size="sm">{status.replace('_', ' ')}</Badge>;
  }
}

function SubmissionDetail({ session, disputes, onBack, onRefresh }: { session: TaskSession, disputes: TaskDispute[], onBack: () => void, onRefresh: () => Promise<void> }) {
  const task = session.sponsored_tasks;
  const existingDispute = disputes.find(d => d.session_id === session.id);
  const isRejected = session.status === 'rejected';
  const disputeDeadline = new Date(session.updated_at ?? session.created_at).getTime() + 7 * 24 * 60 * 60 * 1000;
  const canDispute = isRejected && !existingDispute && Date.now() <= disputeDeadline;
  const [showDisputeForm, setShowDisputeForm] = useState(false);

  const steps = getSubmissionTimeline(session);

  return (
    <div className="space-y-5 animate-in slide-in-from-right-4 duration-300">
      <div className="flex items-center gap-3">
        <button onClick={onBack} className="w-11 h-11 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-white active:scale-95 transition-transform">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-white truncate">Submission Details</h2>
        </div>
      </div>

      <GlassCard className="p-5">
        <div className="flex justify-between items-start mb-6">
          <div>
            <h3 className="font-bold text-white text-lg">{task?.title || 'Unknown Task'}</h3>
            <p className="text-sm text-muted mt-1 font-medium">Reward: <span className="text-brand-cyan font-bold ml-1">+{session.reward_amount ?? task?.reward_amount} FCX</span></p>
          </div>
          <SubmissionBadge status={session.status} />
        </div>

        <div className="grid grid-cols-2 gap-3 mb-6">
          <div className="rounded-xl border border-white/10 bg-white/5 p-3">
            <p className="text-[10px] uppercase tracking-wider text-brand-violet">Submission ID</p>
            <p className="mt-1 text-xs font-bold text-white">{session.id.slice(0, 12).toUpperCase()}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/5 p-3">
            <p className="text-[10px] uppercase tracking-wider text-brand-violet">Submitted</p>
            <p className="mt-1 text-xs font-bold text-white">{new Date(session.verification_started_at ?? session.created_at).toLocaleDateString()}</p>
          </div>
        </div>

        <div className="mb-6 flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
          <ImageIcon className="h-4 w-4 text-brand-violet" />
          <div>
            <p className="text-xs font-bold text-white">{session.proof_url ? 'Proof attached' : 'No image proof required'}</p>
            <p className="text-[11px] text-muted">Submission evidence is stored privately.</p>
          </div>
        </div>

        <div className="border-t border-cardLine pt-6">
          <TaskTimeline steps={steps} />
        </div>
      </GlassCard>

      {existingDispute && (
        <GlassCard className="p-5 border-violetLine/30 bg-brand-violet/5">
          <div className="flex items-center gap-3 mb-2">
            <AlertTriangle className="w-5 h-5 text-brand-violet shrink-0" />
            <h4 className="font-bold text-brand-violet">Dispute Active</h4>
          </div>
          <p className="text-sm text-brand-violet/90 leading-relaxed">You have filed a dispute for this submission. Check the Disputes tab for updates.</p>
        </GlassCard>
      )}

      {canDispute && !showDisputeForm && (
        <GlassCard className="p-5 border-violetLine/30 bg-brand-violet/5">
          <div className="flex items-start gap-3 mb-4">
            <FileWarning className="w-6 h-6 text-brand-violet shrink-0" />
            <div>
              <h4 className="font-bold text-brand-violet">Submission Rejected</h4>
              <p className="text-sm text-brand-violet/80 mt-1 leading-relaxed">{session.last_error || session.review_note || 'Your submission did not meet the task requirements.'}</p>
            </div>
          </div>
          <button onClick={() => setShowDisputeForm(true)} className="w-full py-3.5 rounded-xl border border-violetLine/50 text-brand-violet font-bold hover:bg-brand-violet/10 active:scale-95 transition-all">
            File a Dispute
          </button>
        </GlassCard>
      )}

      {isRejected && !existingDispute && !canDispute && (
        <GlassCard className="p-5 border-white/10">
          <p className="text-sm font-bold text-white">Dispute window closed</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">Rejected submissions can be disputed within seven days of the decision.</p>
        </GlassCard>
      )}

      {showDisputeForm && (
        <DisputeForm sessionId={session.id} onSubmit={() => { setShowDisputeForm(false); onRefresh(); }} onCancel={() => setShowDisputeForm(false)} />
      )}
    </div>
  );
}

function DisputeForm({ sessionId, onSubmit, onCancel }: { sessionId: string, onSubmit: () => void, onCancel: () => void }) {
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  
  const handleSubmit = async () => {
    if (!reason.trim()) return;
    setBusy(true);
    try {
      const { data, error } = await fileTaskDispute(sessionId, reason, evidence);
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'The dispute could not be filed.');
      showToast('success', 'Dispute Filed', 'Your dispute has been submitted for review.');
      onSubmit();
    } catch (err) {
      showToast('error', 'Failed to file dispute', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };
  
  return (
    <GlassCard className="p-5 border-cardLine bg-brand-violet/15 animate-in slide-in-from-bottom-2 duration-300">
      <h4 className="font-bold text-brand-violet mb-2 text-lg">File a Dispute</h4>
      <p className="text-sm text-muted mb-5 leading-relaxed">Explain why your submission should be approved. Be specific about what you completed.</p>
      
      <div className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2">Reason (Required)</label>
          <textarea value={reason} onChange={e => setReason(e.target.value)} className="input-field min-h-[120px] text-sm resize-none" placeholder="I completed all steps and uploaded the correct proof..." />
        </div>
        
        <div>
          <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2">Additional Evidence (Optional)</label>
          <textarea value={evidence} onChange={e => setEvidence(e.target.value)} maxLength={2000} className="input-field min-h-[88px] text-sm resize-none" placeholder="Add any details that help reviewers evaluate your submission." />
        </div>
        
        <div className="flex gap-3 pt-2">
           <button onClick={onCancel} disabled={busy} className="btn-secondary flex-1 py-3.5">Cancel</button>
           <button data-testid="button-submit-task-dispute" onClick={handleSubmit} disabled={busy || reason.trim().length < 10} className="btn-primary flex-1 py-3.5">{busy ? 'Submitting...' : 'Submit Dispute'}</button>
        </div>
      </div>
    </GlassCard>
  );
}
