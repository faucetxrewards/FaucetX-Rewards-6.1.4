import React from "react";
import { motion } from "framer-motion";
import { ArrowUpRight, ArrowDownLeft, Send, RefreshCw, ChevronRight, History, Bell, Search, Star, PieChart, Zap } from "lucide-react";
import "./_group.css";

export function CryptoPro() {
  return (
    <div className="w-[390px] h-[844px] bg-[#090B12] text-white font-['Inter',sans-serif] overflow-hidden flex flex-col relative select-none">
      {/* Top Header */}
      <header className="flex justify-between items-center px-5 pt-12 pb-4">
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#F5B301] to-[#EF4444] p-[2px]">
              <div className="w-full h-full bg-[#111827] rounded-full overflow-hidden border border-[#111827]">
                <img src={`https://api.dicebear.com/7.x/avataaars/svg?seed=CryptoPro`} alt="avatar" className="w-full h-full object-cover" />
              </div>
            </div>
            <div className="absolute -bottom-1 -right-1 w-4 h-4 bg-[#10B981] rounded-full border-2 border-[#090B12]" />
          </div>
          <div>
            <div className="text-[13px] text-[#B6BDC8] font-medium leading-tight">Welcome back</div>
            <div className="flex items-center gap-1.5">
              <span className="text-base font-semibold tracking-tight">Alex Dev</span>
              <div className="flex items-center bg-[#F5B301]/10 px-1.5 py-0.5 rounded-[4px]">
                <Star className="w-3 h-3 text-[#F5B301] mr-1 fill-[#F5B301]" />
                <span className="text-[10px] text-[#F5B301] font-bold uppercase tracking-wide">Pro</span>
              </div>
            </div>
          </div>
        </div>
        <div className="flex gap-3">
          <button className="w-9 h-9 rounded-full bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.08)] flex items-center justify-center relative">
            <Search className="w-4 h-4 text-[#B6BDC8]" />
          </button>
          <button className="w-9 h-9 rounded-full bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.08)] flex items-center justify-center relative">
            <Bell className="w-4 h-4 text-[#B6BDC8]" />
            <span className="absolute top-2 right-2.5 w-1.5 h-1.5 bg-[#EF4444] rounded-full shadow-[0_0_8px_#EF4444]" />
          </button>
        </div>
      </header>

      {/* Main Scroll Area */}
      <main className="flex-1 overflow-y-auto px-5 pb-24 no-scrollbar space-y-6">
        
        {/* Balance Card - PRO Crypto Style */}
        <motion.div 
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative rounded-[24px] overflow-hidden p-[1px] bg-gradient-to-b from-[#F5B301]/40 to-[rgba(255,255,255,0.08)] shadow-[0_8px_32px_-12px_rgba(245,179,1,0.25)]"
        >
          <div className="bg-gradient-to-br from-[#1A1813] to-[#0A0704] rounded-[23px] p-6 relative overflow-hidden">
            {/* Background Grid Pattern */}
            <div className="absolute inset-0 opacity-[0.03] bg-[linear-gradient(rgba(255,255,255,1)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,1)_1px,transparent_1px)] bg-[size:20px_20px]" />
            
            <div className="relative z-10 flex flex-col items-center text-center">
              <div className="text-[13px] text-[#B6BDC8] font-medium flex items-center gap-1.5 mb-2">
                Total Portfolio Value <ChevronRight className="w-3.5 h-3.5" />
              </div>
              <div className="text-[40px] font-bold tracking-tighter leading-none mb-1 text-transparent bg-clip-text bg-gradient-to-r from-white via-white to-[#F5B301]">
                $12,482.50
              </div>
              <div className="flex items-center gap-2 mt-2">
                <span className="text-sm font-semibold text-[#10B981] bg-[#10B981]/10 px-2 py-0.5 rounded-[6px] shadow-[0_0_12px_rgba(16,185,129,0.2)]">
                  +2.45%
                </span>
                <span className="text-[13px] text-[#B6BDC8]">+$305.12 Today</span>
              </div>
            </div>

            {/* FCX Balance */}
            <div className="mt-6 flex justify-between items-end border-t border-[rgba(255,255,255,0.06)] pt-5 relative z-10">
              <div>
                <div className="text-[12px] text-[#B6BDC8] mb-1 font-medium">Available FCX</div>
                <div className="text-xl font-bold flex items-baseline gap-1.5 text-white">
                  1,250.00 <span className="text-xs text-[#F5B301] font-bold">FCX</span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[12px] text-[#B6BDC8] mb-1 font-medium">Locked</div>
                <div className="text-[15px] font-semibold text-white">350.00 FCX</div>
              </div>
            </div>

            {/* Mini Portfolio Bar */}
            <div className="mt-5 w-full h-[3px] flex rounded-full overflow-hidden bg-[rgba(255,255,255,0.1)] gap-[1px]">
              <div className="h-full bg-gradient-to-r from-[#F5B301] to-[#EF4444] shadow-[0_0_10px_#F5B301]" style={{ width: '65%' }} />
              <div className="h-full bg-[#229ED9]" style={{ width: '25%' }} />
              <div className="h-full bg-[#10B981]" style={{ width: '10%' }} />
            </div>
            <div className="mt-2 flex justify-between text-[10px] text-[#B6BDC8] uppercase tracking-wider font-semibold">
              <span className="text-[#F5B301]">65% FCX</span>
              <span className="text-[#229ED9]">25% USDT</span>
              <span className="text-[#10B981]">10% USDC</span>
            </div>
          </div>
        </motion.div>

        {/* Quick Actions - Exchange Style */}
        <div className="grid grid-cols-4 gap-3">
          {[
            { icon: ArrowDownLeft, label: "Deposit", color: "from-[#F5B301] to-[#EF4444]" },
            { icon: ArrowUpRight, label: "Withdraw", color: "from-[rgba(255,255,255,0.1)] to-[rgba(255,255,255,0.05)]", border: true },
            { icon: Send, label: "Transfer", color: "from-[rgba(255,255,255,0.1)] to-[rgba(255,255,255,0.05)]", border: true },
            { icon: RefreshCw, label: "Swap", color: "from-[rgba(255,255,255,0.1)] to-[rgba(255,255,255,0.05)]", border: true },
          ].map((action, i) => (
            <motion.button 
              key={i}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 + i * 0.05 }}
              className="flex flex-col items-center gap-2"
            >
              <div className={`w-14 h-14 rounded-[14px] bg-gradient-to-br ${action.color} ${action.border ? 'border border-[rgba(255,255,255,0.08)] shadow-[0_4px_12px_rgba(0,0,0,0.5)]' : 'shadow-[0_0_15px_rgba(245,179,1,0.3)]'} flex items-center justify-center`}>
                <action.icon className={`w-6 h-6 ${action.border ? 'text-white' : 'text-white'}`} strokeWidth={2.5} />
              </div>
              <span className="text-[11px] font-medium text-[#B6BDC8]">{action.label}</span>
            </motion.button>
          ))}
        </div>

        {/* Market Movers / Mini Chart */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.06)] rounded-[20px] p-4 flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#F5B301]/10 flex items-center justify-center">
              <Zap className="w-5 h-5 text-[#F5B301] fill-[#F5B301]/20" />
            </div>
            <div>
              <div className="text-[14px] font-semibold flex items-center gap-1.5">
                FCX/USDT <span className="text-[10px] bg-[#111827] px-1.5 py-0.5 rounded text-[#B6BDC8]">10X</span>
              </div>
              <div className="text-[12px] text-[#10B981] font-medium">+12.4% <span className="text-[#B6BDC8] ml-1">Vol: 2.4M</span></div>
            </div>
          </div>
          <div className="w-[80px] h-[30px]">
             {/* Mini Sparkline SVG */}
             <svg width="100%" height="100%" viewBox="0 0 80 30" preserveAspectRatio="none">
               <path d="M0,25 L10,20 L20,22 L30,15 L40,18 L50,10 L60,12 L70,5 L80,2" fill="none" stroke="#10B981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
               <path d="M0,25 L10,20 L20,22 L30,15 L40,18 L50,10 L60,12 L70,5 L80,2 L80,30 L0,30 Z" fill="url(#greenGradient)" />
               <defs>
                 <linearGradient id="greenGradient" x1="0" y1="0" x2="0" y2="1">
                   <stop offset="0%" stopColor="rgba(16,185,129,0.2)" />
                   <stop offset="100%" stopColor="rgba(16,185,129,0)" />
                 </linearGradient>
               </defs>
             </svg>
          </div>
        </motion.div>

        {/* Recent Transactions */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
          className="space-y-4"
        >
          <div className="flex justify-between items-end">
            <h3 className="text-[16px] font-bold text-white flex items-center gap-2">
              <History className="w-4 h-4 text-[#F5B301]" />
              Trade History
            </h3>
            <button className="text-[13px] text-[#F5B301] font-medium">View All</button>
          </div>

          <div className="space-y-2">
            {[
              { type: "buy", asset: "FCX", amount: "+500.00", total: "$1,250.00", time: "12:45 PM", status: "Completed", isPositive: true },
              { type: "sell", asset: "USDT", amount: "-250.00", total: "$250.00", time: "09:30 AM", status: "Completed", isPositive: false },
              { type: "swap", asset: "FCX/USDT", amount: "100.00", total: "$250.00", time: "Yesterday", status: "Completed", isPositive: true },
              { type: "reward", asset: "FCX", amount: "+25.00", total: "$62.50", time: "Yesterday", status: "Claimed", isPositive: true },
            ].map((tx, i) => (
              <div key={i} className="bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.05)] p-3.5 rounded-[16px] flex items-center justify-between hover:bg-[rgba(255,255,255,0.05)] transition-colors">
                <div className="flex items-center gap-3">
                  <div className={`w-9 h-9 rounded-[10px] flex items-center justify-center ${tx.isPositive ? 'bg-[#10B981]/10 text-[#10B981]' : 'bg-[#EF4444]/10 text-[#EF4444]'}`}>
                    {tx.type === "buy" ? <ArrowDownLeft className="w-4 h-4" /> : 
                     tx.type === "sell" ? <ArrowUpRight className="w-4 h-4" /> : 
                     tx.type === "swap" ? <RefreshCw className="w-4 h-4" /> : 
                     <PieChart className="w-4 h-4" />}
                  </div>
                  <div>
                    <div className="text-[14px] font-semibold text-white flex items-center gap-1.5">
                      {tx.type.charAt(0).toUpperCase() + tx.type.slice(1)} {tx.asset}
                    </div>
                    <div className="text-[12px] text-[#B6BDC8]">{tx.time}</div>
                  </div>
                </div>
                <div className="text-right">
                  <div className={`text-[14px] font-bold ${tx.isPositive ? 'text-[#10B981]' : 'text-white'}`}>
                    {tx.amount}
                  </div>
                  <div className="text-[12px] text-[#B6BDC8]">{tx.total}</div>
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      </main>
      
      {/* Exchange Style Bottom Nav */}
      <div className="absolute bottom-0 w-full h-[88px] bg-[#090B12]/90 backdrop-blur-xl border-t border-[rgba(255,255,255,0.08)] flex justify-between items-center px-8 pb-6 pt-3 z-20">
        {[
          { icon: PieChart, label: "Assets", active: true },
          { icon: RefreshCw, label: "Trade", active: false },
          { icon: Zap, label: "Earn", active: false },
          { icon: Star, label: "Pro", active: false },
        ].map((item, i) => (
          <button key={i} className="flex flex-col items-center gap-1.5 relative">
            <item.icon className={`w-6 h-6 ${item.active ? 'text-[#F5B301]' : 'text-[#B6BDC8]'}`} strokeWidth={item.active ? 2.5 : 2} />
            <span className={`text-[10px] font-semibold ${item.active ? 'text-[#F5B301]' : 'text-[#B6BDC8]'}`}>{item.label}</span>
            {item.active && <div className="absolute -top-[13px] w-12 h-[3px] bg-gradient-to-r from-transparent via-[#F5B301] to-transparent rounded-full" />}
          </button>
        ))}
      </div>
    </div>
  );
}
