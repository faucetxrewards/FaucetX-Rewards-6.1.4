import React from 'react';
import { motion } from 'framer-motion';
import { 
  Home, CheckSquare, BarChart2, Gamepad2, Gift, Link as LinkIcon, 
  MousePointerClick, Flame, Crown, FerrisWheel, Map, Trophy, History, X
} from 'lucide-react';
import EarnDashboard from './EarnDashboard';

export default function EarnSidebar() {
  return (
    <div style={{ width: '390px', height: '844px', overflow: 'hidden', position: 'relative', background: '#090B12', fontFamily: "'Manrope', system-ui, sans-serif", color: '#FFFFFF' }}>
      
      {/* Background Dashboard */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
        <EarnDashboard />
      </div>

      {/* Overlay */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(2px)', zIndex: 100 }} />

      {/* Sidebar Panel */}
      <motion.div 
        initial={{ x: '-100%' }}
        animate={{ x: 0 }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        style={{ 
          position: 'absolute', top: 0, left: 0, bottom: 0, width: '280px', 
          background: 'rgba(16, 22, 35, 0.85)', backdropFilter: 'blur(24px)', 
          borderRight: '1px solid rgba(255,255,255,0.1)', zIndex: 200,
          boxShadow: '20px 0 40px rgba(0,0,0,0.5), inset -1px 0 20px rgba(34,158,217,0.05)',
          display: 'flex', flexDirection: 'column'
        }}
      >
        {/* Sidebar Header */}
        <div style={{ padding: '24px 20px', borderBottom: '1px solid rgba(255,255,255,0.05)', position: 'relative' }}>
          <button style={{ position: 'absolute', top: '24px', right: '16px', background: 'none', border: 'none', color: '#A1A8B3', cursor: 'pointer' }}>
            <X size={20} />
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
            <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'linear-gradient(135deg, #229ED9, #A855F7)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px', fontWeight: 800, color: 'white' }}>
              AJ
            </div>
            <div>
              <div style={{ fontSize: '16px', fontWeight: 700 }}>Alex Johnson</div>
              <div style={{ fontSize: '13px', color: '#A1A8B3' }}>Free Member</div>
            </div>
          </div>
          <div style={{ background: 'rgba(245, 179, 1, 0.1)', border: '1px solid rgba(245, 179, 1, 0.2)', padding: '10px 16px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '13px', color: '#A1A8B3', fontWeight: 600 }}>Balance</span>
            <span style={{ fontSize: '16px', fontWeight: 800, color: '#F5B301' }}>1,247.5 FCX</span>
          </div>
        </div>

        {/* Sidebar Menu Items */}
        <div style={{ padding: '16px 12px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '4px', paddingBottom: '40px' }}>
          
          <MenuItem icon={Home} label="Earn Home" active />
          <MenuItem icon={CheckSquare} label="Tasks" />
          <MenuItem icon={BarChart2} label="Surveys" />
          <MenuItem icon={Gamepad2} label="Games" />
          <MenuItem icon={Gift} label="Offerwalls" />
          <MenuItem icon={LinkIcon} label="Shortlinks" />
          <MenuItem icon={MousePointerClick} label="Paid Clicks" />
          <MenuItem icon={Flame} label="Daily Streak" highlight="#F97316" />
          <MenuItem icon={Crown} label="Hourly Crown" highlight="#A855F7" />

          <div style={{ height: '1px', background: 'rgba(255,255,255,0.05)', margin: '12px 8px' }} />

          <MenuItem icon={FerrisWheel} label="Lucky Spin" comingSoon />
          <MenuItem icon={Map} label="Quests" comingSoon />

          <div style={{ height: '1px', background: 'rgba(255,255,255,0.05)', margin: '12px 8px' }} />

          <MenuItem icon={Trophy} label="Leaderboard" />
          <MenuItem icon={History} label="Rewards History" />

        </div>
      </motion.div>
    </div>
  );
}

function MenuItem({ icon: Icon, label, active, comingSoon, highlight }: any) {
  return (
    <div style={{ 
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '12px 16px', borderRadius: '12px',
      background: active ? 'rgba(34, 158, 217, 0.1)' : 'transparent',
      color: comingSoon ? '#4B5563' : active ? '#229ED9' : '#A1A8B3',
      cursor: comingSoon ? 'default' : 'pointer',
      opacity: comingSoon ? 0.6 : 1
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        <Icon size={20} color={highlight || (active ? '#229ED9' : comingSoon ? '#4B5563' : '#A1A8B3')} />
        <span style={{ fontSize: '14px', fontWeight: active ? 700 : 600 }}>{label}</span>
      </div>
      {comingSoon && (
        <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 6px', background: 'rgba(255,255,255,0.05)', borderRadius: '4px', color: '#A1A8B3' }}>
          SOON
        </span>
      )}
    </div>
  );
}
