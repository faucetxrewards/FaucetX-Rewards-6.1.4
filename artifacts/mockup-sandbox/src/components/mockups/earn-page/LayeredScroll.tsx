import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { RefreshCw, ArrowLeft, Clock, Users, CheckCircle2, ExternalLink, ChevronRight, Bell } from 'lucide-react';

const CATEGORIES = [
  { id: 'tasks',   emoji: '📋', label: 'Tasks',        gradient: 'from-blue-600 to-cyan-500',     status: 'available' },
  { id: 'surveys', emoji: '📊', label: 'Surveys',      gradient: 'from-violet-600 to-purple-500', status: 'available' },
  { id: 'games',   emoji: '🎮', label: 'Games',        gradient: 'from-green-600 to-emerald-400', status: 'new' },
  { id: 'offers',  emoji: '🎁', label: 'Offerwalls',   gradient: 'from-orange-500 to-amber-400',  status: 'available' },
  { id: 'links',   emoji: '🔗', label: 'Shortlinks',   gradient: 'from-pink-600 to-rose-400',     status: 'available' },
  { id: 'clicks',  emoji: '🖱', label: 'Paid Clicks',  gradient: 'from-teal-600 to-cyan-400',     status: 'available' },
  { id: 'streak',  emoji: '🔥', label: 'Streak',       gradient: 'from-red-600 to-orange-400',    status: 'available' },
  { id: 'crown',   emoji: '👑', label: 'Crown',        gradient: 'from-yellow-600 to-amber-300',  status: 'coming_soon' },
];

const TASK_FILTERS = ['All', 'Visit', 'Join', 'Follow', 'Subscribe'];

const TASKS = [
  { id: 't1', type: 'join',      title: 'Join Telegram Channel', desc: 'Join our official community channel.',      reward: '500',   time: '2 min',  diff: 'Easy',   count: 1234, completed: false },
  { id: 't2', type: 'follow',    title: 'Follow on Twitter',      desc: 'Follow our official Twitter account.',      reward: '750',   time: '3 min',  diff: 'Easy',   count: 876,  completed: true  },
  { id: 't3', type: 'visit',     title: 'Watch Promo Video',      desc: 'Watch our 60-second promo video.',          reward: '1,200', time: '5 min',  diff: 'Medium', count: 432,  completed: false },
  { id: 't4', type: 'subscribe', title: 'Write a Review',         desc: 'Leave a 5-star review on the App Store.',   reward: '3,500', time: '15 min', diff: 'Hard',   count: 89,   completed: false },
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

function SkeletonPulse({ className, style }: { className: string; style?: React.CSSProperties }) {
  return <div className={`animate-pulse bg-white/5 rounded-2xl ${className}`} />;
}

export function LayeredScroll() {
  const [loading, setLoading] = useState(false);
  const [activeFilter, setActiveFilter] = useState('All');
  const [activeCat, setActiveCat] = useState('tasks');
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

  const filteredTasks = activeFilter === 'All'
    ? TASKS
    : TASKS.filter(t => t.type === activeFilter.toLowerCase());

  return (
    <div className="min-h-screen bg-[#090B12] font-['Manrope'] text-white overflow-x-hidden pb-28">
      {/* Header */}
      <div className="px-4 pt-5 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all">
            <ArrowLeft className="w-5 h-5 text-white" />
          </button>
          <div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight leading-none">Earn</h1>
            <p className="text-[11px] text-[#A1A8B3] mt-0.5">Complete tasks, grow your balance</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all relative">
            <Bell className="w-4 h-4 text-white/70" />
            <span className="absolute top-2 right-2 w-2 h-2 bg-[#229ED9] rounded-full border border-[#090B12]" />
          </button>
          <button className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all">
            <RefreshCw className="w-4 h-4 text-white/70" />
          </button>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {loading ? (
          <motion.div key="skeleton" initial={{ opacity: 1 }} exit={{ opacity: 0 }} className="px-4 space-y-5">
            {/* Category pills skeleton */}
            <div className="flex gap-2 overflow-hidden">
              {[72, 68, 76, 72, 80, 72].map((w, i) => (
                <SkeletonPulse key={i} className={`h-[72px] flex-shrink-0`} style={{ width: w }} />
              ))}
            </div>
            {/* Spotlight skeleton */}
            <SkeletonPulse className="h-40 w-full" />
            {/* Task skeletons */}
            {[1,2,3].map(i => <SkeletonPulse key={i} className="h-[130px] w-full" />)}
          </motion.div>
        ) : (
          <motion.div key="content" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }} className="space-y-5">

            {/* Category Horizontal Pills */}
            <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
              <div className="flex gap-2.5 overflow-x-auto pb-1 -mx-0 px-4" style={{ scrollbarWidth: 'none' }}>
                {CATEGORIES.map((cat, i) => {
                  const isActive = activeCat === cat.id;
                  const isComingSoon = cat.status === 'coming_soon';
                  return (
                    <motion.button
                      key={cat.id}
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: isComingSoon ? 0.5 : 1, scale: 1 }}
                      transition={{ delay: 0.06 + i * 0.04 }}
                      whileTap={{ scale: 0.93 }}
                      onClick={() => !isComingSoon && setActiveCat(cat.id)}
                      className={`flex-shrink-0 flex flex-col items-center gap-1.5 px-3 py-3 rounded-2xl min-w-[68px] transition-all border ${
                        isActive
                          ? 'bg-[#229ED9]/15 border-[#229ED9]/40'
                          : 'bg-white/[0.04] border-white/[0.08]'
                      }`}
                    >
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-base bg-gradient-to-br ${cat.gradient}`}>
                        {cat.emoji}
                      </div>
                      <span className={`text-[10px] font-bold text-center leading-tight ${isActive ? 'text-white' : 'text-white/70'}`}>
                        {cat.label}
                      </span>
                      {cat.status === 'new' && (
                        <span className="text-[8px] font-extrabold text-emerald-400 leading-none -mt-0.5">NEW</span>
                      )}
                    </motion.button>
                  );
                })}
              </div>
            </motion.section>

            {/* Spotlight Featured Card */}
            <motion.section
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.15 }}
              className="px-4"
            >
              <div className="relative rounded-3xl overflow-hidden border border-[#229ED9]/20 bg-gradient-to-br from-[#1a2a44] via-[#0f1829] to-[#101623]" style={{ minHeight: 156 }}>
                {/* Decorative orb */}
                <div className="absolute w-36 h-36 rounded-full bg-[#229ED9]/25 blur-3xl right-0 top-0 pointer-events-none" />
                <div className="absolute w-24 h-24 rounded-full bg-[#4F7CFF]/20 blur-2xl right-8 bottom-0 pointer-events-none" />

                <div className="relative p-5 flex flex-col h-full">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-[10px] font-extrabold text-amber-400 uppercase tracking-[0.15em]">🔥 HIGHEST PAYING</span>
                  </div>
                  <h3 className="text-lg font-extrabold text-white leading-snug">Premium Survey<br/>— Lifestyle</h3>
                  <p className="text-xs text-[#A1A8B3] mt-1 mb-4">Share your lifestyle habits and earn premium rewards.</p>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 bg-amber-500/15 border border-amber-500/25 rounded-xl px-3 py-1.5">
                      <span className="text-sm">🪙</span>
                      <span className="text-sm font-extrabold text-amber-400">+8,500 FCX</span>
                    </div>
                    <span className="text-xs text-[#A1A8B3] flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" /> 20 min
                    </span>
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${diffColor['Medium']}`}>Medium</span>
                    <button className="ml-auto flex items-center justify-center w-8 h-8 rounded-full bg-[#229ED9]/20 border border-[#229ED9]/30">
                      <ChevronRight className="w-4 h-4 text-[#229ED9]" />
                    </button>
                  </div>
                </div>
              </div>
            </motion.section>

            {/* Task Feed */}
            <section className="px-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-white/90">Latest Tasks</h2>
                <span className="text-[10px] text-[#A1A8B3] font-medium">{TASKS.filter(t => !completed.has(t.id)).length} pending</span>
              </div>

              {/* Filter tabs */}
              <div className="flex gap-2 overflow-x-auto pb-3" style={{ scrollbarWidth: 'none' }}>
                {TASK_FILTERS.map(f => (
                  <button
                    key={f}
                    onClick={() => setActiveFilter(f)}
                    className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-bold transition-all ${
                      activeFilter === f
                        ? 'bg-[#229ED9] text-white'
                        : 'bg-white/5 text-[#A1A8B3] border border-white/[0.08]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>

              {/* Task Cards */}
              <div className="space-y-3">
                {filteredTasks.length === 0 ? (
                  <div className="py-10 text-center text-[#A1A8B3] text-sm">No tasks for this category yet.</div>
                ) : (
                  filteredTasks.map((task, i) => {
                    const isCompleted = completed.has(task.id);
                    const isCompleting = completing === task.id;
                    return (
                      <motion.div
                        key={task.id}
                        initial={{ opacity: 0, y: 15 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.2 + i * 0.06 }}
                        className={`rounded-2xl border p-4 relative overflow-hidden ${
                          isCompleted
                            ? 'bg-emerald-500/5 border-emerald-500/20'
                            : 'bg-[rgba(255,255,255,0.04)] border-white/[0.08]'
                        }`}
                      >
                        {isCompleted && <div className="absolute inset-0 bg-emerald-500/3 pointer-events-none" />}
                        <div className="relative flex gap-3">
                          {/* Icon */}
                          <div className={`w-12 h-12 rounded-[14px] flex items-center justify-center flex-shrink-0 bg-gradient-to-br ${taskGradient[task.type]} ${isCompleted ? 'opacity-40 grayscale' : ''}`}>
                            {isCompleted ? <CheckCircle2 className="w-6 h-6 text-white" /> : <ExternalLink className="w-5 h-5 text-white" />}
                          </div>

                          {/* Content */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-sm font-bold text-white leading-tight">{task.title}</h3>
                              <div className="flex-shrink-0 flex items-center gap-1 bg-amber-500/15 border border-amber-500/25 rounded-lg px-2 py-1">
                                <span className="text-[11px]">🪙</span>
                                <span className="text-[11px] font-extrabold text-amber-400">+{task.reward}</span>
                              </div>
                            </div>
                            <p className="text-xs text-[#A1A8B3] mt-0.5 line-clamp-1">{task.desc}</p>
                            <div className="flex items-center gap-2 mt-2 flex-wrap">
                              <span className="text-[10px] text-[#A1A8B3] flex items-center gap-1">
                                <Clock className="w-3 h-3" />{task.time}
                              </span>
                              <span className="text-[#A1A8B3]/40 text-[10px]">·</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${diffColor[task.diff]}`}>{task.diff}</span>
                              <span className="text-[#A1A8B3]/40 text-[10px]">·</span>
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
                          className={`w-full mt-3 py-2.5 rounded-xl text-sm font-bold transition-all ${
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
                  })
                )}
              </div>
            </section>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
