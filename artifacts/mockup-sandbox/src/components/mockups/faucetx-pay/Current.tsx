import "./_group.css";
import { Wallet, Send, ArrowDownToLine, QrCode, Repeat, ChevronRight, TrendingUp, ChevronDown, ChevronUp } from "lucide-react";

function formatFCX(v: number) {
  return v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toLocaleString();
}
function formatUSD(v: number) {
  return `$${v.toFixed(2)}`;
}

function GlassCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.08)] ${className}`}>
      {children}
    </div>
  );
}

function QuickAction({ icon: Icon, label, color, onClick }: { icon: any; label: string; color: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-1.5 active:scale-90 transition-transform">
      <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${color} flex items-center justify-center shadow-lg`}>
        <Icon className="w-5 h-5 text-white" />
      </div>
      <span className="text-[10px] font-bold text-[#B6BDC8]">{label}</span>
    </button>
  );
}

function EarningItem({ label, value }: { label: string; value: number }) {
  return (
    <div className="text-center p-2 rounded-xl bg-[rgba(255,255,255,0.04)]">
      <p className="text-[10px] text-[#B6BDC8] font-bold uppercase tracking-wider">{label}</p>
      <p className="text-sm font-extrabold text-white mt-0.5">{formatFCX(value)}</p>
    </div>
  );
}

const mockTx = [
  { id: "1", type: "payment_sent", amount: -50, created_at: new Date(Date.now() - 3600000).toISOString(), description: "To @alex" },
  { id: "2", type: "mining", amount: 12.5, created_at: new Date(Date.now() - 7200000).toISOString(), description: "Mining reward" },
  { id: "3", type: "payment_received", amount: 100, created_at: new Date(Date.now() - 10800000).toISOString(), description: "From @sarah" },
  { id: "4", type: "referral", amount: 25, created_at: new Date(Date.now() - 14400000).toISOString(), description: "Referral bonus" },
  { id: "5", type: "task", amount: 8, created_at: new Date(Date.now() - 18000000).toISOString(), description: "Task reward" },
];

function timeAgo(date: Date) {
  const mins = Math.floor((Date.now() - date.getTime()) / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function getTxIcon(type: string) {
  if (type === "payment_sent") return "↑";
  if (type === "payment_received") return "↓";
  if (type === "mining") return "⛏";
  if (type === "referral") return "👥";
  if (type === "task") return "📋";
  return "•";
}

function getTxColor(type: string) {
  if (type === "payment_sent") return "text-[#EF4444]";
  if (type === "payment_received" || type === "mining" || type === "referral" || type === "task") return "text-[#10B981]";
  return "text-[#B6BDC8]";
}

export function Current() {
  return (
    <div className="min-h-screen bg-[#090B12] text-white font-['Inter',sans-serif] px-4 py-6 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#229ED9] to-[#4F7CFF] flex items-center justify-center text-sm font-bold">
            JD
          </div>
          <div>
            <p className="text-xs text-[#B6BDC8] font-medium">Welcome back</p>
            <p className="text-sm font-bold text-white">John 👋</p>
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[rgba(34,158,217,0.15)] border border-[rgba(34,158,217,0.25)]">
          <span className="w-2 h-2 rounded-full bg-[#10B981]" />
          <span className="text-xs font-bold text-[#229ED9]">$john</span>
        </div>
      </div>

      {/* Balance Card */}
      <div className="relative overflow-hidden rounded-[20px] p-6 bg-gradient-to-br from-[#1a2a4a] via-[#162040] to-[#0d1a30] border border-[rgba(34,158,217,0.2)] shadow-[0_0_40px_rgba(34,158,217,0.08)]">
        <div className="absolute top-0 right-0 w-64 h-64 bg-gradient-to-bl from-[rgba(34,158,217,0.1)] to-transparent rounded-full -translate-y-1/2 translate-x-1/3" />
        <div className="absolute bottom-0 left-0 w-40 h-40 bg-gradient-to-tr from-[rgba(79,124,255,0.08)] to-transparent rounded-full translate-y-1/2 -translate-x-1/4" />
        <div className="relative z-10">
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-xs font-bold text-[#B6BDC8] uppercase tracking-widest">Total Balance</p>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-3xl font-extrabold text-white tracking-tight">{formatFCX(28450)}</span>
                <span className="text-sm font-bold text-[#229ED9]">FCX</span>
              </div>
              <p className="text-sm text-[#B6BDC8] mt-0.5 font-medium">≈ {formatUSD(284.50)}</p>
            </div>
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[rgba(34,158,217,0.2)] to-[rgba(79,124,255,0.2)] flex items-center justify-center border border-[rgba(34,158,217,0.3)]">
              <Wallet className="w-8 h-8 text-[#229ED9]" />
            </div>
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-4 gap-2 mt-6">
            <QuickAction icon={Send} label="Send" color="from-[#229ED9] to-[#4F7CFF]" onClick={() => {}} />
            <QuickAction icon={ArrowDownToLine} label="Request" color="from-[#10B981] to-[#059669]" onClick={() => {}} />
            <QuickAction icon={QrCode} label="Receive" color="from-[#F59E0B] to-[#D97706]" onClick={() => {}} />
            <QuickAction icon={Repeat} label="Swap" color="from-[#8B5CF6] to-[#7C3AED]" onClick={() => {}} />
          </div>
        </div>
      </div>

      {/* Earnings */}
      <GlassCard className="p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#10B981]" />
            <span className="text-sm font-bold text-white">Earnings</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-[#10B981]">+{formatFCX(185)} today</span>
            <ChevronDown className="w-4 h-4 text-[#B6BDC8]" />
          </div>
        </div>
      </GlassCard>

      {/* Recent Activity */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-white">Recent Activity</h3>
          <button className="text-xs font-bold text-[#229ED9] flex items-center gap-1">
            View All <ChevronRight className="w-3 h-3" />
          </button>
        </div>
        <div className="space-y-2">
          {mockTx.slice(0, 4).map((tx) => (
            <GlassCard key={tx.id} className="p-3 flex items-center gap-3">
              <div className={`w-9 h-9 rounded-full bg-[rgba(255,255,255,0.06)] flex items-center justify-center text-sm ${getTxColor(tx.type)}`}>
                {getTxIcon(tx.type)}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-white truncate">{tx.description}</p>
                <p className="text-xs text-[#B6BDC8]">{timeAgo(new Date(tx.created_at))}</p>
              </div>
              <span className={`text-sm font-extrabold ${tx.amount > 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
                {tx.amount > 0 ? '+' : ''}{formatFCX(tx.amount)}
              </span>
            </GlassCard>
          ))}
        </div>
      </div>
    </div>
  );
}
