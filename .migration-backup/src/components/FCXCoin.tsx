interface FCXCoinProps {
  size?: number;
  className?: string;
}

export function FCXCoin({ size = 32, className = '' }: FCXCoinProps) {
  return (
    <img
      src="/fcx-coin.svg"
      alt="FCX Coin"
      width={size}
      height={size}
      className={`object-contain ${className}`}
    />
  );
}
