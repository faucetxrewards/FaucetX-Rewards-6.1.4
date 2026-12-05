import { type ReactNode } from 'react';

export function GlassCard({
  children,
  className = '',
  onClick,
  glow = false,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  glow?: boolean;
}) {
  return (
    <div
      onClick={onClick}
      className={`glass-card-dark p-4 ${glow ? 'glow-fcx' : ''} ${onClick ? 'cursor-pointer active:scale-[0.98]' : ''} ${className}`}
    >
      {children}
    </div>
  );
}

export function StatCard({
  icon,
  label,
  value,
  color = 'fcx',
}: {
  icon: ReactNode;
  label: string;
  value: string;
  color?: 'fcx' | 'accent' | 'success' | 'warning' | 'error';
}) {
  const colorMap = {
    fcx: 'text-fcx-400 bg-fcx-500/10',
    accent: 'text-accent-400 bg-accent-500/10',
    success: 'text-success-400 bg-success-500/10',
    warning: 'text-warning-400 bg-warning-500/10',
    error: 'text-error-400 bg-error-500/10',
  };
  return (
    <div className="glass-card-dark p-4 flex flex-col gap-2">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${colorMap[color]}`}>
        {icon}
      </div>
      <div>
        <p className="text-2xl font-bold text-white">{value}</p>
        <p className="text-xs text-white/50">{label}</p>
      </div>
    </div>
  );
}

export function Badge({
  children,
  color = 'fcx',
  size = 'md',
}: {
  children: ReactNode;
  color?: 'fcx' | 'accent' | 'success' | 'warning' | 'error' | 'neutral';
  size?: 'sm' | 'md';
}) {
  const colorMap = {
    fcx: 'bg-fcx-500/15 text-fcx-300 border-fcx-500/20',
    accent: 'bg-accent-500/15 text-accent-300 border-accent-500/20',
    success: 'bg-success-500/15 text-success-300 border-success-500/20',
    warning: 'bg-warning-500/15 text-warning-300 border-warning-500/20',
    error: 'bg-error-500/15 text-error-300 border-error-500/20',
    neutral: 'bg-white/10 text-white/60 border-white/10',
  };
  const sizeMap = {
    sm: 'text-[10px] px-2 py-0.5',
    md: 'text-xs px-2.5 py-1',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border font-medium ${colorMap[color]} ${sizeMap[size]}`}>
      {children}
    </span>
  );
}

export function ProgressBar({
  value,
  max,
  className = '',
  color = 'fcx',
}: {
  value: number;
  max: number;
  className?: string;
  color?: 'fcx' | 'accent' | 'success' | 'warning' | 'error';
}) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const colorMap = {
    fcx: 'from-fcx-500 to-fcx-400',
    accent: 'from-accent-500 to-accent-400',
    success: 'from-success-500 to-success-400',
    warning: 'from-warning-500 to-warning-400',
    error: 'from-error-500 to-error-400',
  };
  return (
    <div className={`h-2 rounded-full bg-white/10 overflow-hidden ${className}`}>
      <div
        className={`h-full rounded-full bg-gradient-to-r ${colorMap[color]} transition-all duration-500`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  message,
  action,
}: {
  icon: ReactNode;
  title: string;
  message?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
      <div className="w-16 h-16 rounded-2xl bg-white/5 flex items-center justify-center mb-4 text-white/30">
        {icon}
      </div>
      <h3 className="text-lg font-semibold text-white/80 mb-1">{title}</h3>
      {message && <p className="text-sm text-white/40 max-w-xs">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <h2 className="text-base font-semibold text-white/90">{title}</h2>
      {action}
    </div>
  );
}
