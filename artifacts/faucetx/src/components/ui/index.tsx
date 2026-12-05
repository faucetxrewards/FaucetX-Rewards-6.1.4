import { type ReactNode, useEffect, useState } from 'react';
import { motion, useSpring, useTransform, animate, useMotionValue } from 'framer-motion';

export function GlassCard({
  children,
  className = '',
  onClick,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  glow?: boolean;
}) {
  return (
    <motion.div
      whileTap={onClick ? { scale: 0.98 } : {}}
      onClick={onClick}
      className={`glass-card-dark p-5 ${onClick ? 'cursor-pointer' : ''} ${className}`}
    >
      {children}
    </motion.div>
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
  value: ReactNode;
  color?: 'fcx' | 'accent' | 'success' | 'warning' | 'error';
}) {
  const colorMap = {
    fcx: 'text-brand-violet bg-brand-violet/15',
    accent: 'text-brand-violet bg-brand-violet/15',
    success: 'text-brand-cyan bg-brand-cyan/15',
    warning: 'text-brand-violet bg-brand-violet/15',
    error: 'text-brand-violet bg-brand-violet/15',
  };
  const cardMap = {
    fcx: 'bg-violetCard border-violetLine',
    accent: 'bg-violetCard border-violetLine',
    success: 'bg-tealCard border-tealLine',
    warning: 'bg-card border-cardLine',
    error: 'bg-card border-cardLine',
  };
  return (
    <div className={`flex min-w-0 flex-col gap-3 rounded-3xl border p-4 ${cardMap[color]}`}>
      <div className={`flex h-10 w-10 items-center justify-center rounded-full ${colorMap[color]}`}>
        {icon}
      </div>
      <div className="min-w-0">
        <p className="whitespace-nowrap text-[21px] font-bold tracking-tight text-white">{value}</p>
        <p className="truncate text-[13px] font-semibold text-muted">{label}</p>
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
    fcx: 'bg-brand-violet/15 text-brand-violet border-violetLine',
    accent: 'bg-brand-violet/15 text-brand-violet border-violetLine',
    success: 'bg-brand-success/15 text-brand-success border-brand-success/35',
    warning: 'bg-cardRaised text-muted border-cardLine',
    error: 'bg-brand-violet/15 text-brand-violet border-violetLine',
    neutral: 'bg-cardRaised text-muted border-cardLine',
  };
  const sizeMap = {
    sm: 'text-[10px] px-2 py-0.5',
    md: 'text-xs px-3 py-1',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border font-semibold tracking-wide ${colorMap[color]} ${sizeMap[size]}`}>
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
    fcx: 'bg-brand-cyan',
    accent: 'bg-brand-violet',
    success: 'bg-brand-cyan',
    warning: 'bg-brand-cyan',
    error: 'bg-brand-cyan',
  };
  return (
    <div className={`h-2.5 overflow-hidden rounded-full bg-white/15 ${className}`}>
      <motion.div
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className={`h-full rounded-full ${colorMap[color]}`}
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
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
      <motion.div 
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.4 }}
        className="mb-5 flex h-20 w-20 items-center justify-center rounded-full border border-cardLine bg-cardRaised text-muted"
      >
        <div className="opacity-80">{icon}</div>
      </motion.div>
      <h3 className="text-xl font-bold text-white mb-2">{title}</h3>
      {message && <p className="max-w-xs text-sm text-muted">{message}</p>}
      {action && <div className="mt-6 w-full max-w-[200px]">{action}</div>}
    </div>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-4">
      <h2 className="text-lg font-bold text-white">{title}</h2>
      {action}
    </div>
  );
}

export function AnimatedNumber({ value, formatFn = (n: number) => n.toString() }: { value: number; formatFn?: (n: number) => string }) {
  const motionValue = useMotionValue(0);
  const [display, setDisplay] = useState(formatFn(0));

  useEffect(() => {
    const controls = animate(motionValue, value, {
      duration: 0.8,
      ease: "easeOut",
      onUpdate: (latest) => {
        setDisplay(formatFn(latest));
      }
    });
    return controls.stop;
  }, [value, motionValue, formatFn]);

  return <>{display}</>;
}

export function PulseRing({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
      <div className="absolute w-[200px] h-[200px] rounded-full border border-tealLine/30 animate-[ping_2s_cubic-bezier(0,0,0.2,1)_infinite]" />
      <div className="absolute w-[200px] h-[200px] rounded-full border border-tealLine/20 animate-[ping_3s_cubic-bezier(0,0,0.2,1)_infinite_1s]" />
    </div>
  );
}