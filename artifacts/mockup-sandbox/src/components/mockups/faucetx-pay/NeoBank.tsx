import React from 'react';
import { motion } from 'framer-motion';
import { 
  ArrowUpRight, 
  ArrowDownLeft, 
  RefreshCcw, 
  QrCode, 
  ChevronRight,
  Search,
  Bell,
  BadgeCheck,
  Send
} from 'lucide-react';
import "./_group.css";

export function NeoBank() {
  return (
    <div className="w-[390px] h-[844px] bg-[#090B12] font-['Inter',sans-serif] text-white overflow-hidden relative shadow-2xl flex flex-col mx-auto">
      {/* Header / Greeting */}
      <div className="px-6 pt-12 pb-6 flex items-center justify-between z-10">
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="w-12 h-12 rounded-full border-2 border-[rgba(255,255,255,0.1)] bg-[#111827] flex items-center justify-center text-lg font-bold text-[#229ED9] overflow-hidden">
              A
            </div>
            <div className="absolute -bottom-1 -right-1 bg-[#229ED9] rounded-full p-[2px] border border-[#090B12]">
              <BadgeCheck size={12} className="text-white fill-white" />
            </div>
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight leading-tight">Alex Rivera</h1>
            <p className="text-[#229ED9] text-sm font-medium">@alex_faucet</p>
          </div>
        </div>
        <button className="w-10 h-10 rounded-full bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.08)] flex items-center justify-center relative">
          <Bell size={20} className="text-[#B6BDC8]" />
          <span className="absolute top-2.5 right-2.5 w-2 h-2 bg-red-500 rounded-full border-[1.5px] border-[#090B12]"></span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pb-10 scrollbar-hide flex flex-col gap-6 px-6">
        
        {/* Balance Card */}
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative rounded-[24px] overflow-hidden p-6 shadow-xl"
          style={{
            background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 100%)',
          }}
        >
          {/* Subtle shine overlay */}
          <div className="absolute top-0 left-0 right-0 h-full w-full bg-gradient-to-b from-white/[0.04] to-transparent pointer-events-none"></div>
          
          <div className="relative z-10 flex flex-col gap-1">
            <p className="text-[#B6BDC8] text-sm font-medium">Total Balance</p>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-[32px] font-bold tracking-tight">12,450.00</span>
              <span className="text-[#229ED9] text-lg font-semibold">FCX</span>
            </div>
            <p className="text-[#10B981] text-sm font-medium mt-1">≈ $4,233.00 USD</p>
          </div>
        </motion.div>

        {/* Quick Actions (Minimal Icons) */}
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="flex justify-between items-center px-2"
        >
          {[
            { id: 'send', icon: ArrowUpRight, label: 'Send', color: '#229ED9' },
            { id: 'receive', icon: ArrowDownLeft, label: 'Receive', color: '#10B981' },
            { id: 'scan', icon: QrCode, label: 'Scan', color: '#F5B301' },
            { id: 'swap', icon: RefreshCcw, label: 'Swap', color: '#A855F7' }
          ].map((action, idx) => (
            <div key={action.id} className="flex flex-col items-center gap-3">
              <button className="w-14 h-14 rounded-full bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.06)] flex items-center justify-center relative overflow-hidden group">
                <div 
                  className="absolute inset-0 opacity-0 group-hover:opacity-10 transition-opacity"
                  style={{ backgroundColor: action.color }}
                />
                <action.icon size={22} className="text-white" />
                <div 
                  className="absolute bottom-2.5 right-3 w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: action.color }}
                />
              </button>
              <span className="text-xs font-medium text-[#B6BDC8]">{action.label}</span>
            </div>
          ))}
        </motion.div>

        {/* Recent Contacts Shortcut */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="bg-[#111827] rounded-[20px] p-5 border border-[rgba(255,255,255,0.04)]"
        >
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-sm font-semibold text-[#B6BDC8]">Send to</h3>
            <button className="text-xs text-[#229ED9] font-medium flex items-center">
              Search <Search size={12} className="ml-1" />
            </button>
          </div>
          <div className="flex justify-between items-center">
            <button className="flex flex-col items-center gap-2">
              <div className="w-[50px] h-[50px] rounded-full border border-dashed border-[rgba(255,255,255,0.2)] flex items-center justify-center bg-[rgba(255,255,255,0.02)]">
                <Search size={20} className="text-[#B6BDC8]" />
              </div>
              <span className="text-[10px] text-[#B6BDC8] font-medium">New</span>
            </button>
            {[
              { name: 'Sarah', init: 'S', color: 'bg-emerald-500/20 text-emerald-400' },
              { name: 'Mike', init: 'M', color: 'bg-blue-500/20 text-blue-400' },
              { name: 'Emma', init: 'E', color: 'bg-purple-500/20 text-purple-400' },
              { name: 'Tom', init: 'T', color: 'bg-orange-500/20 text-orange-400' },
            ].map((contact, i) => (
              <button key={i} className="flex flex-col items-center gap-2">
                <div className={`w-[50px] h-[50px] rounded-full flex items-center justify-center font-bold text-lg border border-[rgba(255,255,255,0.05)] ${contact.color}`}>
                  {contact.init}
                </div>
                <span className="text-[10px] text-white font-medium">{contact.name}</span>
              </button>
            ))}
          </div>
        </motion.div>

        {/* Earnings Summary */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.06)] rounded-[20px] p-5 flex justify-between items-center"
        >
          <div className="flex flex-col">
            <span className="text-xs text-[#B6BDC8] mb-1">Total Earned</span>
            <span className="text-lg font-bold text-white">+ 4,200 <span className="text-xs text-[#229ED9] font-semibold">FCX</span></span>
          </div>
          <div className="h-8 w-[1px] bg-[rgba(255,255,255,0.1)]"></div>
          <div className="flex flex-col">
            <span className="text-xs text-[#B6BDC8] mb-1">Today's Reward</span>
            <span className="text-lg font-bold text-[#10B981]">+ 125 <span className="text-xs text-[#10B981] font-semibold opacity-80">FCX</span></span>
          </div>
          <div className="w-8 h-8 rounded-full bg-[rgba(255,255,255,0.05)] flex items-center justify-center">
            <ChevronRight size={16} className="text-[#B6BDC8]" />
          </div>
        </motion.div>

        {/* Recent Activity */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
          className="flex flex-col gap-4 mt-2 pb-8"
        >
          <div className="flex justify-between items-end">
            <h3 className="text-base font-semibold text-white">Recent Activity</h3>
            <button className="text-sm font-medium text-[#B6BDC8] hover:text-white transition-colors">See all</button>
          </div>
          
          <div className="flex flex-col gap-3">
            {[
              { title: 'Sent to Sarah', time: 'Today, 14:30', amount: '-150.00', icon: Send, type: 'out', color: 'text-white' },
              { title: 'Tap Reward', time: 'Today, 12:05', amount: '+25.00', icon: ArrowDownLeft, type: 'in', color: 'text-[#10B981]' },
              { title: 'Swap to USDT', time: 'Yesterday', amount: '-500.00', icon: RefreshCcw, type: 'out', color: 'text-white' },
              { title: 'Task Completed', time: 'Yesterday', amount: '+100.00', icon: BadgeCheck, type: 'in', color: 'text-[#10B981]' },
            ].map((tx, i) => (
              <div key={i} className="flex items-center justify-between p-3 rounded-[16px] bg-[rgba(255,255,255,0.02)] hover:bg-[rgba(255,255,255,0.04)] transition-colors border border-transparent hover:border-[rgba(255,255,255,0.04)]">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-full bg-[rgba(255,255,255,0.05)] flex items-center justify-center">
                    <tx.icon size={18} className="text-[#B6BDC8]" />
                  </div>
                  <div className="flex flex-col">
                    <span className="text-sm font-medium text-white">{tx.title}</span>
                    <span className="text-xs text-[#B6BDC8]">{tx.time}</span>
                  </div>
                </div>
                <div className={`text-sm font-semibold ${tx.color}`}>
                  {tx.amount}
                </div>
              </div>
            ))}
          </div>
        </motion.div>
        
      </div>
      
      {/* Home Indicator */}
      <div className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1/3 h-1 bg-white/20 rounded-full pointer-events-none"></div>
    </div>
  );
}
