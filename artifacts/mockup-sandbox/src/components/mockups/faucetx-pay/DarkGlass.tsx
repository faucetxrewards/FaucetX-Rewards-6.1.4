import "./_group.css";
import React from "react";
import { motion } from "framer-motion";
import { 
  Send, 
  Download, 
  ArrowLeftRight, 
  QrCode, 
  ChevronRight, 
  Clock, 
  TrendingUp, 
  ArrowUpRight, 
  ArrowDownLeft, 
  BadgeCheck 
} from "lucide-react";

export default function DarkGlass() {
  return (
    <div className="w-full max-w-[390px] h-[844px] bg-[#090B12] text-white font-['Inter',sans-serif] relative overflow-y-auto mx-auto shadow-2xl flex flex-col [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
       {/* Background Glows */}
       <div className="absolute top-[-100px] left-[-50px] w-[300px] h-[300px] bg-[#229ED9] opacity-[0.15] blur-[100px] rounded-full pointer-events-none" />
       <div className="absolute top-[100px] right-[-50px] w-[250px] h-[250px] bg-[#8B5CF6] opacity-[0.1] blur-[100px] rounded-full pointer-events-none" />

       <div className="p-5 flex flex-col gap-6 relative z-10 pb-12">
          {/* Header */}
          <motion.div 
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center justify-between mt-6"
          >
             <div className="flex items-center gap-3">
                <div className="relative">
                   <div className="w-11 h-11 rounded-full bg-gradient-to-tr from-[#229ED9] to-[#8B5CF6] flex items-center justify-center text-white font-bold text-sm border-2 border-[rgba(255,255,255,0.08)] shadow-lg">
                      AD
                   </div>
                   <div className="absolute -bottom-1 -right-1 bg-[#10B981] w-4 h-4 rounded-full border-2 border-[#090B12]" />
                </div>
                <div>
                   <p className="text-[13px] text-[#B6BDC8] font-medium leading-tight">Welcome back</p>
                   <div className="flex items-center gap-1.5 mt-0.5">
                      <h1 className="text-lg font-bold leading-tight">Alex Dev</h1>
                      <BadgeCheck className="w-4 h-4 text-[#F5B301]" />
                   </div>
                </div>
             </div>
             <button className="w-10 h-10 rounded-full bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.08)] flex items-center justify-center backdrop-blur-xl hover:bg-[rgba(255,255,255,0.1)] transition-colors">
                <QrCode className="w-5 h-5 text-white" />
             </button>
          </motion.div>

          {/* Balance Card */}
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.1 }}
            className="relative rounded-[24px] p-[1px] overflow-hidden group mt-2"
          >
            {/* Gradient Border */}
            <div className="absolute inset-0 bg-gradient-to-br from-[#229ED9] to-[#8B5CF6] opacity-30 group-hover:opacity-50 transition-opacity duration-500" />
            
            <div className="relative bg-[#111827]/80 backdrop-blur-2xl rounded-[23px] p-6 h-full border border-[rgba(255,255,255,0.08)] shadow-[0_8px_32px_rgba(0,0,0,0.4)] overflow-hidden">
              {/* Inner subtle glow */}
              <div className="absolute inset-0 bg-gradient-to-br from-[#229ED9]/10 to-[#8B5CF6]/10 rounded-[23px] pointer-events-none" />
              
              <div className="flex items-center justify-between mb-5 relative z-10">
                 <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-full bg-[#229ED9]/20 flex items-center justify-center border border-[#229ED9]/30">
                       <span className="text-[#229ED9] text-[10px] font-bold">FCX</span>
                    </div>
                    <span className="text-sm font-medium text-[#B6BDC8]">Total Balance</span>
                 </div>
                 <div className="px-2.5 py-1 rounded-full bg-[rgba(255,255,255,0.06)] border border-[rgba(255,255,255,0.04)] flex items-center gap-1.5 backdrop-blur-md">
                    <TrendingUp className="w-3.5 h-3.5 text-[#10B981]" />
                    <span className="text-xs font-semibold text-[#10B981]">+2.4%</span>
                 </div>
              </div>

              <div className="flex items-baseline gap-1.5 relative z-10">
                 <h2 className="text-[42px] font-bold tracking-tight leading-none">4,295.50</h2>
                 <span className="text-lg text-[#229ED9] font-bold">FCX</span>
              </div>
              
              <p className="text-[15px] text-[#B6BDC8] font-medium mt-2 mb-6 relative z-10">≈ $8,450.25 USD</p>

              {/* Wallet Address / Copy */}
              <div className="flex items-center justify-between p-3.5 rounded-[16px] bg-[rgba(0,0,0,0.3)] border border-[rgba(255,255,255,0.04)] relative z-10">
                 <div className="flex flex-col">
                    <span className="text-[11px] text-[#B6BDC8] uppercase tracking-wider font-semibold">Wallet Address</span>
                    <span className="text-[13px] font-mono text-white/90 mt-0.5">0x7F4...3A9B</span>
                 </div>
                 <button className="w-8 h-8 rounded-full bg-[rgba(255,255,255,0.08)] flex items-center justify-center hover:bg-[rgba(255,255,255,0.15)] transition-colors">
                    <Download className="w-4 h-4 text-[#B6BDC8]" />
                 </button>
              </div>
            </div>
          </motion.div>

          {/* Quick Actions */}
          <motion.div 
             initial={{ opacity: 0, y: 10 }}
             animate={{ opacity: 1, y: 0 }}
             transition={{ delay: 0.2 }}
             className="grid grid-cols-4 gap-3 mt-2"
          >
             <ActionButton icon={<Send />} label="Send" />
             <ActionButton icon={<Download />} label="Receive" />
             <ActionButton icon={<ArrowLeftRight />} label="Swap" />
             <ActionButton icon={<QrCode />} label="Scan" />
          </motion.div>

          {/* Earnings Widget */}
          <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="rounded-[20px] bg-[rgba(255,255,255,0.03)] border border-[rgba(255,255,255,0.06)] p-5 backdrop-blur-xl relative overflow-hidden mt-2 group hover:bg-[rgba(255,255,255,0.04)] transition-colors cursor-pointer"
          >
             <div className="absolute right-[-20px] top-[-20px] w-28 h-28 bg-[#F5B301] opacity-[0.12] blur-[30px] rounded-full group-hover:opacity-[0.16] transition-opacity duration-500" />
             <div className="flex items-center justify-between mb-3 relative z-10">
                <h3 className="text-sm font-semibold text-[#B6BDC8]">This Week's Earnings</h3>
                <ChevronRight className="w-4 h-4 text-[#B6BDC8] group-hover:text-white transition-colors" />
             </div>
             <div className="flex items-end justify-between relative z-10">
                <div>
                   <div className="text-[26px] font-bold leading-none">+350 <span className="text-[16px] text-[#F5B301]">FCX</span></div>
                   <div className="text-[13px] text-[#10B981] mt-1.5 font-medium flex items-center gap-1">
                      <TrendingUp className="w-3.5 h-3.5" /> Great job! Keep it up.
                   </div>
                </div>
                <div className="w-11 h-11 rounded-full bg-[#F5B301]/10 flex items-center justify-center border border-[#F5B301]/20 shadow-[0_0_15px_rgba(245,179,1,0.15)]">
                   <BadgeCheck className="w-5 h-5 text-[#F5B301]" />
                </div>
             </div>
          </motion.div>

          {/* Recent Activity */}
          <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 }}
            className="flex flex-col gap-4 mt-2"
          >
             <div className="flex items-center justify-between px-1">
                <h3 className="text-[17px] font-bold">Recent Activity</h3>
                <button className="text-[13px] text-[#229ED9] font-medium flex items-center gap-1 hover:text-white transition-colors">
                   View All <ChevronRight className="w-3.5 h-3.5" />
                </button>
             </div>
             <div className="flex flex-col gap-3">
                <TransactionCard 
                   title="Daily Reward"
                   time="10:45 AM"
                   amount="+25.00"
                   currency="FCX"
                   usd="+$49.12"
                   icon={<BadgeCheck className="w-4 h-4 text-[#10B981]" />}
                   bg="bg-[#10B981]/15"
                />
                <TransactionCard 
                   title="Sent to @mariodev"
                   time="Yesterday, 14:20"
                   amount="-150.00"
                   currency="FCX"
                   usd="-$294.75"
                   icon={<ArrowUpRight className="w-4 h-4 text-white" />}
                   bg="bg-[rgba(255,255,255,0.08)]"
                />
                <TransactionCard 
                   title="Swap USDT to FCX"
                   time="Oct 12, 2023"
                   amount="+500.00"
                   currency="FCX"
                   usd="-$982.50"
                   icon={<ArrowLeftRight className="w-4 h-4 text-[#8B5CF6]" />}
                   bg="bg-[#8B5CF6]/15"
                />
                <TransactionCard 
                   title="Referral Bonus"
                   time="Oct 10, 2023"
                   amount="+50.00"
                   currency="FCX"
                   usd="+$98.25"
                   icon={<ArrowDownLeft className="w-4 h-4 text-[#229ED9]" />}
                   bg="bg-[#229ED9]/15"
                />
             </div>
          </motion.div>
       </div>
    </div>
  );
}

function ActionButton({ icon, label }: { icon: React.ReactNode, label: string }) {
   return (
      <button className="flex flex-col items-center gap-2.5 group">
         <div className="w-[64px] h-[64px] rounded-[24px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.06)] flex items-center justify-center text-white backdrop-blur-xl transition-all duration-300 group-hover:bg-[rgba(255,255,255,0.08)] group-hover:-translate-y-1 group-active:translate-y-0 group-active:scale-95 shadow-[0_4px_15px_rgba(0,0,0,0.2)]">
            {React.cloneElement(icon as React.ReactElement<{ className?: string }>, { className: "w-[22px] h-[22px] stroke-[1.5]" })}
         </div>
         <span className="text-[12px] font-medium text-[#B6BDC8] group-hover:text-white transition-colors tracking-wide">{label}</span>
      </button>
   );
}

function TransactionCard({ 
  title, time, amount, currency, usd, icon, bg
}: { 
  title: string, time: string, amount: string, currency: string, usd: string, icon: React.ReactNode, bg: string
}) {
   const isPositive = amount.startsWith('+');
   
   return (
      <div className="flex items-center justify-between p-4 rounded-[20px] bg-[rgba(255,255,255,0.02)] border border-[rgba(255,255,255,0.03)] hover:bg-[rgba(255,255,255,0.04)] transition-all duration-300 backdrop-blur-md cursor-pointer hover:border-[rgba(255,255,255,0.08)]">
         <div className="flex items-center gap-3.5">
            <div className={`w-12 h-12 rounded-[16px] ${bg} flex items-center justify-center border border-[rgba(255,255,255,0.04)] shadow-inner`}>
               {icon}
            </div>
            <div className="flex flex-col gap-1">
               <span className="text-[15px] font-bold text-white leading-none">{title}</span>
               <div className="flex items-center gap-1 text-[12px] text-[#B6BDC8] font-medium">
                  <span>{time}</span>
               </div>
            </div>
         </div>
         <div className="flex flex-col items-end gap-1">
            <span className={`text-[15px] font-bold leading-none ${isPositive ? 'text-[#10B981]' : 'text-white'}`}>
               {amount} <span className="text-[12px] opacity-80">{currency}</span>
            </span>
            <span className="text-[12px] text-[#B6BDC8] font-medium">{usd}</span>
         </div>
      </div>
   );
}
