import './_group.css';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  Check,
  ChevronRight,
  CircleDollarSign,
  Copy,
  Gift,
  Link2,
  Share2,
  Sparkles,
  Users,
  WalletCards,
} from 'lucide-react';

const members = [
  { id: '1', initials: 'AM', name: 'Amara M.', joined: 'Aug 24, 2026', status: 'Active', reward: '+250 FCX', tone: 'from-[#2c9cda] to-[#5269ff]' },
  { id: '2', initials: 'KO', name: 'Kelechi O.', joined: 'Aug 20, 2026', status: 'Joined', reward: 'Pending', tone: 'from-[#d49c3b] to-[#f1c86b]' },
  { id: '3', initials: 'NS', name: 'Nadia S.', joined: 'Aug 12, 2026', status: 'Active', reward: '+250 FCX', tone: 'from-[#00a877] to-[#57d6ae]' },
];

const earnings = [
  { id: '1', title: 'Amara M. completed first earn', date: 'Aug 25, 2026', amount: '+250 FCX', icon: Check, color: 'text-[#50deb0]', background: 'bg-[#00c781]/12' },
  { id: '2', title: 'Nadia S. completed first earn', date: 'Aug 18, 2026', amount: '+250 FCX', icon: Check, color: 'text-[#50deb0]', background: 'bg-[#00c781]/12' },
  { id: '3', title: 'Referral reward milestone', date: 'Aug 04, 2026', amount: '+1,500 FCX', icon: Award, color: 'text-[#f4c968]', background: 'bg-[#f2b94b]/12' },
];

export function Premium() {
  return (
    <main className="min-h-screen overflow-hidden bg-[#070d1b] text-[#f5f7fb]">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_18%_0%,rgba(38,105,177,0.18),transparent_31%),radial-gradient(circle_at_90%_24%,rgba(0,199,129,0.12),transparent_24%),linear-gradient(115deg,transparent_0%,rgba(255,255,255,0.018)_49%,transparent_50%)]" />
      <div className="relative mx-auto w-full max-w-[1180px] px-4 py-5 sm:px-7 sm:py-8 lg:px-10">
        <motion.header
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className="flex items-center justify-between"
        >
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              aria-label="Go back"
              onClick={() => {}}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.045] text-white transition-colors hover:bg-white/[0.09]"
            >
              <ArrowLeft className="h-[18px] w-[18px]" />
            </button>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-[#6f7d95]">FaucetX Rewards</p>
              <h1 className="mt-0.5 text-[21px] font-extrabold tracking-[-0.04em] text-white sm:text-2xl">Referrals</h1>
            </div>
          </div>
          <div className="hidden items-center gap-2 rounded-full border border-[#e8b95e]/20 bg-[#e8b95e]/[0.07] px-3 py-2 text-[11px] font-bold text-[#efc76e] sm:flex">
            <WalletCards className="h-3.5 w-3.5" />
            FCX wallet
          </div>
        </motion.header>

        <div className="mt-7 grid gap-5 lg:mt-10 lg:grid-cols-[1.35fr_0.65fr]">
          <motion.section
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.08 }}
            className="relative isolate overflow-hidden rounded-[30px] border border-[#67e5ba]/20 bg-[linear-gradient(136deg,#0a7f69_0%,#08765f_34%,#0c3f57_100%)] px-5 pb-5 pt-6 shadow-[0_24px_70px_rgba(0,199,129,0.16)] sm:px-8 sm:pb-8 sm:pt-8"
          >
            <div className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full bg-[#f2c766]/20 blur-[2px]" />
            <div className="pointer-events-none absolute -bottom-28 left-[35%] h-72 w-72 rounded-full bg-[#229ed9]/25 blur-3xl" />
            <div className="pointer-events-none absolute inset-0 opacity-30 [background-image:linear-gradient(rgba(255,255,255,0.12)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.12)_1px,transparent_1px)] [background-size:34px_34px] [mask-image:linear-gradient(to_bottom,black,transparent_78%)]" />

            <div className="relative z-10 flex items-start justify-between">
              <div className="max-w-[430px]">
                <div className="mb-5 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-[#b8f5df]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#f3c966] shadow-[0_0_14px_rgba(243,201,102,0.9)]" />
                  Network rewards
                </div>
                <h2 className="max-w-[410px] text-[clamp(2rem,6vw,3.8rem)] font-extrabold leading-[0.95] tracking-[-0.065em] text-white">
                  Your network
                  <span className="block text-[#f5cd70]">is working.</span>
                </h2>
                <p className="mt-4 max-w-[390px] text-sm leading-6 text-white/70 sm:text-[15px]">
                  Bring good people in. When they earn, your FCX balance moves with them.
                </p>
              </div>
              <div className="hidden h-16 w-16 rotate-6 items-center justify-center rounded-[20px] border border-white/25 bg-white/[0.12] text-[#ffe19a] shadow-[inset_0_1px_0_rgba(255,255,255,0.24)] sm:flex">
                <Gift className="h-8 w-8" strokeWidth={1.6} />
              </div>
            </div>

            <div className="relative z-10 mt-8 rounded-[22px] border border-white/[0.18] bg-[#062b39]/50 p-4 backdrop-blur-md sm:mt-10 sm:p-5">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/55">Reward per active invite</p>
                <Sparkles className="h-4 w-4 text-[#f4cc73]" />
              </div>
              <div className="mt-2 flex items-end justify-between gap-4">
                <div>
                  <span className="text-[clamp(2.6rem,8vw,4.15rem)] font-extrabold leading-none tracking-[-0.07em] text-white">250</span>
                  <span className="ml-2 text-base font-bold text-[#f5cf76] sm:text-lg">FCX</span>
                </div>
                <p className="mb-1 max-w-[130px] text-right text-[11px] font-medium leading-4 text-white/55">Paid when your invite completes their first earn</p>
              </div>
            </div>

            <div className="relative z-10 mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
              <div className="flex min-w-0 items-center gap-3 rounded-[17px] border border-white/[0.16] bg-black/20 px-4 py-3.5">
                <Link2 className="h-4 w-4 shrink-0 text-[#a9eee0]" />
                <span className="truncate font-mono text-sm font-semibold tracking-[0.04em] text-white/85">ref_83920471</span>
                <button
                  type="button"
                  aria-label="Copy invite ID"
                  onClick={() => {}}
                  className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.1] text-white transition-colors hover:bg-white/[0.18]"
                >
                  <Copy className="h-4 w-4" />
                </button>
              </div>
              <button
                type="button"
                aria-label="Share invite link"
                onClick={() => {}}
                className="flex items-center justify-center gap-2 rounded-[17px] bg-[#f6d27d] px-5 py-3.5 text-sm font-extrabold text-[#173a3b] shadow-[0_12px_24px_rgba(0,0,0,0.18)] transition-transform hover:-translate-y-0.5"
              >
                <Share2 className="h-[17px] w-[17px]" />
                Share invite
              </button>
            </div>
          </motion.section>

          <motion.aside
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.16 }}
            className="relative overflow-hidden rounded-[30px] border border-white/[0.09] bg-[#0d1627]/90 p-5 shadow-[0_22px_55px_rgba(0,0,0,0.2)] sm:p-6"
          >
            <div className="absolute -bottom-16 -right-14 h-44 w-44 rounded-full bg-[#2f76e8]/10 blur-3xl" />
            <div className="relative">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#72819a]">Referral balance</p>
                <CircleDollarSign className="h-[18px] w-[18px] text-[#f0c666]" />
              </div>
              <div className="mt-7 flex items-baseline gap-2">
                <span className="text-[clamp(2.8rem,7vw,4.25rem)] font-extrabold leading-none tracking-[-0.08em] text-[#f8fafc]">2,000</span>
                <span className="font-bold text-[#f0c666]">FCX</span>
              </div>
              <p className="mt-3 text-sm leading-5 text-[#8d9ab0]">Lifetime value from your growing network.</p>
              <div className="mt-8 h-px bg-white/[0.08]" />
              <div className="mt-5 flex items-center justify-between text-sm">
                <span className="text-[#8d9ab0]">Next milestone</span>
                <span className="font-bold text-[#e9eff8]">2,500 FCX</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: '80%' }}
                  transition={{ duration: 0.9, delay: 0.6, ease: 'easeOut' }}
                  className="h-full rounded-full bg-[linear-gradient(90deg,#229ed9,#5dd6ba,#f2c563)]"
                />
              </div>
              <div className="mt-2 flex justify-between text-[11px] font-medium text-[#66758e]">
                <span>2,000 FCX</span>
                <span>500 FCX to go</span>
              </div>
            </div>
          </motion.aside>
        </div>

        <motion.section
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.22 }}
          className="mt-5 grid gap-3 sm:grid-cols-[1fr_1fr_1.45fr]"
        >
          <div className="flex items-center gap-3 rounded-[22px] border border-white/[0.09] bg-[#0d1627]/85 p-4 sm:p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#229ed9]/12 text-[#5ebcf1]">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[27px] font-extrabold leading-none tracking-[-0.06em]">12</p>
              <p className="mt-1 text-[11px] font-semibold text-[#8090a8]">Total referrals</p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-[22px] border border-white/[0.09] bg-[#0d1627]/85 p-4 sm:p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#00c781]/12 text-[#57ddb2]">
              <Check className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[27px] font-extrabold leading-none tracking-[-0.06em]">8</p>
              <p className="mt-1 text-[11px] font-semibold text-[#8090a8]">Active referrals</p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-[22px] border border-[#eabe61]/20 bg-[linear-gradient(110deg,rgba(242,185,75,0.09),rgba(13,22,39,0.9))] p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#f2b94b]/12 text-[#f5ce75]">
                <Award className="h-5 w-5" />
              </div>
              <div>
                <p className="text-[27px] font-extrabold leading-none tracking-[-0.06em]">2,000 <span className="text-sm tracking-normal text-[#e9c66d]">FCX</span></p>
                <p className="mt-1 text-[11px] font-semibold text-[#a7926a]">Earned from referrals</p>
              </div>
            </div>
            <ArrowUpRight className="mr-1 h-5 w-5 text-[#f2c563]" />
          </div>
        </motion.section>

        <div className="mt-9 grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
          <motion.section
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.3 }}
          >
            <div className="mb-4 flex items-end justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#58708e]">People you invited</p>
                <h3 className="mt-1 text-xl font-extrabold tracking-[-0.04em]">Your network</h3>
              </div>
              <button type="button" aria-label="View all network members" onClick={() => {}} className="flex items-center gap-1 text-xs font-bold text-[#62bdf0] transition-colors hover:text-white">
                View all <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="overflow-hidden rounded-[24px] border border-white/[0.09] bg-[#0d1627]/80">
              {members.map((member, index) => (
                <div key={member.id} className={`flex items-center gap-3.5 px-4 py-4 sm:px-5 ${index !== members.length - 1 ? 'border-b border-white/[0.07]' : ''}`}>
                  <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[15px] bg-gradient-to-br ${member.tone} text-sm font-extrabold text-white shadow-lg shadow-black/10`}>
                    {member.initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-[#eaf0f8]">{member.name}</p>
                    <p className="mt-1 text-[11px] font-medium text-[#718098]">Joined {member.joined}</p>
                  </div>
                  <div className="text-right">
                    <p className={`text-sm font-extrabold ${member.status === 'Active' ? 'text-[#55dfb1]' : 'text-[#a6b0bf]'}`}>{member.reward}</p>
                    <span className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[9px] font-bold ${member.status === 'Active' ? 'border-[#00c781]/20 bg-[#00c781]/10 text-[#5de0b2]' : 'border-white/[0.1] bg-white/[0.06] text-[#929eb2]'}`}>
                      {member.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.38 }}
          >
            <div className="mb-4">
              <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#58708e]">Every reward, accounted for</p>
              <h3 className="mt-1 text-xl font-extrabold tracking-[-0.04em]">Earnings history</h3>
            </div>
            <div className="rounded-[24px] border border-white/[0.09] bg-[#0d1627]/80 p-2">
              {earnings.map((entry) => {
                const Icon = entry.icon;
                return (
                  <div key={entry.id} className="flex items-center gap-3 rounded-[18px] px-3 py-3.5 transition-colors hover:bg-white/[0.035]">
                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${entry.background} ${entry.color}`}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-[#dbe4f1]">{entry.title}</p>
                      <p className="mt-1 text-[10px] font-medium text-[#718098]">{entry.date}</p>
                    </div>
                    <p className={`shrink-0 text-xs font-extrabold ${entry.color}`}>{entry.amount}</p>
                  </div>
                );
              })}
              <div className="mx-3 mt-1 border-t border-white/[0.07] pt-3 pb-2">
                <button type="button" aria-label="View all earnings history" onClick={() => {}} className="flex w-full items-center justify-center gap-1 py-1 text-xs font-bold text-[#62bdf0] transition-colors hover:text-white">
                  View complete history <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </motion.section>
        </div>
      </div>
    </main>
  );
}