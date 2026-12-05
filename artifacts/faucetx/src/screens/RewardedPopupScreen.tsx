import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock3, PlayCircle, ShieldAlert } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { createAdEventId, showMonetagAd } from '../lib/ads';
import { formatFCX } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { showToast } from '../components/ui/Toast';
import type { AppView, RewardedPopupAd, RewardedPopupSession } from '../lib/types';
import { OfferwallMeApiFeed } from './OfferwallMeApiFeed';

function remainingLabel(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `00:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

export function RewardedPopupScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings, refreshProfile } = useAuth();
  const [ads, setAds] = useState<RewardedPopupAd[]>([]);
  const [sessions, setSessions] = useState<RewardedPopupSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSession, setActiveSession] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    if (!profile) return;
    const [{ data: adData }, { data: sessionData }] = await Promise.all([
      supabase.from('rewarded_popup_ads').select('*').eq('active', true).order('sort_order'),
      supabase.from('rewarded_popup_sessions').select('*').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(50),
    ]);
    setAds((adData as RewardedPopupAd[]) ?? []);
    setSessions((sessionData as RewardedPopupSession[]) ?? []);
    setLoading(false);
  }, [profile]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function start(ad: RewardedPopupAd) {
    if (activeSession || !settings?.rewarded_popup_enabled) return;
    setActiveSession(ad.id);
    haptic('medium');
    try {
      const { data, error } = await supabase.rpc('start_rewarded_popup_session', { p_ad_id: ad.id });
      if (error) throw error;
      if (!data?.success) { showToast('info', 'Ad unavailable', data?.error || 'Please try again later.'); return; }
      const sessionId = String(data.session_id);
      const eventId = createAdEventId();
      const shown = await showMonetagAd(eventId);
      if (!shown) {
        await supabase.rpc('reject_rewarded_popup_session', { p_session_id: sessionId });
        showToast('info', 'Ad unavailable', 'Please try again later.');
        await load();
        return;
      }
      const { data: result, error: submitError } = await supabase.rpc('submit_rewarded_popup_event', {
        p_session_id: sessionId,
        p_event_id: eventId,
      });
      if (submitError) throw submitError;
      if (result?.status === 'PENDING') {
        showToast('info', 'Completion pending', 'Your ad completion is awaiting server verification. FCX is not credited yet.');
      }
      hapticNotify('success');
      await load();
      await refreshProfile();
    } catch (error) {
      showToast('error', 'Ad unavailable', error instanceof Error ? error.message : 'Please try again later.');
    } finally {
      setActiveSession(null);
    }
  }

  const lastAttempt = sessions[0]?.started_at ? new Date(sessions[0].started_at).getTime() : 0;
  const globalUntil = lastAttempt + (settings?.rewarded_popup_global_cooldown_seconds ?? 30) * 1000;
  const globalRemaining = Math.max(0, globalUntil - now);
  const completedByAd = new Map(sessions.filter((s) => s.status === 'COMPLETED').map((s) => [s.ad_id, s]));
  const anyActive = sessions.some((s) => (s.status === 'STARTED' || s.status === 'PENDING') && new Date(s.expires_at).getTime() > now);

  return (
    <div className="space-y-5 pb-4">
      <div className="flex items-center gap-4">
        <button onClick={() => { haptic('light'); onNavigate('tasks'); }} className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-white"><ArrowLeft className="w-5 h-5" /></button>
        <div><h1 className="text-xl font-bold text-white">Visit &amp; Earn</h1><p className="text-sm text-muted">Rewarded ads, credited only after verification</p></div>
      </div>
      {!settings?.rewarded_popup_enabled && <div className="rounded-2xl border border-violetLine/30 bg-brand-violet/10 p-4 text-sm text-brand-violet">Rewarded Popup ads are currently unavailable.</div>}
      <OfferwallMeApiFeed category="ptc" embedded />
      {globalRemaining > 0 && <div className="rounded-2xl border border-white/10 bg-white/5 p-4 flex items-center gap-3"><Clock3 className="w-5 h-5 text-brand-violet" /><div><p className="font-bold text-white">Next ad available in {remainingLabel(globalRemaining)}</p><p className="text-xs text-muted">This is a FaucetX rate limit, not proof of advertiser interaction.</p></div></div>}
      {loading ? <div className="skeleton h-40 rounded-2xl" /> : <div className="space-y-3">{ads.slice(0, 5).map((ad) => {
        const completed = completedByAd.get(ad.id);
        const completedUntil = completed?.completed_at ? new Date(completed.completed_at).getTime() + (settings?.rewarded_popup_individual_cooldown_seconds ?? 86400) * 1000 : 0;
        const individualRemaining = Math.max(0, completedUntil - now);
        const unavailable = Boolean(activeSession || anyActive || globalRemaining > 0 || individualRemaining > 0 || !settings?.rewarded_popup_enabled);
        return <div key={ad.id} className="rounded-2xl border border-white/10 bg-cardRaised p-4 flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-brand-violet/15 border border-cardLine flex items-center justify-center"><PlayCircle className="w-6 h-6 text-brand-violet" /></div>
          <div className="min-w-0 flex-1"><p className="font-bold text-white">{ad.name}</p><p className="text-sm text-brand-violet">Earn {formatFCX(ad.reward_amount)} FCX</p>
            {completed && individualRemaining > 0 && <p className="text-xs text-muted mt-1 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-brand-success" /> Completed · available in {remainingLabel(individualRemaining)}</p>}
            {!completed && globalRemaining > 0 && <p className="text-xs text-muted mt-1">Next ad available in {remainingLabel(globalRemaining)}</p>}
          </div>
          <button disabled={unavailable} onClick={() => start(ad)} className="shrink-0 rounded-xl bg-btn px-3 py-2 text-xs font-extrabold text-black disabled:opacity-40 disabled:cursor-not-allowed">{completed && individualRemaining > 0 ? 'Completed' : activeSession === ad.id ? 'Opening...' : 'Visit & Earn'}</button>
        </div>;
      })}</div>}
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-xs text-muted flex gap-2"><ShieldAlert className="w-4 h-4 shrink-0" />A popup attempt starts the global cooldown. FCX is never awarded from a click, timer, return to the app, or frontend callback alone.</div>
    </div>
  );
}