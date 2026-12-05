import type { ReactNode } from 'react';
import { formatFCX } from '../lib/format';
import { FCXCoin } from './FCXCoin';

interface FCXAmountProps {
  amount?: number;
  value?: ReactNode;
  size?: number;
  prefix?: string;
  showSymbol?: boolean;
  className?: string;
  amountClassName?: string;
  symbolClassName?: string;
}

export function FCXAmount({
  amount = 0,
  value,
  size = 16,
  prefix = '',
  showSymbol = true,
  className = '',
  amountClassName = '',
  symbolClassName = '',
}: FCXAmountProps) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <FCXCoin size={size} />
      <span className={amountClassName}>{prefix}{value ?? formatFCX(amount)}</span>
      {showSymbol && <span className={symbolClassName}>FCX</span>}
    </span>
  );
}