import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Menu, X, RefreshCw, Clock, Users, CheckCircle2,
  ChevronRight, TrendingUp, Flame, Crown, Zap
} from 'lucide-react';

/* ─── Data ─────────────────────────────────────── */

const NAV_ITEMS = [
  { id: 'tasks',   emoji: '📋', label: 'Tasks',        desc: 'Sponsored actions',    gradient: 'from-blue-600 to-cyan-500',     badge: null,          stat: '12 active'  },
  { id: 'surveys', emoji: '📊', label: 'Surveys',      desc: 'Share opinions',        gradient: 'from-violet-600 to-purple-500', badge: null,          stat: '5 new'      },
  { id: 'games',   emoji: '🎮', label: 'Games',        desc: 'Play to earn',          gradient: 'from-green-600 to-emerald-400', badge: 'NEW',         stat: 'Unlocked'   },
  { id: 'offers',  emoji: '🎁', label: 'Offerwalls',   desc: 'Premium campaigns',     gradient: 'from-orange-500 to-amber-400',  badge: null,          stat: '8 offers'   },
  { id: 'links',   emoji: '🔗', label: 'Shortlinks',   desc: 'Visit & earn fast',     gradient: 'from-pink-600 to-rose-400',     badge: null,          stat: '24 links'   },
  { id: 'clicks',  emoji: '🖱', label: 'Paid Clicks',  desc: 'Browse sponsored ads',  gradient: 'from-teal-600 to-cyan-400',     badge: null,          stat: '19 ads'     },
  { id: 'streak',  emoji: '🔥', label: 'Daily Streak', desc: 'Claim streak bonus',    gradient: 'from-red-600 to-orange-400',    badge: 'Day 7',       stat: '+2,000 FCX' },
  { id: 'crown',   emoji: '👑', label: 'Hourly Crown', desc: 'Top earner bonus',      gradient: 'from-yellow-600 to-amber-300',  badge: 'SOON',        stat: 'Coming soon'},
];

const FEATURED_TASKS = [
  { id: 't1', title: 'Join Telegram',      reward: '500',   time: '2 min', diff: 'Easy',   gradient: 'from-blue-600 to-cyan-500'    },
  { id: 't2', title: 'Follow on Twitter',  reward: '750',   time: '3 min', diff: 'Easy',   gradient: 'from-violet-600 to-purple-500'},
  { id: 't3', title: 'Watch Promo Video',  reward: '1,200', time: '5 min', diff: 'Medium', gradient: 'from-pink-600 to-rose-400'    },
];

const FEATURED_SURVEYS = [
  { id: 's1', title: 'Premium Lifestyle Survey', reward: '8,500',  time: '20 min', diff: 'Medium' },
  { id: 's2', title: 'Brand Campaign Survey',    reward: '12,000', time: '30 min', diff: 'Hard'   },
];

const FEATURED_OFFERS = [
  { id: 'o1', title: 'App Install & Review', reward: '5,000', platform: 'iOS / Android', gradient: 'from-orange-500 to-amber-400' },
  { id: 'o2', title: 'Casino Sign-up Bonus', reward: '9,800', platform: 'Web',           gradient: 'from-red-600 to-orange-400'   },
];

/* ─── Helpers ───────────────────────────────────── */

const diffColor: Record<string, string> = {
  Easy:   'text-emerald-400 bg-emerald-500/10',
  Medium: 'text-amber-400 bg-amber-500/10',
  Hard:   'text-rose-400 bg-rose-500/10',
};

function FCXBadge({ amount }: { amount: string }) {
  return (
    <div className="flex items-center gap-1 bg-amber-500/15 border border-amber-500/25 rounded-lg px-2 py-1 flex-shrink-0">
      <span className="text-[11px]">🪙</span>
      <span className="text-[11px] font-extrabold text-amber-400">+{amount}</span>
    </div>
  );
}

function SectionHeader({ icon, label, onViewAll }: { icon: string; label: string; onViewAll?: () => void }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <div className="flex items-center gap-2">
        <span className="text-base">{icon}</span>
        <h2 className="text-sm font-bold text-white">{label}</h2>
      </div>
      {onViewAll && (
        <button onClick={onViewAll} className="flex items-center gap-1 text-xs text-[#229ED9] font-semibold">
          View All <ChevronRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

/* ─── Sidebar ───────────────────────────────────── */

function Sidebar({ open, onClose, onSelect }: { open: boolean; onClose: () => void; onSelect: (id: string) => void }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
          />

          {/* Drawer */}
          <motion.div
            key="drawer"
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            className="fixed top-0 left-0 h-full w-[300px] z-50 flex flex-col"
            style={{ background: 'linear-gradient(160deg, #12192b 0%, #0c1220 60%, #090B12 100%)', borderRight: '1px solid rgba(255,255,255,0.07)' }}
          >
            {/* Drawer header */}
            <div className="px-5 pt-6 pb-4 flex items-center justify-between border-b border-white/[0.07]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#229ED9] to-[#4F7CFF] flex items-center justify-center text-lg font-bold text-white">
                  U
                </div>
                <div>
                  <p className="text-sm font-bold text-white">@username</p>
                  <p className="text-[11px] text-[#A1A8B3]">24,650 FCX earned</p>
                </div>
              </div>
              <button onClick={onClose} className="w-8 h-8 rounded-full bg-white/5 border border-white/10 flex items-center justify-center">
                <X className="w-4 h-4 text-white/60" />
              </button>
            </div>

            {/* Lifetime stats strip */}
            <div className="mx-4 mt-4 mb-2 rounded-xl bg-white/[0.04] border border-white/[0.07] p-3 flex items-center justify-between">
              <div className="text-center flex-1">
                <p className="text-xs font-extrabold text-white">24,650</p>
                <p className="text-[9px] text-[#A1A8B3] mt-0.5">FCX Total</p>
              </div>
              <div className="w-px h-6 bg-white/10" />
              <div className="text-center flex-1">
                <p className="text-xs font-extrabold text-amber-400">7</p>
                <p className="text-[9px] text-[#A1A8B3] mt-0.5">Day Streak</p>
              </div>
              <div className="w-px h-6 bg-white/10" />
              <div className="text-center flex-1">
                <p className="text-xs font-extrabold text-emerald-400">38</p>
                <p className="text-[9px] text-[#A1A8B3] mt-0.5">Completed</p>
              </div>
            </div>

            {/* Nav label */}
            <p className="px-5 pt-3 pb-2 text-[10px] font-bold text-[#A1A8B3] uppercase tracking-widest">Earning Features</p>

            {/* Nav list */}
            <div className="flex-1 overflow-y-auto px-3 space-y-1 pb-6" style={{ scrollbarWidth: 'none' }}>
              {NAV_ITEMS.map((item, i) => {
                const isComingSoon = item.badge === 'SOON';
                return (
                  <motion.button
                    key={item.id}
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.06 + i * 0.04 }}
                    onClick={() => { if (!isComingSoon) { onSelect(item.id); onClose(); } }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all ${isComingSoon ? 'opacity-50' : 'hover:bg-white/5 active:scale-[0.98]'}`}
                  >
                    {/* Gradient icon */}
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-base bg-gradient-to-br ${item.gradient} flex-shrink-0`}>
                      {item.emoji}
                    </div>
                    {/* Text */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-bold text-white leading-none">{item.label}</p>
                        {item.badge && item.badge !== 'SOON' && (
                          <span className={`text-[8px] font-extrabold px-1.5 py-0.5 rounded-full leading-none ${item.badge === 'NEW' ? 'bg-emerald-500 text-white' : 'bg-amber-500/20 text-amber-400'}`}>
                            {item.badge}
                          </span>
                        )}
                        {isComingSoon && (
                          <span className="text-[8px] font-bold text-[#A1A8B3] bg-white/8 px-1.5 py-0.5 rounded-full">SOON</span>
                        )}
                      </div>
                      <p className="text-[10px] text-[#A1A8B3] mt-0.5">{item.desc}</p>
                    </div>
                    {/* Stat / arrow */}
                    <div className="flex-shrink-0 text-right">
                      {isComingSoon
                        ? null
                        : <p className="text-[10px] text-[#229ED9] font-semibold">{item.stat}</p>
                      }
                    </div>
                    {!isComingSoon && <ChevronRight className="w-3.5 h-3.5 text-white/20 flex-shrink-0" />}
                  </motion.button>
                );
              })}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

/* ─── Main Component ────────────────────────────── */

export function SidebarHub() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [, setActiveSection] = useState<string | null>(null);
  const [claimedStreak, setClaimedStreak] = useState(false);

  return (
    <div className="min-h-screen bg-[#090B12] font-['Manrope'] text-white overflow-x-hidden pb-28 relative">
      {/* Sidebar */}
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onSelect={(id) => setActiveSection(id)}
      />

      {/* ── Header ── */}
      <div className="px-4 pt-5 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <motion.button
            whileTap={{ scale: 0.92 }}
            onClick={() => setSidebarOpen(true)}
            className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center"
          >
            <Menu className="w-5 h-5 text-white" />
          </motion.button>
          <div>
            <h1 className="text-xl font-extrabold text-white tracking-tight leading-none">Earn</h1>
            <p className="text-[11px] text-[#A1A8B3] mt-0.5">Your earning hub</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Today's earnings pill */}
          <div className="flex items-center gap-1.5 bg-[#229ED9]/10 border border-[#229ED9]/25 rounded-full px-3 py-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-[#229ED9]" />
            <span className="text-xs font-bold text-[#229ED9]">+1,250 today</span>
          </div>
          <button className="w-9 h-9 rounded-full bg-white/5 border border-white/10 flex items-center justify-center">
            <RefreshCw className="w-4 h-4 text-white/60" />
          </button>
        </div>
      </div>

      <div className="px-4 space-y-6">

        {/* ── Daily Streak Banner ── */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="relative rounded-2xl overflow-hidden border border-orange-500/25"
          style={{ background: 'linear-gradient(135deg, rgba(220,60,20,0.18) 0%, rgba(251,100,20,0.10) 60%, rgba(9,11,18,0) 100%)' }}
        >
          <div className="absolute right-0 top-0 w-32 h-32 rounded-full bg-orange-500/10 blur-2xl pointer-events-none" />
          <div className="relative p-4 flex items-center gap-4">
            <div className="w-12 h-12 rounded-[14px] flex items-center justify-center text-2xl bg-gradient-to-br from-red-600 to-orange-400 flex-shrink-0">
              🔥
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-0.5">
                <p className="text-sm font-extrabold text-white">Day 7 Streak!</p>
                <span className="text-[9px] font-bold bg-orange-500/20 text-orange-400 px-2 py-0.5 rounded-full border border-orange-500/25">MILESTONE</span>
              </div>
              <p className="text-[11px] text-[#A1A8B3]">Claim your 7-day bonus reward now</p>
            </div>
            <motion.button
              whileTap={{ scale: 0.94 }}
              onClick={() => setClaimedStreak(true)}
              className={`flex-shrink-0 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                claimedStreak
                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                  : 'bg-gradient-to-r from-orange-500 to-red-500 text-white shadow-lg shadow-orange-500/20'
              }`}
            >
              {claimedStreak ? '✓ Claimed' : '+2,000 FCX'}
            </motion.button>
          </div>
        </motion.div>

        {/* ── Earning Categories Quick-Access ── */}
        <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
          <SectionHeader icon="⚡" label="Earning Features" onViewAll={() => setSidebarOpen(true)} />
          <div className="grid grid-cols-4 gap-2.5">
            {NAV_ITEMS.slice(0, 8).map((item, i) => {
              const isComingSoon = item.badge === 'SOON';
              return (
                <motion.button
                  key={item.id}
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: isComingSoon ? 0.45 : 1, scale: 1 }}
                  transition={{ delay: 0.12 + i * 0.035 }}
                  whileTap={!isComingSoon ? { scale: 0.92 } : {}}
                  className="flex flex-col items-center gap-1.5 py-3 px-1 rounded-2xl bg-white/[0.04] border border-white/[0.07] relative"
                >
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg bg-gradient-to-br ${item.gradient}`}>
                    {item.emoji}
                  </div>
                  <span className="text-[10px] font-bold text-white/80 text-center leading-tight">{item.label}</span>
                  {item.badge === 'NEW' && (
                    <span className="absolute -top-1 -right-1 bg-emerald-500 text-white text-[7px] px-1.5 py-0.5 rounded-full font-extrabold leading-none">NEW</span>
                  )}
                  {item.badge === 'Day 7' && (
                    <span className="absolute -top-1 -right-1 bg-orange-500 text-white text-[7px] px-1.5 py-0.5 rounded-full font-extrabold leading-none">🔥7</span>
                  )}
                </motion.button>
              );
            })}
          </div>
        </motion.section>

        {/* ── Featured Tasks ── */}
        <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.18 }}>
          <SectionHeader icon="📋" label="Top Tasks" onViewAll={() => {}} />
          <div className="flex gap-3 overflow-x-auto pb-1 -mx-4 px-4" style={{ scrollbarWidth: 'none' }}>
            {FEATURED_TASKS.map((t, i) => (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2 + i * 0.06 }}
                className="flex-shrink-0 w-44 rounded-2xl bg-white/[0.04] border border-white/[0.08] p-3.5"
              >
                <div className={`w-10 h-10 rounded-[12px] flex items-center justify-center text-lg mb-3 bg-gradient-to-br ${t.gradient}`}>
                  📋
                </div>
                <p className="text-xs font-bold text-white leading-snug mb-2">{t.title}</p>
                <div className="flex items-center gap-1.5 mb-3">
                  <span className="text-[9px] text-[#A1A8B3] flex items-center gap-0.5"><Clock className="w-2.5 h-2.5" />{t.time}</span>
                  <span className="text-[#A1A8B3]/30 text-[9px]">·</span>
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${diffColor[t.diff]}`}>{t.diff}</span>
                </div>
                <div className="flex items-center justify-between">
                  <FCXBadge amount={t.reward} />
                  <button className="w-7 h-7 rounded-full bg-[#229ED9]/15 border border-[#229ED9]/25 flex items-center justify-center">
                    <ChevronRight className="w-3.5 h-3.5 text-[#229ED9]" />
                  </button>
                </div>
              </motion.div>
            ))}
          </div>
        </motion.section>

        {/* ── Featured Surveys ── */}
        <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.24 }}>
          <SectionHeader icon="📊" label="Hot Surveys" onViewAll={() => {}} />
          <div className="space-y-2.5">
            {FEATURED_SURVEYS.map((s, i) => (
              <motion.div
                key={s.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.26 + i * 0.06 }}
                className="flex items-center gap-3 rounded-2xl bg-white/[0.04] border border-white/[0.08] p-3.5"
              >
                <div className="w-11 h-11 rounded-[14px] flex items-center justify-center text-lg bg-gradient-to-br from-violet-600 to-purple-500 flex-shrink-0">
                  📊
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-white leading-tight truncate">{s.title}</p>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-[10px] text-[#A1A8B3] flex items-center gap-1"><Clock className="w-3 h-3" />{s.time}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${diffColor[s.diff]}`}>{s.diff}</span>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <FCXBadge amount={s.reward} />
                  <button className="text-[10px] text-[#229ED9] font-semibold">Start →</button>
                </div>
              </motion.div>
            ))}
          </div>
        </motion.section>

        {/* ── Featured Offers ── */}
        <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
          <SectionHeader icon="🎁" label="Best Offers" onViewAll={() => {}} />
          <div className="flex gap-3 overflow-x-auto pb-1 -mx-4 px-4" style={{ scrollbarWidth: 'none' }}>
            {FEATURED_OFFERS.map((o, i) => (
              <motion.div
                key={o.id}
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.32 + i * 0.07 }}
                className="flex-shrink-0 w-52 rounded-2xl overflow-hidden border border-white/[0.08] relative"
              >
                <div className={`h-20 bg-gradient-to-br ${o.gradient} flex items-end p-3`}>
                  <span className="text-3xl">🎁</span>
                </div>
                <div className="bg-white/[0.04] p-3">
                  <p className="text-xs font-bold text-white leading-snug mb-1">{o.title}</p>
                  <p className="text-[10px] text-[#A1A8B3] mb-2">{o.platform}</p>
                  <div className="flex items-center justify-between">
                    <FCXBadge amount={o.reward} />
                    <button className="text-[10px] font-bold text-[#229ED9]">Claim →</button>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </motion.section>

        {/* ── Shortlinks quick row ── */}
        <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.34 }}>
          <SectionHeader icon="🔗" label="Quick Shortlinks" onViewAll={() => {}} />
          <div className="rounded-2xl bg-white/[0.04] border border-white/[0.08] divide-y divide-white/[0.06]">
            {[
              { title: 'TechNews Daily', reward: '80', time: '10 sec' },
              { title: 'CryptoUpdate Blog', reward: '120', time: '15 sec' },
              { title: 'Web3 Magazine', reward: '100', time: '12 sec' },
            ].map((link, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-pink-600 to-rose-400 flex items-center justify-center text-sm flex-shrink-0">
                  🔗
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-white truncate">{link.title}</p>
                  <p className="text-[10px] text-[#A1A8B3]">{link.time} visit</p>
                </div>
                <FCXBadge amount={link.reward} />
                <ChevronRight className="w-3.5 h-3.5 text-white/20 flex-shrink-0" />
              </div>
            ))}
          </div>
        </motion.section>

      </div>
    </div>
  );
}
