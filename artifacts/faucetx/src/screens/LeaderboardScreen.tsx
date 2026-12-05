import { useEffect, useState } from 'react';
import { Bell, ChevronDown, ChevronRight, CircleHelp, Crown, Gift, Menu, Medal, RefreshCw, Rocket, Trophy, UserRound, X } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatDate } from '../lib/format';
import { haptic } from '../lib/telegram';
import type { AppView, WeeklyLeaderboardData, WeeklyLeaderboardEntry } from '../lib/types';

export function LeaderboardScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings } = useAuth();
  const [data, setData] = useState<WeeklyLeaderboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [now, setNow] = useState(Date.now());

  async function loadLeaderboard() {
    setLoading(true);
    setError(null);
    try {
      const { data: result, error: requestError } = await supabase.rpc('get_weekly_leaderboard');
      if (requestError) throw requestError;
      if (!result || !Array.isArray(result.top_users) || !result.week_start || !result.week_end) {
        throw new Error('Invalid weekly leaderboard response');
      }
      setData(result as WeeklyLeaderboardData);
    } catch (requestError) {
      console.error('Weekly leaderboard query failed', requestError);
      setError(requestError instanceof Error ? requestError.message : 'Unknown leaderboard request error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadLeaderboard(); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const navigate = (view: AppView) => {
    haptic('light');
    setMenuOpen(false);
    onNavigate(view);
  };

  if (loading) return <LeaderboardSkeleton />;

  if (error) return <div className="space-y-5 pb-6">
    <Header profile={profile} onNavigate={navigate} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
    <main className="rounded-card border border-cardLine bg-card px-5 py-10 text-center">
      <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-violetLine/15 bg-brand-violet/10 text-brand-violet"><CircleHelp className="h-7 w-7" /></div>
      <h1 className="text-lg font-semibold text-white">Unable to load the leaderboard right now.</h1>
      <p role="alert" className="mx-auto mt-3 max-w-sm break-words rounded-lg border border-cardLine bg-ink p-3 text-left text-xs text-muted">{error}</p>
      <button onClick={() => void loadLeaderboard()} className="mt-6 inline-flex min-h-12 items-center gap-2 rounded-xl bg-btn px-5 text-sm font-semibold text-white hover:bg-btn" aria-label="Try again"><RefreshCw className="h-4 w-4" />Try Again</button>
    </main>
  </div>;

  if (!data) return null;

  if (settings?.weekly_leaderboard_enabled === false) return <div className="space-y-5 pb-6">
    <Header profile={profile} onNavigate={navigate} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
    <main className="rounded-card border border-cardLine bg-card px-5 py-10 text-center"><Trophy className="mx-auto mb-4 h-9 w-9 text-brand-violet" /><h1 className="text-lg font-semibold text-white">League paused</h1><p className="mt-2 text-sm text-muted">The weekly leaderboard is currently unavailable.</p></main>
  </div>;

  const hasResults = data.top_users.length > 0;
  const topThree = data.top_users.filter((entry) => entry.rank <= 3).sort((a, b) => a.rank - b.rank);
  const rankedRows = data.top_users.filter((entry) => entry.rank > 3);
  const currentUserInTopTen = data.current_user_rank !== null && data.current_user_rank <= 10;
  const displayName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || profile?.username || 'You';
  const endAt = Date.parse(`${data.week_end}T00:00:00Z`) + 86400000;
  const countdown = formatCountdown(endAt - now);

  if (!hasResults) return <div className="space-y-5 pb-6">
    <Header profile={profile} onNavigate={navigate} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
    <LeagueHeading data={data} countdown={countdown} />
    <main className="rounded-card border border-cardLine bg-card px-5 py-10 text-center">
      <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-brand-violet/15 text-brand-violet"><Trophy className="h-7 w-7" /></div>
      <h2 className="text-lg font-semibold text-white">No results yet</h2>
      <p className="mx-auto mt-2 max-w-xs text-sm leading-6 text-muted">Earn FCX from confirmed earning activities to enter this week's league.</p>
      <button onClick={() => navigate('tasks')} className="mt-6 min-h-12 rounded-xl bg-btn px-5 text-sm font-semibold text-white" aria-label="Start Earning">Start Earning <span aria-hidden="true">→</span></button>
    </main>
  </div>;

  return <div className="space-y-5 pb-6">
    <Header profile={profile} onNavigate={navigate} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
    <LeagueHeading data={data} countdown={countdown} />
    <section aria-label="Top three weekly leaderboard users" className="grid grid-cols-3 items-end gap-2 sm:gap-3">
      {[2, 1, 3].map((place) => {
        const entry = topThree.find((user) => user.rank === place);
        return entry ? <PodiumCard key={entry.user_id} entry={entry} place={place} reward={rewardForRank(settings, place)} /> : <PodiumPlaceholder key={place} place={place} />;
      })}
    </section>
    <YourPositionCard rank={data.current_user_rank} earned={data.current_user_weekly_earned} distance={data.distance_to_next_rank} />
    <RankingsCard rows={rankedRows} currentUserId={profile?.id ?? null} currentUserRank={data.current_user_rank} selfRow={!currentUserInTopTen && data.current_user_rank !== null ? {
      rank: data.current_user_rank,
      user_id: profile?.id ?? '',
      username: profile?.username ?? null,
      display_name: displayName,
      photo_url: profile?.photo_url ?? null,
      weekly_earned: data.current_user_weekly_earned,
    } : null} />
    <RewardsCard settings={settings} />
    <ClimbCard onStart={() => navigate('tasks')} />
  </div>;
}

function Header({ profile, onNavigate, menuOpen, setMenuOpen }: {
  profile: ReturnType<typeof useAuth>['profile'];
  onNavigate: (view: AppView) => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
}) {
  return <header className="relative flex h-14 items-center justify-between gap-2">
    <button onClick={() => onNavigate('home')} className="flex min-w-0 items-center gap-2 text-left" aria-label="FaucetX Rewards home">
      <img src="/fcx-coin.png" alt="" className="h-9 w-9 shrink-0 object-contain" /><span className="truncate text-[13px] font-bold text-white">FaucetX Rewards</span>
    </button>
    <div className="flex shrink-0 items-center gap-1.5">
      <div className="inline-flex items-center gap-1 rounded-xl border border-cardLine bg-card px-2 py-2 text-[9px] font-semibold text-white"><img src="/fcx-coin.png" alt="" className="h-3.5 w-3.5 object-contain" />{formatFCX(profile?.wallet_balance ?? 0)}<span className="text-brand-cyan">FCX</span></div>
      <button onClick={() => onNavigate('notifications')} className="grid h-11 w-11 place-items-center rounded-xl border border-cardLine bg-card text-muted hover:text-white" aria-label="Notifications"><Bell className="h-[18px] w-[18px]" /></button>
      <button onClick={() => setMenuOpen(!menuOpen)} className="grid h-11 w-11 place-items-center rounded-xl border border-cardLine bg-card text-muted hover:text-white" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen}>{menuOpen ? <X className="h-[18px] w-[18px]" /> : <Menu className="h-[18px] w-[18px]" />}</button>
    </div>
    {menuOpen && <div className="absolute right-0 top-12 z-20 w-48 overflow-hidden rounded-2xl border border-cardLine bg-card p-1.5">
      <p className="border-b border-cardLine px-3 py-2 text-xs text-muted">Balance <strong className="float-right text-white">{formatFCX(profile?.wallet_balance ?? 0)} FCX</strong></p>
      <MenuItem label="Wallet" onClick={() => onNavigate('wallet')} /><MenuItem label="Profile" onClick={() => onNavigate('profile')} />
    </div>}
  </header>;
}

function MenuItem({ label, onClick }: { label: string; onClick: () => void }) {
  return <button onClick={onClick} className="flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-sm text-white hover:bg-cardRaised">{label}<ChevronRight className="h-4 w-4 text-muted" /></button>;
}

function LeagueHeading({ data, countdown }: { data: WeeklyLeaderboardData; countdown: string }) {
  return <section className="rounded-card border border-cardLine bg-card px-4 py-5 sm:px-5">
    <div className="flex flex-col gap-3 min-[390px]:flex-row min-[390px]:items-start min-[390px]:justify-between">
      <div><div className="mb-2 flex items-center gap-2 text-brand-violet"><Trophy className="h-4 w-4" /><span className="text-[9px] font-semibold uppercase tracking-[0.12em]">FaucetX League</span></div><h1 className="text-[23px] font-bold leading-tight text-white">Weekly League</h1><p className="mt-1 text-xs text-muted">Compete. Earn. Climb.</p></div>
      <div className="mt-1 min-w-0 self-end rounded-xl border border-cardLine bg-ink px-2.5 py-2 text-right min-[390px]:self-auto sm:min-w-[128px] sm:px-3">
        <p className="text-[9px] font-semibold uppercase tracking-wider text-muted">Week</p><p className="mt-0.5 whitespace-nowrap text-[10px] font-medium text-white sm:text-xs">{formatDate(data.week_start)} – {formatDate(data.week_end)}</p>
        <p className="mt-1.5 text-[9px] font-semibold uppercase tracking-wider text-muted">Ends in</p><p className="font-mono text-xs font-semibold tabular-nums text-brand-cyan sm:text-sm" aria-live="off">{countdown}</p>
      </div>
    </div>
  </section>;
}

function PodiumCard({ entry, place, reward }: { entry: WeeklyLeaderboardEntry; place: number; reward: number }) {
  const config = {
    1: { label: '1st', tone: 'text-brand-violet', avatar: 'h-[68px] w-[68px]', padding: 'pb-4 pt-3', medal: Crown },
    2: { label: '2nd', tone: 'text-muted', avatar: 'h-[58px] w-[58px]', padding: 'pb-3 pt-3', medal: Medal },
    3: { label: '3rd', tone: 'text-muted', avatar: 'h-[58px] w-[58px]', padding: 'pb-3 pt-3', medal: Medal },
  }[place as 1 | 2 | 3];
  const borderClass = place === 1 ? 'border-cardLine' : 'border-cardLine';

  return <article className={`relative flex min-w-0 flex-col items-center rounded-2xl border bg-card px-1.5 text-center ${borderClass} ${config.padding} ${place === 1 ? '-translate-y-2' : ''}`}>
    <div className={`mb-2 flex items-center gap-1 text-[10px] font-extrabold uppercase ${config.tone}`}><config.medal className="h-3.5 w-3.5" />{config.label}</div>
    <Avatar name={entry.display_name} photoUrl={entry.photo_url} className={`${config.avatar} border-[2px] ${place === 1 ? 'border-cardLine' : 'border-cardLine'}`} />
    <div className={`mt-2 inline-flex max-w-full items-center gap-1 rounded-full border border-white/[0.06] bg-black/25 px-1.5 py-1 text-[8px] font-extrabold sm:px-2 sm:text-[9px] ${config.tone}`} aria-label={`${config.label} reward: ${reward > 0 ? `${formatFCX(reward)} FCX` : 'not configured'}`}>
      {reward > 0 ? <><img src="/fcx-coin.png" alt="" className="h-3 w-3 shrink-0 object-contain" /><span className="truncate">{formatFCX(reward)} FCX</span></> : <span className="truncate">Prize not set</span>}
    </div>
    <p className="mt-2 w-full truncate text-[10px] font-semibold text-white sm:text-[11px]">{entry.display_name}</p><p className="mt-0.5 text-[9px] font-medium text-muted">{formatFCX(entry.weekly_earned)} earned</p>
  </article>;
}

function PodiumPlaceholder({ place }: { place: number }) {
  return <div className={`h-[158px] rounded-2xl border border-cardLine bg-card ${place === 1 ? '-translate-y-2' : ''}`} aria-hidden="true" />;
}

function Avatar({ name, photoUrl, className }: { name: string; photoUrl: string | null; className: string }) {
  const [failed, setFailed] = useState(false);
  return <div className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-cardRaised text-sm font-semibold text-brand-violet ${className}`}>
    {photoUrl && !failed ? <img src={photoUrl} alt={`${name} avatar`} className="h-full w-full object-cover" onError={() => setFailed(true)} /> : <span aria-label={`${name} avatar`}>{name.trim().charAt(0).toUpperCase() || <UserRound className="h-5 w-5" />}</span>}
  </div>;
}

function YourPositionCard({ rank, earned, distance }: { rank: number | null; earned: number; distance: number }) {
  return <section className="rounded-2xl border border-cardLine bg-card p-4" aria-label="Your leaderboard position">
    <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">Your position</p><p className="mt-1 text-2xl font-bold text-white">{rank !== null ? `#${rank}` : 'Unranked'}</p><p className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-muted"><img src="/fcx-coin.png" alt="" className="h-4 w-4 object-contain" />{formatFCX(earned)} FCX</p></div>
      {rank !== null && distance > 0 && rank > 1 && <div className="max-w-[126px] rounded-xl border border-cardLine bg-ink px-3 py-2 text-right"><p className="text-[10px] font-medium text-muted">Need</p><p className="mt-0.5 text-sm font-semibold text-brand-violet">{formatFCX(distance)} FCX</p><p className="text-[10px] text-muted">to reach #{rank - 1}</p></div>}
    </div>
  </section>;
}

function RankingsCard({ rows, currentUserId, currentUserRank, selfRow }: { rows: WeeklyLeaderboardEntry[]; currentUserId: string | null; currentUserRank: number | null; selfRow: WeeklyLeaderboardEntry | null }) {
  return <section className="overflow-hidden rounded-2xl border border-cardLine bg-card" aria-label="Weekly rankings">
    <div className="flex items-center justify-between px-4 pb-3 pt-4"><div className="flex items-center gap-2"><Medal className="h-[18px] w-[18px] text-brand-violet" /><h2 className="text-base font-semibold text-white">Weekly Rankings</h2></div><span className="rounded-full border border-cardLine bg-ink px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-muted">Top 10</span></div>
    <div className="grid grid-cols-[30px_minmax(0,1fr)_auto] gap-1.5 border-y border-cardLine bg-ink px-3 py-2 text-[9px] font-semibold uppercase tracking-wider text-muted sm:grid-cols-[34px_minmax(0,1fr)_auto] sm:gap-2 sm:px-4"><span>#</span><span>User</span><span className="text-right">FCX Earned</span></div>
    {rows.length === 0 && !selfRow ? <p className="px-4 py-5 text-center text-xs text-muted">No other ranked users yet.</p> : <div className="divide-y divide-line">
      {rows.map((entry) => <RankingRow key={entry.user_id} entry={entry} isCurrentUser={entry.user_id === currentUserId} />)}
      {selfRow && currentUserRank !== null && currentUserRank > 10 && <><div className="px-4 py-2 text-center text-xs tracking-[0.2em] text-muted" aria-label="Skipped leaderboard positions">···</div><RankingRow entry={selfRow} isCurrentUser /></>}
    </div>}
  </section>;
}

function RankingRow({ entry, isCurrentUser }: { entry: WeeklyLeaderboardEntry; isCurrentUser: boolean }) {
  return <div className={`grid grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-1.5 px-3 py-3 sm:grid-cols-[34px_minmax(0,1fr)_auto] sm:gap-2 sm:px-4 ${isCurrentUser ? 'bg-brand-violet/15' : ''}`}>
    <span className={`text-xs font-semibold ${isCurrentUser ? 'text-brand-violet' : 'text-muted'}`}>{entry.rank}</span><div className="flex min-w-0 items-center gap-2"><Avatar name={entry.display_name} photoUrl={entry.photo_url} className={`h-8 w-8 border ${isCurrentUser ? 'border-cardLine' : 'border-cardLine'}`} /><div className="min-w-0"><p className="truncate text-xs font-medium text-white">{entry.display_name}{isCurrentUser && <span className="ml-1 text-[9px] font-semibold uppercase text-brand-violet">You</span>}</p>{entry.username && <p className="truncate text-[10px] text-muted">@{entry.username}</p>}</div></div>
    <p className="whitespace-nowrap text-right text-[10px] font-semibold text-white sm:text-xs">{formatFCX(entry.weekly_earned)} <span className="text-[9px] text-muted">FCX</span></p>
  </div>;
}

function RewardsCard({ settings }: { settings: ReturnType<typeof useAuth>['settings'] }) {
  const rewards = settings ? [
    { label: '1st place', amount: settings.weekly_leaderboard_first_reward, rank: '1st', tone: 'text-brand-violet' },
    { label: '2nd place', amount: settings.weekly_leaderboard_second_reward, rank: '2nd', tone: 'text-muted' },
    { label: '3rd place', amount: settings.weekly_leaderboard_third_reward, rank: '3rd', tone: 'text-muted' },
    { label: '#4–10', amount: settings.weekly_leaderboard_4_10_reward, rank: '4–10', tone: 'text-muted' },
    { label: 'Participation', amount: settings.weekly_leaderboard_participation_reward, rank: '•', tone: 'text-muted' },
  ].filter((reward) => Number.isFinite(reward.amount) && reward.amount > 0) : [];
  return <details className="group rounded-2xl border border-cardLine bg-card open:border-cardLine">
    <summary className="flex min-h-[72px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden" aria-label="Weekly rewards"><span className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-xl bg-cardRaised text-brand-violet"><Gift className="h-4 w-4" /></span><span><span className="block text-sm font-semibold text-white">Weekly Rewards</span><span className="mt-0.5 block text-[10px] text-muted">Top users get rewarded. Keep earning to climb higher!</span></span></span><ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" /></summary>
    <div className="space-y-2 border-t border-cardLine p-3" role="region" aria-label="Configured leaderboard rewards">{rewards.length ? rewards.map((reward) => <div key={reward.label} className="flex items-center justify-between rounded-xl bg-ink px-3 py-2.5"><span className="flex items-center gap-2 text-xs font-medium text-muted"><span className={`w-7 text-center font-semibold ${reward.tone}`}>{reward.rank}</span>{reward.label}</span><span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white"><img src="/fcx-coin.png" alt="" className="h-4 w-4 object-contain" />{formatFCX(reward.amount)} FCX</span></div>) : <p className="px-2 py-3 text-center text-xs text-muted">Weekly reward amounts have not been configured yet.</p>}</div>
  </details>;
}

function ClimbCard({ onStart }: { onStart: () => void }) {
  return <section className="flex items-center justify-between gap-3 rounded-2xl border border-cardLine bg-card p-4"><div className="min-w-0"><div className="flex items-center gap-2"><Rocket className="h-4 w-4 text-brand-violet" /><h2 className="text-sm font-semibold text-white">Climb the League</h2></div><p className="mt-1.5 text-[11px] leading-[1.55] text-muted">Complete tasks, surveys, mining sessions and other eligible earning activities to increase your weekly score.</p></div><button onClick={onStart} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-btn px-3 text-[11px] font-semibold text-white hover:bg-btn" aria-label="Start Earning">Earn <span aria-hidden="true">→</span></button></section>;
}

function LeaderboardSkeleton() {
  return <div className="animate-pulse space-y-5" aria-label="Loading weekly leaderboard" aria-busy="true"><div className="flex h-14 items-center justify-between"><div className="h-9 w-40 rounded-xl bg-white/[0.07]" /><div className="h-9 w-24 rounded-xl bg-white/[0.07]" /></div><div className="h-32 rounded-3xl bg-white/[0.06]" /><div className="grid grid-cols-3 gap-2">{[0, 1, 2].map((item) => <div key={item} className="h-40 rounded-2xl bg-white/[0.06]" />)}</div><div className="h-28 rounded-2xl bg-white/[0.06]" /><div className="h-72 rounded-2xl bg-white/[0.06]" /><div className="h-20 rounded-2xl bg-white/[0.06]" /></div>;
}

function formatCountdown(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const clock = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return days > 0 ? `${days}d ${clock}` : clock;
}

function rewardForRank(settings: ReturnType<typeof useAuth>['settings'], rank: number) {
  if (!settings) return 0;
  if (rank === 1) return settings.weekly_leaderboard_first_reward;
  if (rank === 2) return settings.weekly_leaderboard_second_reward;
  return settings.weekly_leaderboard_third_reward;
}
