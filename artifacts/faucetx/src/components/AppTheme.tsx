import type { ReactNode } from 'react';
import { Bell, CreditCard, Send } from 'lucide-react';

export function SegmentedProgress({
  total,
  filled,
  color = 'hero',
}: {
  total: number;
  filled: number;
  color?: 'hero' | 'violet';
}) {
  return (
    <div className="flex gap-[5px]" aria-hidden="true">
      {Array.from({ length: Math.max(0, Math.floor(total)) }, (_, index) => (
        <span
          key={index}
          className={`h-[7px] flex-1 rounded-full ${index < filled ? (color === 'hero' ? 'bg-white' : 'bg-brand-violet') : 'bg-white/15'}`}
        />
      ))}
    </div>
  );
}

export function AppHeader({
  avatar,
  initials,
  greeting,
  onNotifications,
  unreadCount,
}: {
  avatar?: string | null;
  initials: string;
  greeting: string;
  onNotifications: () => void;
  unreadCount: number;
}) {
  return (
    <header className="flex items-center justify-between">
      <div className="flex min-w-0 items-center gap-3">
        {avatar ? (
          <span className="h-12 w-12 shrink-0 rounded-full bg-gradient-to-br from-brand-violet via-brand-blue to-brand-cyan p-[2px]">
            <img
              src={avatar}
              alt=""
              className="h-full w-full rounded-full border-2 border-card object-cover"
            />
          </span>
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-violet via-brand-blue to-brand-cyan text-lg font-semibold text-white">
            {initials}
          </div>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-muted">{greeting}</p>
          <p className="text-lg font-extrabold text-white">Let's earn FCX</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onNotifications}
        aria-label="Notifications"
        className="relative flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full border border-cardLine bg-card text-brand-violet transition-colors hover:border-cardLine"
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute right-0 top-0 h-3 w-3 rounded-full border-2 border-card bg-brand-violet" />
        )}
      </button>
    </header>
  );
}

export function BalanceCard({
  label,
  amount,
  usdValue,
  progress,
  onMiningClick,
}: {
  label: ReactNode;
  amount: ReactNode;
  usdValue: ReactNode;
  progress: number;
  onMiningClick: () => void;
}) {
  return (
    <section className="rounded-[26px] bg-hero p-5 text-center shadow-hero">
        <p className="mb-1 flex items-center justify-center gap-2 text-sm font-semibold text-white/80">
          {label}
        </p>
        <div className="text-center">{amount}</div>
        <p className="mt-1 text-center font-bold text-cyan-100">{usdValue}</p>
        <div className="my-4">
          <SegmentedProgress total={10} filled={progress} />
        </div>
        <button
          type="button"
          onClick={onMiningClick}
          className="h-12 w-full rounded-2xl border border-white/25 bg-white/15 font-semibold text-white transition-colors hover:bg-white/20 active:scale-[0.98]"
        >
          Mining Active
        </button>
    </section>
  );
}

const quickActionAccents = {
  violet: { border: 'border-cardLine', chip: 'bg-brand-violet/15 text-brand-violet' },
  cyan: { border: 'border-cardLine', chip: 'bg-brand-cyan/15 text-brand-cyan' },
  blue: { border: 'border-cardLine', chip: 'bg-brand-blue/15 text-brand-blue' },
} as const;

export function QuickActionTile({
  label,
  icon,
  accent,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  accent: keyof typeof quickActionAccents;
  onClick: () => void;
}) {
  const colors = quickActionAccents[accent];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-[104px] w-full flex-col items-center justify-center gap-2 rounded-[20px] border bg-card p-3 text-[13px] font-semibold text-white transition-colors hover:bg-cardRaised active:scale-[0.98] ${colors.border}`}
    >
      <span className={`flex h-[42px] w-[42px] items-center justify-center rounded-full ${colors.chip}`}>
        {icon}
      </span>
      <span className="flex min-h-8 items-center justify-center text-center leading-4">
        {label}
      </span>
    </button>
  );
}

export function ChannelButtons({
  onOfficial,
  onPayment,
}: {
  onOfficial: () => void;
  onPayment: () => void;
}) {
  return (
    <div className="flex gap-2.5">
      <button
        type="button"
        onClick={onOfficial}
        className="flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl border border-cardLine bg-card px-2 text-xs font-semibold text-white transition-colors hover:bg-cardRaised"
      >
        <Send className="h-4 w-4 shrink-0 text-brand-blue" />
        <span>Official Channel</span>
      </button>
      <button
        type="button"
        onClick={onPayment}
        className="flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl border border-cardLine bg-card px-2 text-xs font-semibold text-white transition-colors hover:bg-cardRaised"
      >
        <CreditCard className="h-4 w-4 shrink-0 text-brand-cyan" />
        <span>Payment Channel</span>
      </button>
    </div>
  );
}

export function RecentActivityItem({
  icon,
  title,
  date,
  reward,
}: {
  icon: ReactNode;
  title: string;
  date: string;
  reward: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 rounded-[22px] border border-cardLine bg-card p-3.5">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-brand-success/35 bg-brand-success/15 text-brand-success">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-white">{title}</p>
        <p className="mt-0.5 text-xs text-muted">{date}</p>
      </div>
      <div className="rounded-full border border-brand-success/35 bg-brand-success/15 px-3 py-2 text-right text-brand-success">
        {reward}
      </div>
    </div>
  );
}
