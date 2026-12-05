import './_group.css';
import { ArrowLeft, Award, Check, Copy, Gift, Share2, Users } from 'lucide-react';

function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-[20px] border border-[#202A3A] bg-[#111722]/95 ${className}`}>{children}</div>;
}

function Badge({ children, success = false }: { children: React.ReactNode; success?: boolean }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${success ? 'border-[#00C781]/20 bg-[#00C781]/15 text-[#5ff0b2]' : 'border-white/10 bg-white/10 text-white/60'}`}>
      {children}
    </span>
  );
}

const referrals = [
  { id: '1', initials: 'AM', name: 'Amara M.', joined: 'Aug 24, 2026', status: 'Active', reward: '+250 FCX' },
  { id: '2', initials: 'KO', name: 'Kelechi O.', joined: 'Aug 20, 2026', status: 'Joined', reward: 'Pending' },
];

export function Current() {
  return (
    <main className="min-h-screen space-y-6 bg-[#070A10] px-4 py-6">
      <header className="flex items-center gap-4">
        <button className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div>
          <h1 className="text-xl font-bold tracking-tight">Referrals</h1>
          <p className="text-sm text-[#A1A8B3]">Build your network, earn passively</p>
        </div>
      </header>

      <section className="relative overflow-hidden rounded-[24px] bg-gradient-to-br from-[#00a26b] to-[#00C781] p-6 shadow-xl shadow-[#00C781]/20">
        <div className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-white/20 blur-3xl" />
        <div className="relative z-10 mb-6 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-white/30 bg-white/20">
            <Gift className="h-8 w-8" />
          </div>
          <h2 className="text-2xl font-extrabold tracking-tight">Invite &amp; Earn</h2>
          <p className="mt-1 font-medium text-white/90">Earn <b>250 FCX</b> after each friend earns</p>
        </div>
        <div className="rounded-[20px] border border-white/20 bg-black/20 p-5">
          <p className="mb-2 text-center text-xs font-bold uppercase tracking-widest text-white/70">Your Telegram Invite ID</p>
          <div className="mb-4 flex items-center justify-between rounded-xl border border-white/10 bg-black/30 p-4">
            <span className="font-mono text-xl font-bold tracking-wider">ref_83920471</span>
            <button className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10"><Copy className="h-5 w-5" /></button>
          </div>
          <button className="flex w-full items-center justify-center gap-2 rounded-xl bg-white py-4 text-lg font-bold text-[#00a26b] shadow-lg">
            <Share2 className="h-5 w-5" /> Share Invite Link
          </button>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3">
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#00C781]/10 text-[#00C781]"><Users className="h-5 w-5" /></div>
          <div><p className="text-2xl font-bold">12</p><p className="text-xs font-medium text-[#A1A8B3]">Total Referrals</p></div>
        </Card>
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FFC107]/10 text-[#FFC107]"><Check className="h-5 w-5" /></div>
          <div><p className="text-2xl font-bold">8</p><p className="text-xs font-medium text-[#A1A8B3]">Active Referrals</p></div>
        </Card>
        <Card className="col-span-2 flex items-center gap-4 p-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#2196F3]/10 text-[#2196F3]"><Award className="h-5 w-5" /></div>
          <div><p className="text-2xl font-bold">2,000 FCX</p><p className="text-xs font-medium text-[#A1A8B3]">Earned from referrals</p></div>
        </Card>
      </div>

      <section>
        <h3 className="mb-4 text-lg font-bold">Your Network</h3>
        <div className="space-y-3">
          {referrals.map((ref) => (
            <Card key={ref.id} className="flex items-center gap-4 px-4 py-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-[#229ED9] to-[#4F7CFF] text-lg font-bold">{ref.initials}</div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-bold">{ref.name}</p>
                <p className="mt-0.5 text-xs text-[#A1A8B3]">Joined {ref.joined}</p>
              </div>
              <div className="text-right">
                <p className={`font-extrabold ${ref.status === 'Active' ? 'text-[#5ff0b2]' : 'text-[#A1A8B3]'}`}>{ref.reward}</p>
                <Badge success={ref.status === 'Active'}>{ref.status}</Badge>
              </div>
            </Card>
          ))}
        </div>
      </section>
    </main>
  );
}