import { useState } from "react";
import {
  ArrowLeft,
  Clock,
  Coins,
  Flame,
  Home,
  Pickaxe,
  Play,
  Sparkles,
  TrendingUp,
  User,
  Wallet,
  Zap,
} from "lucide-react";

type Tab = "home" | "mine" | "earn" | "wallet" | "profile";

function fmtCountdown(target: number): string {
  const total = Math.max(0, target - Date.now());
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1_000);
  return [h, m, s].map((n) => n.toString().padStart(2, "0")).join(":");
}

function CountdownGauge({ value }: { value: string }) {
  const r = 56;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
      <circle cx="70" cy="70" r={r} fill="none" stroke="rgba(148,163,184,0.12)" strokeWidth="8" />
      <circle
        cx="70"
        cy="70"
        r={r}
        fill="none"
        stroke="url(#cyanGlow)"
        strokeWidth="8"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * 0.28}
        style={{ filter: "drop-shadow(0 0 6px rgba(9,201,232,0.6))" }}
      />
      <defs>
        <linearGradient id="cyanGlow" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#09C9E8" />
          <stop offset="100%" stopColor="#3f92ff" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl bg-[#121622] border border-slate-800/80 ${className}`}
    >
      {children}
    </div>
  );
}

function StatTile({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <Card className="p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2 text-slate-400">
        <span className="text-cyan-400">{icon}</span>
        <span className="text-[10px] font-semibold tracking-widest uppercase">
          {label}
        </span>
      </div>
      <span className="text-2xl font-extrabold text-white tracking-tight">
        {value}
      </span>
    </Card>
  );
}

function NavButton({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="relative flex flex-col items-center justify-center gap-1 flex-1 py-2.5"
    >
      {active && (
        <span className="absolute inset-x-2 inset-y-1 rounded-xl bg-cyan-500/10 border border-cyan-500/20" />
      )}
      <span
        className={`relative z-10 ${active ? "text-cyan-400" : "text-slate-500"}`}
      >
        {icon}
      </span>
      <span
        className={`relative z-10 text-[10px] font-bold ${
          active ? "text-cyan-400" : "text-slate-500"
        }`}
      >
        {label}
      </span>
    </button>
  );
}

function Preview() {
  const [tab, setTab] = useState<Tab>("mine");
  const [endsAt] = useState(() => Date.now() + 22 * 3_600_000 + 58 * 60_000 + 50_000);
  const [countdown, setCountdown] = useState(() => fmtCountdown(endsAt));

  // Live countdown without external hooks/state libs
  if (typeof window !== "undefined") {
    setTimeout(() => setCountdown(fmtCountdown(endsAt)), 1000);
  }

  const boostSlots = 5;
  const boostMax = 6;

  return (
    <div className="min-h-screen bg-[#0B0E14] text-white font-sans">
      <div className="mx-auto max-w-[440px] px-4 pt-[max(env(safe-area-inset-top),16px)] pb-28">
        {/* Header */}
        <header className="flex items-center gap-3 py-3">
          <button
            className="w-9 h-9 rounded-full bg-white/5 border border-slate-800 flex items-center justify-center"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5 text-slate-200" />
          </button>
          <h1 className="text-sm font-extrabold uppercase tracking-widest">
            Mining Dashboard <span className="text-slate-500">| FaucetX</span>
          </h1>
        </header>

        {/* Top split section */}
        <div className="grid grid-cols-2 gap-3 mt-2">
          <Card className="p-4 flex flex-col items-center">
            <span className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
              Cycle Timer
            </span>
            <div className="relative w-[140px] h-[140px] my-2">
              <CountdownGauge value={countdown} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xl font-extrabold tabular-nums tracking-tight">
                  {countdown}
                </span>
                <span className="text-[9px] font-bold tracking-widest text-cyan-400 uppercase mt-0.5">
                  Remaining
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1 text-slate-400 text-[10px] font-semibold uppercase tracking-widest">
              <Clock className="w-3 h-3" /> Auto-cycle
            </div>
          </Card>

          <Card className="p-4 flex flex-col">
            <span className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
              Pending Reward Pool
            </span>
            <div className="flex items-center gap-2 mt-3">
              <Coins className="w-6 h-6 text-cyan-400" />
              <span className="text-3xl font-extrabold tracking-tight">
                12.00 <span className="text-base text-slate-400 font-bold">FCX</span>
              </span>
            </div>
            <div className="mt-auto pt-4">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5">
                <span>Boost Multiplier</span>
                <span className="text-cyan-400">6.0x</span>
              </div>
              <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#873BFA] to-[#09C9E8]"
                  style={{ width: "86%", boxShadow: "0 0 10px rgba(9,201,232,0.5)" }}
                />
              </div>
            </div>
          </Card>
        </div>

        {/* Boost with ads */}
        <Card className="p-4 mt-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-full bg-[#873BFA]/20 flex items-center justify-center">
                <Zap className="w-4 h-4 text-[#a877ff]" />
              </span>
              <h2 className="text-sm font-bold uppercase tracking-widest">
                Boost with Ads
              </h2>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
              Boost Slots: {boostSlots}/{boostMax} Active
            </span>
          </div>

          <button className="mt-4 w-full flex items-center justify-between rounded-xl px-4 py-3 bg-gradient-to-r from-[#873BFA] to-[#3f92ff] shadow-[0_0_24px_rgba(135,59,250,0.4)] active:scale-[0.98] transition-transform">
            <span className="flex items-center gap-2 font-bold">
              <Play className="w-5 h-5 fill-current" />
              Watch Ads
            </span>
            <span className="text-xs font-extrabold bg-white/20 px-2.5 py-1 rounded-full">
              +1x
            </span>
          </button>

          <div className="mt-3 h-2.5 rounded-full overflow-hidden bg-slate-800">
            <div
              className="h-full"
              style={{
                width: `${(boostSlots / boostMax) * 100}%`,
                backgroundImage:
                  "repeating-linear-gradient(45deg, #09C9E8 0 6px, #3f92ff 6px 12px)",
                boxShadow: "0 0 10px rgba(9,201,232,0.5)",
              }}
            />
          </div>
        </Card>

        {/* 2x2 stats grid */}
        <div className="grid grid-cols-2 gap-3 mt-3">
          <StatTile
            icon={<TrendingUp className="w-4 h-4" />}
            label="Mining Level"
            value="Lv. 1"
          />
          <StatTile
            icon={<Pickaxe className="w-4 h-4" />}
            label="Mining Power"
            value="1.0x"
          />
          <StatTile
            icon={<Zap className="w-4 h-4" />}
            label="Ads Watched"
            value="281"
          />
          <StatTile
            icon={<Coins className="w-4 h-4" />}
            label="Est. Daily Yield"
            value="13.10 FCX"
          />
        </div>
      </div>

      {/* Bottom nav (frosted glass) */}
      <nav className="fixed bottom-0 left-0 right-0 z-50 px-4 pb-[max(env(safe-area-inset-bottom),12px)]">
        <div className="mx-auto max-w-[440px]">
          <div className="flex items-stretch rounded-2xl border border-slate-800 bg-[rgba(12,16,26,0.85)] backdrop-blur-2xl shadow-2xl shadow-black/60 p-1">
            <NavButton
              icon={<Home className="w-5 h-5" />}
              label="Home"
              active={tab === "home"}
              onClick={() => setTab("home")}
            />
            <NavButton
              icon={<Pickaxe className="w-5 h-5" />}
              label="Mine"
              active={tab === "mine"}
              onClick={() => setTab("mine")}
            />
            <NavButton
              icon={<Sparkles className="w-5 h-5" />}
              label="Earn"
              active={tab === "earn"}
              onClick={() => setTab("earn")}
            />
            <NavButton
              icon={<Wallet className="w-5 h-5" />}
              label="Wallet"
              active={tab === "wallet"}
              onClick={() => setTab("wallet")}
            />
            <NavButton
              icon={<User className="w-5 h-5" />}
              label="Profile"
              active={tab === "profile"}
              onClick={() => setTab("profile")}
            />
          </div>
        </div>
      </nav>
    </div>
  );
}

export default Preview;
