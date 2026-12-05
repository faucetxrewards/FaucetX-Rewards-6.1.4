import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { FCXAmount } from "./FCXAmount";

const iconBubbleVariants = {
  telegram: "bg-brand-blue/20 text-brand-blue",
  feature: "bg-brand-violet/20 text-brand-violet",
  partner: "border border-tealLine bg-brand-cyan/15 text-brand-cyan",
  claimed: "bg-white/5 text-muted",
  nameTag: "border border-brand-blue/40 bg-brand-blue/20 text-brand-blue",
} as const;

export function DailyTaskCard({
  children,
  variant = "standard",
  className = "",
}: {
  children: ReactNode;
  variant?: "standard" | "partner" | "feature" | "nameTag";
  className?: string;
}) {
  const variants = {
    standard: "rounded-[22px] border border-cardLine bg-card p-3.5",
    partner:
      "rounded-[24px] border border-tealLine bg-gradient-to-b from-tealCard to-[#0B1E36] p-3.5",
    feature:
      "rounded-[26px] border border-violetLine bg-gradient-to-br from-violetCard to-[#0D1130] p-4",
    nameTag:
      "rounded-[26px] border border-brand-blue/40 bg-gradient-to-br from-cardRaised to-card p-4",
  } as const;
  return <section className={`${variants[variant]} ${className}`}>{children}</section>;
}

export function RewardText({
  amount,
  label = "",
  className = "",
  size = 14,
  valueClassName = "text-sm font-bold text-brand-cyan",
}: {
  amount: number;
  label?: string;
  className?: string;
  size?: number;
  valueClassName?: string;
}) {
  return (
    <span className={`inline-flex min-w-0 items-center gap-1 ${className}`}>
      <FCXAmount
        amount={amount}
        size={size}
        prefix="+"
        className={`shrink-0 ${valueClassName}`}
        amountClassName={valueClassName}
        symbolClassName={valueClassName}
      />
      {label && <span className="truncate text-sm font-semibold text-muted">{label}</span>}
    </span>
  );
}

export function PrimaryButton({
  children,
  busy = false,
  compact = false,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean;
  compact?: boolean;
}) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 bg-btn font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 ${
        compact
          ? "h-9 min-w-9 rounded-xl px-2.5 text-xs"
          : "h-11 min-w-11 rounded-[14px] px-5"
      } ${className}`}
    >
      {busy && (
        <LoaderCircle
          aria-hidden="true"
          className="h-4 w-4 motion-safe:animate-spin"
        />
      )}
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  compact = false,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { compact?: boolean }) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 border border-cardLine bg-white/5 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 ${
        compact
          ? "h-9 min-w-9 rounded-xl px-2.5 text-xs"
          : "h-11 min-w-11 rounded-[14px] px-5"
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function StatusPill({
  children,
  claimed = false,
}: {
  children: ReactNode;
  claimed?: boolean;
}) {
  return (
    <span className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-brand-success/35 bg-brand-success/15 px-4 py-2 text-sm font-bold text-brand-success">
      {claimed && <Check className="h-4 w-4" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function IconBubble({
  children,
  variant = "telegram",
  className = "",
}: {
  children: ReactNode;
  variant?: keyof typeof iconBubbleVariants;
  className?: string;
}) {
  return (
    <span
      className={`flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full ${iconBubbleVariants[variant]} ${className}`}
    >
      {children}
    </span>
  );
}
