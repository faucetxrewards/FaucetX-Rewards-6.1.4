import { ArrowLeft, Construction } from 'lucide-react';
import { haptic } from '../lib/telegram';
import type { AppView } from '../lib/types';
import { motion } from 'framer-motion';

interface ComingSoonScreenProps {
  onNavigate: (v: AppView) => void;
  title: string;
  description?: string;
  icon?: React.ElementType;
  iconColor?: string;
}

export function ComingSoonScreen({
  onNavigate,
  title,
  description,
  icon: Icon = Construction,
}: ComingSoonScreenProps) {
  return (
    <div className="space-y-5 pb-4">
      <div className="flex items-center gap-4">
        <button
          onClick={() => { haptic('light'); onNavigate('tasks'); }}
          className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center active:scale-95 transition-all text-white"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">{title}</h1>
          <p className="text-sm text-muted">Coming soon</p>
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4 gap-6"
      >
        <div className="flex h-24 w-24 items-center justify-center rounded-3xl border border-violetLine bg-brand-violet/15 text-brand-violet">
          <Icon size={44} strokeWidth={1.5} />
        </div>

        <div>
          <h2 className="text-2xl font-extrabold text-white mb-3 tracking-tight">{title}</h2>
          <p className="text-muted text-sm leading-relaxed max-w-xs">
            {description || `${title} is under construction. We're building something awesome — check back soon!`}
          </p>
        </div>

        <div className="rounded-full border border-cardLine bg-cardRaised px-5 py-2.5 text-sm font-bold text-muted">
          🚀 Launching Soon
        </div>
      </motion.div>
    </div>
  );
}
