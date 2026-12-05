import React from 'react';
import { motion } from 'framer-motion';
import { 
  Menu, Bell, TrendingUp, RefreshCw, Flame, ChevronRight, Crown, 
  BarChart2, Gamepad2, CheckSquare, ListTodo, Presentation, Play, 
  Home, Pickaxe, Wallet, User, CirclePlay, Gift
} from 'lucide-react';

export default function EarnDashboard() {
  const glassCard = {
    background: 'rgba(16,22,35,0.6)',
    backdropFilter: 'blur(12px)',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: '20px'
  };

  const btnPrimary = {
    background: 'linear-gradient(135deg, #229ED9 0%, #4F7CFF 100%)',
    borderRadius: '12px',
    fontWeight: 700,
    color: 'white',
    boxShadow: '0 0 24px rgba(34,158,217,0.3)'
  };

  return (
    <div style={{ width: '390px', height: '844px', overflow: 'hidden', position: 'relative', background: '#090B12', fontFamily: "'Manrope', system-ui, sans-serif", color: '#FFFFFF' }}>
      
      {/* HEADER */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '72px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 20px', zIndex: 50, background: 'rgba(9, 11, 18, 0.8)', backdropFilter: 'blur(16px)', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
        <button style={{ background: 'none', border: 'none', padding: 0, color: 'white', cursor: 'pointer' }}>
          <Menu size={24} />
        </button>
        <div style={{ fontSize: '20px', fontWeight: 800, background: 'linear-gradient(to right, #229ED9, #A855F7)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
          FaucetX
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: 'rgba(245, 179, 1, 0.1)', border: '1px solid rgba(245, 179, 1, 0.2)', padding: '4px 10px', borderRadius: '100px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '13px', fontWeight: 700, color: '#F5B301' }}>1,247.5 FCX</span>
          </div>
          <button style={{ background: 'none', border: 'none', padding: 0, color: 'white', position: 'relative', cursor: 'pointer' }}>
            <Bell size={20} />
            <span style={{ position: 'absolute', top: '-2px', right: '-2px', width: '8px', height: '8px', background: '#EF4444', borderRadius: '50%' }}></span>
          </button>
        </div>
      </div>

      {/* SCROLLABLE BODY */}
      <div style={{ overflowY: 'auto', height: '100%', paddingBottom: '100px', paddingTop: '88px' }}>
        
        {/* STATS BAR */}
        <div style={{ display: 'flex', overflowX: 'auto', padding: '0 20px', gap: '12px', scrollbarWidth: 'none', marginBottom: '24px' }}>
          <div style={{ ...glassCard, flex: '0 0 auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '4px', borderRadius: '16px' }}>
            <div style={{ fontSize: '12px', color: '#A1A8B3' }}>Today's Earnings</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '16px', fontWeight: 700, color: '#F5B301' }}>247.5 FCX</span>
              <TrendingUp size={14} color="#10B981" />
            </div>
          </div>
          <div style={{ ...glassCard, flex: '0 0 auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '4px', borderRadius: '16px' }}>
            <div style={{ fontSize: '12px', color: '#A1A8B3' }}>Activities</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '16px', fontWeight: 700, color: '#229ED9' }}>8/12</span>
            </div>
          </div>
          <div style={{ ...glassCard, flex: '0 0 auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '4px', borderRadius: '16px' }}>
            <div style={{ fontSize: '12px', color: '#A1A8B3' }}>Daily Streak</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '16px', fontWeight: 700, background: 'linear-gradient(to right, #F5B301, #F97316)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>🔥 14 days</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', padding: '0 8px' }}>
            <button style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#A1A8B3', cursor: 'pointer' }}>
              <RefreshCw size={16} />
            </button>
          </div>
        </div>

        {/* SECTION: Featured Opportunities */}
        <div style={{ padding: '0 20px', marginBottom: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Flame size={18} color="#F5B301" />
              <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0 }}>Featured Opportunities</h2>
            </div>
            <span style={{ fontSize: '13px', color: '#229ED9', fontWeight: 600 }}>View All</span>
          </div>
          
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            {[
              { icon: Flame, color: '#F97316', bg: 'rgba(249, 115, 22, 0.1)', name: 'Daily Streak', reward: '150 FCX' },
              { icon: BarChart2, color: '#8B5CF6', bg: 'rgba(139, 92, 246, 0.1)', name: 'Surveys', reward: '320 FCX' },
              { icon: Gamepad2, color: '#10B981', bg: 'rgba(16, 185, 129, 0.1)', name: 'Games', reward: '500 FCX' },
              { icon: CheckSquare, color: '#229ED9', bg: 'rgba(34, 158, 217, 0.1)', name: 'Tasks', reward: '100 FCX' },
            ].map((item, i) => (
              <div key={i} style={{ ...glassCard, padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px', position: 'relative', overflow: 'hidden' }}>
                <div style={{ position: 'absolute', top: '-10px', right: '-10px', width: '40px', height: '40px', background: item.color, filter: 'blur(30px)', opacity: 0.3 }} />
                <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: item.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', color: item.color }}>
                  <item.icon size={18} />
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#FFFFFF', marginBottom: '2px' }}>{item.name}</div>
                  <div style={{ fontSize: '12px', color: '#F5B301', fontWeight: 700 }}>{item.reward}</div>
                </div>
                <div style={{ alignSelf: 'flex-start', background: 'rgba(255,255,255,0.05)', padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 600, color: '#A1A8B3' }}>
                  Earn
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* SECTION: Daily Streak */}
        <div style={{ padding: '0 20px', marginBottom: '24px' }}>
          <div style={{ ...glassCard, padding: '20px', position: 'relative', overflow: 'hidden', display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div style={{ position: 'absolute', top: '50%', left: '20%', width: '100px', height: '100px', background: '#F97316', filter: 'blur(60px)', transform: 'translate(-50%, -50%)', opacity: 0.2 }} />
            
            <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: 'linear-gradient(135deg, rgba(249, 115, 22, 0.2) 0%, rgba(245, 179, 1, 0.2) 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid rgba(249, 115, 22, 0.3)', position: 'relative' }}>
              <Flame size={24} color="#F97316" />
              <div style={{ position: 'absolute', bottom: '-6px', right: '-6px', background: '#F97316', fontSize: '10px', fontWeight: 800, padding: '2px 6px', borderRadius: '6px' }}>14</div>
            </div>
            
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: '15px', fontWeight: 700, marginBottom: '2px' }}>Daily Streak</div>
              <div style={{ fontSize: '12px', color: '#F5B301', fontWeight: 600, marginBottom: '8px' }}>Today's reward: 150 FCX</div>
              <div style={{ display: 'flex', gap: '4px' }}>
                {[1,2,3,4,5,6,7].map((dot, i) => (
                  <div key={i} style={{ width: '8px', height: '8px', borderRadius: '50%', background: i < 5 ? '#F97316' : 'rgba(255,255,255,0.1)' }} />
                ))}
              </div>
            </div>
            
            <button style={{ background: 'linear-gradient(135deg, #F5B301 0%, #F97316 100%)', border: 'none', padding: '8px 16px', borderRadius: '10px', color: 'white', fontWeight: 700, fontSize: '13px', boxShadow: '0 4px 12px rgba(249, 115, 22, 0.3)', cursor: 'pointer' }}>
              Claim
            </button>
          </div>
        </div>

        {/* SECTION: Hourly Crown */}
        <div style={{ padding: '0 20px', marginBottom: '24px' }}>
          <div style={{ ...glassCard, padding: '20px', position: 'relative', overflow: 'hidden', display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div style={{ position: 'absolute', top: '50%', right: '20%', width: '100px', height: '100px', background: '#A855F7', filter: 'blur(60px)', transform: 'translate(50%, -50%)', opacity: 0.2 }} />
            
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                <Crown size={16} color="#A855F7" />
                <div style={{ fontSize: '14px', fontWeight: 700 }}>Hourly Crown</div>
              </div>
              <div style={{ fontSize: '24px', fontWeight: 800, fontFamily: 'monospace', letterSpacing: '1px', marginBottom: '4px' }}>02:47:33</div>
              <div style={{ fontSize: '13px', color: '#F5B301', fontWeight: 600 }}>50 FCX</div>
            </div>
            
            <button style={{ background: 'linear-gradient(135deg, #A855F7 0%, #7C3AED 100%)', border: 'none', padding: '10px 16px', borderRadius: '10px', color: 'white', fontWeight: 700, fontSize: '13px', boxShadow: '0 4px 12px rgba(168, 85, 247, 0.3)', cursor: 'pointer' }}>
              Claim Now
            </button>
          </div>
        </div>

        {/* SECTION: Survey Spotlight */}
        <div style={{ padding: '0 20px', marginBottom: '24px' }}>
          <div style={{ ...glassCard, padding: '20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
              <BarChart2 size={18} color="#229ED9" />
              <h2 style={{ fontSize: '15px', fontWeight: 700, margin: 0 }}>Survey Spotlight</h2>
            </div>
            <div style={{ marginBottom: '16px' }}>
              <div style={{ fontSize: '16px', fontWeight: 600, marginBottom: '6px' }}>Market Research — Tech Products</div>
              <div style={{ fontSize: '13px', color: '#A1A8B3' }}>Est. 8 min · <span style={{ color: '#F5B301', fontWeight: 600 }}>320 FCX</span></div>
            </div>
            <button style={{ ...btnPrimary, width: '100%', padding: '12px', border: 'none', cursor: 'pointer', fontSize: '14px' }}>
              Take Survey
            </button>
          </div>
        </div>

        {/* SECTION: Featured Game */}
        <div style={{ padding: '0 20px', marginBottom: '24px' }}>
          <div style={{ ...glassCard, padding: '20px', display: 'flex', alignItems: 'center', gap: '16px', position: 'relative', overflow: 'hidden' }}>
            <div style={{ position: 'absolute', bottom: '-20px', left: '-20px', width: '80px', height: '80px', background: '#10B981', filter: 'blur(50px)', opacity: 0.2 }} />
            
            <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: 'rgba(16, 185, 129, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Gamepad2 size={24} color="#10B981" />
            </div>
            
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: '16px', fontWeight: 700, marginBottom: '2px' }}>Puzzle Rush</div>
              <div style={{ fontSize: '12px', color: '#A1A8B3' }}>Up to <span style={{ color: '#F5B301', fontWeight: 600 }}>500 FCX</span> per play</div>
            </div>
            
            <button style={{ background: 'linear-gradient(135deg, #10B981 0%, #059669 100%)', border: 'none', padding: '8px 16px', borderRadius: '10px', color: 'white', fontWeight: 700, fontSize: '13px', boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)', cursor: 'pointer' }}>
              Play Now
            </button>
          </div>
        </div>

        {/* SECTION: Latest Tasks */}
        <div style={{ padding: '0 20px', marginBottom: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ListTodo size={18} color="#229ED9" />
              <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0 }}>Latest Tasks</h2>
            </div>
            <span style={{ fontSize: '13px', color: '#229ED9', fontWeight: 600 }}>View All</span>
          </div>
          
          <div style={{ ...glassCard, padding: '8px 16px' }}>
            {[
              { icon: Play, color: '#EF4444', name: 'Watch video ad', desc: 'Watch a 30s video', reward: '10 FCX' },
              { icon: User, color: '#3B82F6', name: 'Complete profile', desc: 'Add missing details', reward: '50 FCX' },
              { icon: CirclePlay, color: '#8B5CF6', name: 'Join Telegram channel', desc: 'Join our community', reward: '100 FCX' },
            ].map((task, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', padding: '12px 0', borderBottom: i < 2 ? '1px solid rgba(255,255,255,0.05)' : 'none', gap: '12px' }}>
                <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: `rgba(${task.color === '#EF4444' ? '239,68,68' : task.color === '#3B82F6' ? '59,130,246' : '139,92,246'}, 0.1)`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: task.color }}>
                  <task.icon size={16} fill={task.color === '#EF4444' ? task.color : 'none'} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, marginBottom: '2px' }}>{task.name}</div>
                  <div style={{ fontSize: '12px', color: '#A1A8B3' }}>{task.desc}</div>
                </div>
                <div style={{ background: 'rgba(245, 179, 1, 0.1)', padding: '4px 8px', borderRadius: '6px', fontSize: '12px', fontWeight: 700, color: '#F5B301' }}>
                  {task.reward}
                </div>
                <ChevronRight size={16} color="#A1A8B3" />
              </div>
            ))}
          </div>
        </div>

        {/* SECTION: Offerwall Highlights */}
        <div style={{ padding: '0 20px', marginBottom: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Gift size={18} color="#EC4899" />
              <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0 }}>Offerwall Highlights</h2>
            </div>
          </div>
          
          <div style={{ display: 'flex', gap: '12px' }}>
            {['CPX Research', 'Theorem Reach'].map((provider, i) => (
              <div key={i} style={{ ...glassCard, flex: 1, padding: '16px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '12px' }}>
                <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'rgba(255,255,255,0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Presentation size={24} color={i === 0 ? '#3B82F6' : '#8B5CF6'} />
                </div>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 700, marginBottom: '4px' }}>{provider}</div>
                  <div style={{ fontSize: '12px', color: '#229ED9', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                    Browse Offers <ChevronRight size={12} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* BOTTOM NAV */}
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '80px', background: 'rgba(9, 11, 18, 0.8)', backdropFilter: 'blur(20px)', borderTop: '1px solid rgba(255,255,255,0.05)', display: 'flex', alignItems: 'center', justifyContent: 'space-around', paddingBottom: '16px', padding: '0 10px 16px' }}>
        {[
          { icon: Home, label: 'Home' },
          { icon: Pickaxe, label: 'Mine' },
          { icon: CheckSquare, label: 'Tasks', active: true },
          { icon: Wallet, label: 'Wallet' },
          { icon: User, label: 'Profile' },
        ].map((item, i) => (
          <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', position: 'relative', width: '64px', marginTop: '12px' }}>
            {item.active && (
              <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', width: '48px', height: '48px', background: '#229ED9', opacity: 0.15, borderRadius: '16px' }} />
            )}
            <item.icon size={24} color={item.active ? '#229ED9' : '#A1A8B3'} fill={item.active ? 'rgba(34,158,217,0.2)' : 'none'} style={{ zIndex: 1 }} />
            <span style={{ fontSize: '10px', fontWeight: item.active ? 700 : 500, color: item.active ? '#229ED9' : '#A1A8B3', zIndex: 1 }}>{item.label}</span>
          </div>
        ))}
      </div>
      
    </div>
  );
}
