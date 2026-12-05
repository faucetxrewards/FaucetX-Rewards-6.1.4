import { useState } from 'react';
import { TaskDispute } from '../../lib/types';
import { ArrowLeft, AlertCircle, ChevronRight, MessageSquare, Scale } from 'lucide-react';
import { Badge, GlassCard, EmptyState } from '../ui';
import { FCXAmount } from '../FCXAmount';
import { getDisputeTimeline, TaskTimeline } from './TaskTimeline';

export function DisputesTab({ disputes }: { disputes: TaskDispute[] }) {
  const [selected, setSelected] = useState<TaskDispute | null>(null);

  if (selected) {
    return <DisputeDetail dispute={selected} onBack={() => setSelected(null)} />;
  }

  if (disputes.length === 0) {
    return <EmptyState icon={<Scale className="w-8 h-8"/>} title="No Disputes" message="You have no active or past disputes." />;
  }

  return (
    <div className="space-y-3 animate-in fade-in duration-300">
      {disputes.map(dispute => {
        const task = dispute.sponsored_tasks;
        
        return (
          <GlassCard key={dispute.id} className="p-4 cursor-pointer hover:bg-white/5 transition-colors" onClick={() => setSelected(dispute)}>
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-brand-violet/10 text-brand-violet flex items-center justify-center shrink-0">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-white truncate">{task?.title || 'Dispute'}</h3>
                <p className="text-xs text-muted mt-1 font-medium">
                  {new Date(dispute.created_at).toLocaleDateString()} · ID {dispute.id.slice(0, 8).toUpperCase()}
                </p>
                <p className="text-[11px] text-brand-violet mt-1 truncate">{dispute.reason}</p>
                <p className="text-[10px] text-brand-violet mt-1">Updated {new Date(dispute.updated_at).toLocaleDateString()}</p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <FCXAmount amount={dispute.reward_amount} size={14} prefix="+" />
                <DisputeBadge status={dispute.status} />
              </div>
              <ChevronRight className="w-5 h-5 text-muted ml-1 shrink-0" />
            </div>
          </GlassCard>
        );
      })}
    </div>
  );
}

export function DisputeBadge({ status }: { status: string }) {
  switch (status) {
    case 'resolved_approved':
      return <Badge color="success" size="sm">Resolved—Approved</Badge>;
    case 'resolved_rejected':
      return <Badge color="error" size="sm">Resolved—Rejected</Badge>;
    case 'closed':
      return <Badge color="neutral" size="sm">Closed</Badge>;
    case 'escalated':
      return <Badge color="error" size="sm">Escalated</Badge>;
    case 'waiting_for_advertiser':
      return <Badge color="warning" size="sm">Waiting for Advertiser</Badge>;
    case 'under_investigation':
    default:
      return <Badge color="accent" size="sm">Under Investigation</Badge>;
  }
}

function DisputeDetail({ dispute, onBack }: { dispute: TaskDispute, onBack: () => void }) {
  const task = dispute.sponsored_tasks;
  const steps = getDisputeTimeline(dispute);

  return (
    <div className="space-y-5 animate-in slide-in-from-right-4 duration-300">
      <div className="flex items-center gap-3">
        <button onClick={onBack} className="w-11 h-11 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-white active:scale-95 transition-transform">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-white truncate">Dispute Details</h2>
        </div>
      </div>

      <GlassCard className="p-5">
        <div className="flex justify-between items-start mb-6">
          <div>
            <h3 className="font-bold text-white text-lg">{task?.title || 'Unknown Task'}</h3>
            <p className="text-sm text-muted mt-1 font-medium">Disputed Reward: <span className="text-brand-cyan font-bold ml-1">+{dispute.reward_amount} FCX</span></p>
          </div>
          <DisputeBadge status={dispute.status} />
        </div>

        <div className="grid grid-cols-2 gap-3 mb-6">
          <div className="rounded-xl border border-white/10 bg-white/5 p-3">
            <p className="text-[10px] uppercase tracking-wider text-brand-violet">Dispute ID</p>
            <p className="mt-1 text-xs font-bold text-white">{dispute.id.slice(0, 12).toUpperCase()}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/5 p-3">
            <p className="text-[10px] uppercase tracking-wider text-brand-violet">Last update</p>
            <p className="mt-1 text-xs font-bold text-white">{new Date(dispute.updated_at).toLocaleDateString()}</p>
          </div>
        </div>

        <div className="bg-white/5 rounded-xl p-5 mb-6 border border-white/5">
          <div className="flex items-center gap-2 mb-3 text-muted">
            <MessageSquare className="w-4 h-4" />
            <span className="text-xs font-bold uppercase tracking-wider">Your Complaint</span>
          </div>
          <p className="text-sm text-white whitespace-pre-wrap leading-relaxed">{dispute.reason}</p>
          {dispute.evidence && (
            <div className="text-muted text-sm mt-3 whitespace-pre-wrap bg-brand-violet/15 px-3 py-2 rounded-lg">
              {dispute.evidence}
            </div>
          )}
        </div>

        {(dispute.advertiser_response || dispute.admin_response) && (
          <div className="space-y-3 mb-6">
            {dispute.advertiser_response && (
              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-muted">Advertiser response</p>
                <p className="mt-2 text-sm leading-relaxed text-white whitespace-pre-wrap">{dispute.advertiser_response}</p>
              </div>
            )}
            {dispute.admin_response && (
              <div className="rounded-xl border border-cardLine bg-brand-violet/15 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-brand-violet">FaucetX review</p>
                <p className="mt-2 text-sm leading-relaxed text-white whitespace-pre-wrap">{dispute.admin_response}</p>
              </div>
            )}
          </div>
        )}

        <div className="pt-2">
          <h4 className="text-sm font-bold text-white mb-5 uppercase tracking-wider">Investigation Progress</h4>
          <TaskTimeline steps={steps} />
        </div>
      </GlassCard>

      {['resolved_approved', 'resolved_rejected', 'closed'].includes(dispute.status) && (
        <GlassCard className={`p-5 ${dispute.status === 'resolved_approved' ? 'border-brand-success/35 bg-brand-success/5' : 'border-white/10'}`}>
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Final resolution</p>
          <p className="mt-2 text-sm font-semibold leading-relaxed text-white">
            {dispute.resolution || dispute.admin_response || (dispute.status === 'resolved_approved'
              ? 'The dispute was approved.'
              : dispute.status === 'resolved_rejected'
                ? 'The original rejection was upheld.'
                : 'This dispute has been closed.')}
          </p>
        </GlassCard>
      )}
    </div>
  );
}
