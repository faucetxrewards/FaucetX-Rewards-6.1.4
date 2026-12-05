import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { RefreshCw, ArrowLeft, Clock, Users, CheckCircle2, ExternalLink, Star, Lock } from 'lucide-react';

const CATEGORIES = [
  { id: 'tasks',   emoji: '📋', label: 'Tasks',        desc: 'Complete actions',    gradient: 'from-blue-600 to-cyan-500',     status: 'available' },
  { id: 'surveys', emoji: '📊', label: 'Surveys',      desc: 'Share your opinion',  gradient: 'from-violet-600 to-purple-500', status: 'available' },
  { id: 'games',   emoji: '🎮', label: 'Games',        desc: 'Play to earn',        gradient: 'from-green-600 to-emerald-400', status: 'new' },
  { id: 'offers',  emoji: '🎁', label: 'Offerwalls',   desc: 'Premium offers',      gradient: 'from-orange-500 to-amber-400',  status: 'available' },
  { id: 'links',   emoji: '🔗', label: 'Shortlinks',   desc: 'Quick visits',        gradient: 'from-pink-600 to-rose-400',     status: 'available' },
  { id: 'clicks',  emoji: '🖱', label: 'Paid Clicks',  desc: 'Browse & earn',       gradient: 'from-teal-600 to-cyan-400',     status: 'available' },
  { id: 'streak',  emoji: '🔥', label: 'Daily Streak', desc: 'Streak rewards',      gradient: 'from-red-600 to-orange-400',    status: 'available' },
  { id: 'crown',   emoji: '👑', label: 'Hourly Crown', desc: 'Top earner',          gradient: 'from-yellow-600 to-amber-300',  status: 'coming_soon' },
];

const FEATURED = [
  { id: 'f1', cat: 'Surveys',    icon: '📊', title: 'Premium Survey — Lifestyle', reward: '8,500', time: '20 min', diff: 'Medium' },
  { id: 'f2', cat: 'Offerwalls', icon: '🎁', title: 'App Install & Review',       reward: '5,000', time: '10 min', diff: 'Easy' },
  { id: 'f3', cat: 'Surveys',    icon: '📊', title: 'Brand Campaign Survey',      reward: '12,000', time: '30 min', diff: 'Hard' },
];

const TASKS = [
  { id: 't1', type: 'join',      title: 'Join Telegram Channel', desc: 'Join our official Telegram community channel for updates and rewards.', reward: '500',   time: '2 min',  diff: 'Easy',   count: 1234, completed: false },
  { id: 't2', type: 'follow',    title: 'Follow on Twitter',      desc: 'Follow our official Twitter account and stay up to date.',             reward: '750',   time: '3 min',  diff: 'Easy',   count: 876,  completed: true  },
  { id: 't3', type: 'visit',     title: 'Watch Promo Video',      desc: 'Watch our 60-second promotional video to the end.',                    reward: '1,200', time: '5 min',  diff: 'Medium', count: 432,  completed: false },
  { id: 't4', type: 'subscribe', title: 'Write a Review',         desc: 'Leave a 5-star review on the App Store or Google Play.',               reward: '3,500', time: '15 min', diff: 'Hard',   count: 89,   completed: false },
];

const diffColor: Record<string, string> = {
  Easy:   'text-emerald-400 bg-emerald-500/10',
  Medium: 'text-amber-400 bg-amber-500/10',
  Hard:   'text-rose-400 bg-rose-500/10',
};

const taskGradient: Record<string, string> = {
  join:      'from-blue-600 to-cyan-500',
  follow:    'from-violet-600 to-purple-500',
  visit:     'from-pink-600 to-rose-400',
  subscribe: 'from-orange-500 to-amber-400',
};

export function HubGrid() {
  const [completing, setCompleting] = useState<string | null>(null);
  const [completed, setCompleted] = useState<Set<string>>(new Set(['t2']));

  function handleComplete(id: string) {
    if (completed.has(id) || completing) return;
    setCompleting(id);
    setTimeout(() => {
      setCompleted(prev => new Set([...prev, id]));
      setCompleting(null);
    }, 1400);
  }

  return (
    <div className="min-h-screen bg-[#090B12] font-['Manrope'] text-white overflow-x-hidden pb-28">
      {/* Header */}
      <div className="px-4 pt-5 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all">
            <ArrowLeft className="w-5 h-5 text-white" />
          </button>
          <div>
            <h1 className="text-xl font-extrabold text-white tracking-tight leading-none">Earn</h1>
            <p className="text-xs text-[#A1A8B3] mt-0.5">Your earning hub</p>
          </div>
        </div>
        <button className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all">
          <RefreshCw className="w-4 h-4 text-white/70" />
        </button>
      </div>

      <div className="px-4 space-y-6">
        {/* Category Grid 4×2 */}
        <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-white/90">Earning Categories</h2>
          </div>
          <div className="grid grid-cols-4 gap-2.5">
            {CATEGORIES.map((cat, i) => {
              const isComingSoon = cat.status === 'coming_soon';
              return (
                <motion.button
                  key={cat.id}
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.08 + i * 0.04 }}
                  whileTap={!isComingSoon ? { scale: 0.93 } : {}}
                  className={`relative aspect-square rounded-2xl overflow-hidden flex flex-col items-center justify-center gap-1 p-2 bg-gradient-to-br ${cat.gradient} ${isComingSoon ? 'opacity-50' : ''}`}
                  style={{ backgroundImage: undefined }}
                >
                  {/* Gradient overlay for depth */}
                  <div className={`absolute inset-0 bg-gradient-to-br ${cat.gradient} opacity-90`} />
                  <div className="absolute inset-0 bg-black/20" />

                  {/* Status badge */}
                  {cat.status === 'new' && (
                    <span className="absolute top-1.5 right-1.5 bg-emerald-500 text-white text-[8px] px-1.5 py-0.5 rounded-full font-extrabold z-10 leading-none">NEW</span>
                  )}
                  {cat.status === 'coming_soon' && (
                    <span className="absolute top-1 right-1 z-10">
                      <Lock className="w-3 h-3 text-white/50" />
                    </span>
                  )}

                  <div className="relative z-10 flex flex-col items-center gap-1">
                    <div className="w-9 h-9 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center text-lg leading-none">
                      {cat.emoji}
                    </div>
                    <span className="text-[10px] font-bold text-white text-center leading-tight px-0.5" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.5)' }}>
                      {cat.label}
                    </span>
                  </div>
                </motion.button>
              );
            })}
          </div>
        </motion.section>

        {/* Featured Opportunities */}
        <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.18 }}>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-white/90">Featured Opportunities</h2>
            <button className="text-xs text-[#229ED9] font-semibold">See All</button>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1 -mx-4 px-4" style={{ scrollbarWidth: 'none' }}>
            {FEATURED.map((f, i) => (
              <motion.div
                key={f.id}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.22 + i * 0.07 }}
                className="flex-shrink-0 w-52 rounded-2xl bg-gradient-to-br from-[#1a2a44] to-[#0f1829] border border-[#229ED9]/20 p-4"
              >
                <div className="flex items-center gap-1.5 mb-2">
                  <span className="text-sm">{f.icon}</span>
                  <span className="text-[10px] font-bold text-[#229ED9] uppercase tracking-wide">{f.cat}</span>
                </div>
                <p className="text-sm font-bold text-white leading-snug mb-3">{f.title}</p>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 bg-amber-500/15 border border-amber-500/25 rounded-lg px-2 py-1">
                    <span className="text-xs">🪙</span>
                    <span className="text-xs font-extrabold text-amber-400">+{f.reward}</span>
                  </div>
                  <span className="text-[10px] text-[#A1A8B3] flex items-center gap-1">
                    <Clock className="w-3 h-3" /> {f.time}
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${diffColor[f.diff]}`}>{f.diff}</span>
                </div>
              </motion.div>
            ))}
          </div>
        </motion.section>

        {/* Latest Tasks */}
        <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.28 }}>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-white/90">Latest Tasks</h2>
            <span className="text-[10px] text-[#A1A8B3] bg-white/5 border border-white/10 px-2 py-1 rounded-full font-medium">{TASKS.length} available</span>
          </div>
          <div className="space-y-3">
            {TASKS.map((task, i) => {
              const isCompleted = completed.has(task.id);
              const isCompleting = completing === task.id;
              return (
                <motion.div
                  key={task.id}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.3 + i * 0.05 }}
                  className={`rounded-2xl border p-4 relative overflow-hidden ${
                    isCompleted
                      ? 'bg-emerald-500/5 border-emerald-500/20'
                      : 'bg-[rgba(255,255,255,0.04)] border-white/[0.08]'
                  }`}
                >
                  {isCompleted && <div className="absolute inset-0 bg-emerald-500/3" />}
                  <div className="relative flex items-start gap-3">
                    {/* Icon */}
                    <div className={`w-12 h-12 rounded-[14px] flex items-center justify-center flex-shrink-0 bg-gradient-to-br ${taskGradient[task.type]} ${isCompleted ? 'opacity-50 grayscale' : ''}`}>
                      {isCompleted
                        ? <CheckCircle2 className="w-6 h-6 text-white" />
                        : <ExternalLink className="w-5 h-5 text-white" />}
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <h3 className="text-sm font-bold text-white leading-tight">{task.title}</h3>
                        <div className="flex-shrink-0 flex items-center gap-1 bg-amber-500/15 border border-amber-500/25 rounded-lg px-2 py-1">
                          <span className="text-[11px]">🪙</span>
                          <span className="text-[11px] font-extrabold text-amber-400">+{task.reward}</span>
                        </div>
                      </div>
                      <p className="text-xs text-[#A1A8B3] line-clamp-2 mb-2 leading-relaxed">{task.desc}</p>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] text-[#A1A8B3] flex items-center gap-1">
                          <Clock className="w-3 h-3" />{task.time}
                        </span>
                        <span className="text-[#A1A8B3]/40 text-[10px]">•</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${diffColor[task.diff]}`}>{task.diff}</span>
                        <span className="text-[#A1A8B3]/40 text-[10px]">•</span>
                        <span className="text-[10px] text-[#A1A8B3] flex items-center gap-1">
                          <Users className="w-3 h-3" />{task.count.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* CTA Button */}
                  <motion.button
                    onClick={() => handleComplete(task.id)}
                    disabled={isCompleted || !!isCompleting}
                    whileTap={!isCompleted ? { scale: 0.97 } : {}}
                    className={`relative w-full mt-3 py-3 rounded-xl text-sm font-bold transition-all ${
                      isCompleted
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                        : isCompleting
                        ? 'opacity-60 bg-gradient-to-r from-[#229ED9] to-[#4F7CFF] text-white'
                        : 'bg-gradient-to-r from-[#229ED9] to-[#4F7CFF] text-white shadow-lg shadow-[#229ED9]/20'
                    }`}
                  >
                    <AnimatePresence mode="wait">
                      {isCompleted ? (
                        <motion.span key="done" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center justify-center gap-2">
                          <CheckCircle2 className="w-4 h-4" /> Completed
                        </motion.span>
                      ) : isCompleting ? (
                        <motion.span key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center justify-center gap-2">
                          <RefreshCw className="w-4 h-4 animate-spin" /> Verifying...
                        </motion.span>
                      ) : (
                        <motion.span key="start" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                          {task.type === 'visit' ? 'Visit & Complete' : 'Start Task'}
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </motion.button>
                </motion.div>
              );
            })}
          </div>
        </motion.section>
      </div>
    </div>
  );
}
