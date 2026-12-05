import { CheckCircle2, Circle, XCircle } from 'lucide-react';
import { TaskDispute, TaskSession } from '../../lib/types';

export interface TimelineStep {
  title: string;
  status: 'pending' | 'current' | 'completed' | 'error';
  date?: string | null;
  description?: string;
}

export function TaskTimeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <div className="space-y-4">
      {steps.map((step, i) => (
        <div key={i} className="flex gap-4">
          <div className="flex flex-col items-center">
            {step.status === 'completed' ? (
              <CheckCircle2 className="w-5 h-5 text-brand-success" />
            ) : step.status === 'error' ? (
              <XCircle className="w-5 h-5 text-brand-violet" />
            ) : step.status === 'current' ? (
              <div className="w-5 h-5 rounded-full bg-brand-violet/15 border-2 border-cardLine flex items-center justify-center">
                <div className="w-2 h-2 rounded-full bg-btn" />
              </div>
            ) : (
              <Circle className="w-5 h-5 text-brand-cyan" />
            )}
            {i !== steps.length - 1 && (
              <div className={`w-0.5 h-full my-1 min-h-[20px] ${step.status === 'completed' ? 'bg-brand-success/30' : 'bg-brand-cyan'}`} />
            )}
          </div>
          <div className={`pb-4 flex-1 ${step.status === 'pending' ? 'opacity-50' : ''}`}>
            <p className={`text-sm font-bold ${step.status === 'error' ? 'text-brand-violet' : 'text-white'}`}>{step.title}</p>
            {step.date && <p className="text-xs text-muted mt-0.5">{new Date(step.date).toLocaleString()}</p>}
            {step.description && <p className="text-xs text-muted mt-1 leading-relaxed">{step.description}</p>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function getSubmissionTimeline(session: TaskSession): TimelineStep[] {
  const steps: TimelineStep[] = [];
  
  // Started
  steps.push({
    title: 'Started',
    status: 'completed',
    date: session.started_at,
  });

  // Submitted
  const hasSubmitted = !!session.action_opened_at || !!session.verification_started_at || session.status !== 'in_progress';
  steps.push({
    title: 'Submitted',
    status: hasSubmitted ? 'completed' : 'pending',
    date: session.verification_started_at || session.action_opened_at || undefined,
  });

  // Under Review / Verifying
  const isReviewed = ['verified', 'rewarded', 'rejected', 'expired'].includes(session.status);
  const isUnderReview = ['pending_review', 'verification'].includes(session.status);
  
  steps.push({
    title: 'Under Review',
    status: isReviewed ? 'completed' : isUnderReview ? 'current' : 'pending',
    description: session.status === 'verification' ? 'Checking Telegram membership...' : undefined,
  });

  // Telegram Membership Status (if applicable)
  const verificationData = session.verification_data as Record<string, unknown> | null | undefined;
  if (verificationData?.provider === 'telegram' && verificationData?.membership_status) {
    const membershipStatus = verificationData.membership_status as string;
    const isMember = ['member', 'administrator', 'creator'].includes(membershipStatus);
    
    steps.push({
      title: 'Telegram Membership',
      status: isMember ? 'completed' : 'error',
      description: isMember 
        ? `Verified as ${membershipStatus}`
        : `Could not verify membership (status: ${membershipStatus})`,
    });
  }

  // Verified / Rejected
  if (session.status === 'rejected' || session.status === 'verification_failed') {
    steps.push({
      title: 'Rejected',
      status: 'error',
      description: session.last_error || session.review_note || 'Submission did not meet requirements.',
    });
  } else if (session.status === 'expired') {
    steps.push({
      title: 'Expired',
      status: 'error',
      description: 'Session timed out before completion.',
    });
  } else {
    steps.push({
      title: 'Verified',
      status: ['verified', 'rewarded'].includes(session.status) ? 'completed' : 'pending',
      date: session.verified_at || undefined,
    });
    steps.push({
      title: 'Rewarded',
      status: session.status === 'rewarded' ? 'completed' : session.status === 'verified' ? 'current' : 'pending',
      date: session.rewarded_at || undefined,
    });
  }

  return steps;
}

export function getDisputeTimeline(dispute: TaskDispute): TimelineStep[] {
  const steps: TimelineStep[] = [];
  
  steps.push({
    title: 'Dispute Filed',
    status: 'completed',
    date: dispute.created_at,
  });

  const hasReviewed = !!dispute.evidence_reviewed_at || ['waiting_for_advertiser', 'escalated', 'resolved_approved', 'resolved_rejected', 'closed'].includes(dispute.status);
  steps.push({
    title: 'Evidence Reviewed',
    status: hasReviewed ? 'completed' : dispute.status === 'under_investigation' ? 'current' : 'pending',
    date: dispute.evidence_reviewed_at || undefined
  });

  const hasAdvertiserResponse = !!dispute.advertiser_responded_at || !!dispute.advertiser_response;
  const isWaitingAdvertiser = dispute.status === 'waiting_for_advertiser';
  steps.push({
    title: 'Advertiser Response',
    status: hasAdvertiserResponse ? 'completed' : isWaitingAdvertiser ? 'current' : 'pending',
    date: dispute.advertiser_responded_at || undefined,
    description: dispute.advertiser_response || undefined
  });

  const isResolved = ['resolved_approved', 'resolved_rejected', 'closed'].includes(dispute.status);
  if (dispute.status === 'resolved_rejected') {
    steps.push({
      title: 'Decision: Rejected',
      status: 'error',
      date: dispute.resolved_at || undefined,
      description: dispute.admin_response || dispute.resolution || 'Dispute was rejected after review.'
    });
  } else if (dispute.status === 'resolved_approved') {
    steps.push({
      title: 'Decision: Approved',
      status: 'completed',
      date: dispute.resolved_at || undefined,
      description: dispute.admin_response || dispute.resolution || 'Dispute was approved and reward credited.'
    });
  } else {
    steps.push({
      title: 'Decision',
      status: isResolved ? 'completed' : 'pending',
      date: dispute.resolved_at || undefined,
      description: dispute.admin_response || dispute.resolution || undefined
    });
  }

  return steps;
}
