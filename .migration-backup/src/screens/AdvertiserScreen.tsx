import { useEffect, useState, useCallback } from 'react';
import { ArrowLeft, Wallet, Plus, BarChart3, Megaphone, TrendingUp, Eye, MousePointerClick, CheckCircle2, Clock, Building2, CreditCard, ListChecks } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatUSD, formatFCX, timeAgo } from '../lib/format';
import { haptic, hapticNotify, openExternalLink } from '../lib/telegram';
import { GlassCard, StatCard, Badge, ProgressBar, EmptyState, SectionHeader } from '../components/ui';
import { SkeletonList } from '../components/ui/Skeleton';
import { Modal, showToast } from '../components/ui/Toast';
import type { AppView, Advertiser, Campaign, AdvertiserDeposit, CampaignEvent, SponsoredTask } from '../lib/types';
import { TaskEditorScreen } from './TaskEditorScreen';

export function AdvertiserScreen({ onNavigate }: { onNavigate: (v: AppView) => void }) {
  const { profile, settings } = useAuth();
  const [advertiser, setAdvertiser] = useState<Advertiser | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [deposits, setDeposits] = useState<AdvertiserDeposit[]>([]);
  const [events, setEvents] = useState<CampaignEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'overview' | 'deposit' | 'campaigns' | 'tasks' | 'analytics'>('overview');
  const [showCreateCampaign, setShowCreateCampaign] = useState(false);
  const [showRegister, setShowRegister] = useState(false);
  const [showTaskEditor, setShowTaskEditor] = useState(false);
  const [tasks, setTasks] = useState<SponsoredTask[]>([]);

  const load = useCallback(async () => {
    if (!profile) return;
    const { data: adv } = await supabase
      .from('advertisers')
      .select('*')
      .eq('user_id', profile.id)
      .maybeSingle();
    setAdvertiser(adv as Advertiser | null);

    if (adv) {
      const [campRes, depRes, evtRes, taskRes] = await Promise.all([
        supabase.from('campaigns').select('*').eq('advertiser_id', adv.id).order('created_at', { ascending: false }),
        supabase.from('advertiser_deposits').select('*').eq('advertiser_id', adv.id).order('created_at', { ascending: false }),
        supabase.from('campaign_events').select('*').in('campaign_id',
          (await supabase.from('campaigns').select('id').eq('advertiser_id', adv.id)).data?.map((c) => c.id) ?? []
        ).order('created_at', { ascending: false }).limit(20),
        supabase.from('sponsored_tasks').select('*').eq('advertiser_id', adv.id).order('created_at', { ascending: false }),
      ]);
      setCampaigns((campRes.data as Campaign[]) ?? []);
      setDeposits((depRes.data as AdvertiserDeposit[]) ?? []);
      setEvents((evtRes.data as CampaignEvent[]) ?? []);
      setTasks((taskRes.data as SponsoredTask[]) ?? []);
    }
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  async function registerAdvertiser(company: string, email: string) {
    if (!profile) return;
    haptic('medium');
    try {
      const { data, error } = await supabase
        .from('advertisers')
        .insert({ user_id: profile.id, company_name: company, contact_email: email })
        .select('*')
        .single();
      if (error) throw error;
      setAdvertiser(data as Advertiser);
      hapticNotify('success');
      showToast('success', 'Registered!', 'Your advertiser account is active.');
      setShowRegister(false);
      await load();
    } catch {
      hapticNotify('error');
      showToast('error', 'Registration Failed', 'Please try again.');
    }
  }

  async function createCampaign(name: string, budget: number, reward: number, url: string, actionType: string) {
    if (!advertiser) return;
    haptic('medium');
    try {
      const { error } = await supabase.from('campaigns').insert({
        advertiser_id: advertiser.id,
        name,
        budget,
        reward_per_action: reward,
        action_type: actionType,
        target_url: url,
        status: 'draft',
      });
      if (error) throw error;
      hapticNotify('success');
      showToast('success', 'Campaign Created', 'Your campaign is saved as draft. Activate it to start.');
      setShowCreateCampaign(false);
      await load();
    } catch {
      hapticNotify('error');
      showToast('error', 'Failed', 'Could not create campaign.');
    }
  }

  async function toggleCampaign(campaign: Campaign) {
    haptic('light');
    const newStatus = campaign.status === 'active' ? 'paused' : 'active';
    await supabase.from('campaigns').update({ status: newStatus }).eq('id', campaign.id);
    await load();
    showToast('info', 'Campaign Updated', `Campaign is now ${newStatus}.`);
  }

  async function requestDeposit(amount: number, method: string, payCurrency?: string) {
    if (!advertiser) return;
    haptic('medium');
    try {
      const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/advertiser-deposit`;
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token}`,
        },
        body: JSON.stringify({ amount, paymentMethod: method, payCurrency }),
      });
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || 'Deposit failed');
      hapticNotify('success');
      showToast('success', 'Deposit Initiated', 'Redirecting to payment...');
      if (data.payment_url) openExternalLink(data.payment_url);
      await load();
    } catch (err) {
      hapticNotify('error');
      showToast('error', 'Deposit Failed', err instanceof Error ? err.message : 'Please try again.');
    }
  }

  if (loading) return <SkeletonList count={4} />;

  // Not an advertiser yet
  if (!advertiser) {
    return (
      <div className="space-y-4 pb-4">
        <button onClick={() => onNavigate('profile')} className="flex items-center gap-2 text-sm text-white/50">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <div className="text-center py-8">
          <div className="w-20 h-20 mx-auto mb-4 rounded-3xl bg-gradient-to-br from-success-500/20 to-success-700/20 flex items-center justify-center">
            <Building2 className="w-10 h-10 text-success-400" />
          </div>
          <h1 className="text-2xl font-bold text-white mb-2">Become an Advertiser</h1>
          <p className="text-sm text-white/50 max-w-xs mx-auto mb-6">
            Create reward campaigns, reach thousands of users, and grow your brand with FaucetX.
          </p>
          <button onClick={() => setShowRegister(true)} className="btn-primary">Get Started</button>
        </div>
        <RegisterModal open={showRegister} onClose={() => setShowRegister(false)} onRegister={registerAdvertiser} />
      </div>
    );
  }

  const tabs = [
    { key: 'overview' as const, label: 'Overview', icon: BarChart3 },
    { key: 'deposit' as const, label: 'Deposit', icon: CreditCard },
    { key: 'campaigns' as const, label: 'Campaigns', icon: Megaphone },
    { key: 'tasks' as const, label: 'Tasks', icon: ListChecks },
    { key: 'analytics' as const, label: 'Analytics', icon: TrendingUp },
  ];

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center gap-3">
        <button onClick={() => onNavigate('profile')} className="w-10 h-10 rounded-xl glass-card-dark flex items-center justify-center active:scale-95">
          <ArrowLeft className="w-5 h-5 text-white/60" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-white">Advertiser Dashboard</h1>
          <p className="text-xs text-white/50">{advertiser.company_name || 'Advertiser Account'}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              onClick={() => { haptic('light'); setTab(t.key); }}
              className={`px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all flex-shrink-0 ${
                tab === t.key ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Overview */}
      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="glass-card-dark p-6 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-32 h-32 bg-success-500/10 rounded-full blur-3xl" />
            <div className="relative">
              <p className="text-sm text-white/50 mb-1">Ad Wallet Balance</p>
              <div className="flex items-center gap-2 mb-4">
                <Wallet className="w-7 h-7 text-success-400" />
                <span className="text-3xl font-bold text-success-400">{formatUSD(advertiser.wallet_balance)}</span>
              </div>
              <button onClick={() => setTab('deposit')} className="btn-primary w-full">
                <span className="flex items-center justify-center gap-2">
                  <Plus className="w-4 h-4" /> Add Funds
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <StatCard icon={<Megaphone className="w-5 h-5" />} label="Campaigns" value={campaigns.length.toString()} color="fcx" />
            <StatCard icon={<TrendingUp className="w-5 h-5" />} label="Total Spent" value={formatUSD(advertiser.total_spent)} color="accent" />
            <StatCard icon={<Eye className="w-5 h-5" />} label="Impressions" value={campaigns.reduce((s, c) => s + c.impressions, 0).toString()} color="success" />
            <StatCard icon={<CheckCircle2 className="w-5 h-5" />} label="Completions" value={campaigns.reduce((s, c) => s + c.completions, 0).toString()} color="warning" />
          </div>

          {/* Recent Deposits */}
          <div>
            <SectionHeader title="Recent Deposits" />
            {deposits.length === 0 ? (
              <GlassCard className="text-center py-6"><p className="text-sm text-white/40">No deposits yet</p></GlassCard>
            ) : (
              <div className="space-y-2">
                {deposits.slice(0, 5).map((dep) => (
                  <GlassCard key={dep.id} className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-medium text-white">{formatUSD(dep.amount_usd)}</p>
                      <p className="text-xs text-white/40">{dep.payment_method} • {timeAgo(dep.created_at)}</p>
                    </div>
                    <Badge color={dep.status === 'confirmed' ? 'success' : dep.status === 'pending' ? 'warning' : 'error'} size="sm">
                      {dep.status}
                    </Badge>
                  </GlassCard>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Deposit */}
      {tab === 'deposit' && (
        <DepositTab
          advertiser={advertiser}
          deposits={deposits}
          settings={settings}
          onDeposit={requestDeposit}
        />
      )}

      {/* Campaigns */}
      {tab === 'campaigns' && (
        <div className="space-y-4">
          <button onClick={() => setShowCreateCampaign(true)} className="btn-primary w-full">
            <span className="flex items-center justify-center gap-2">
              <Plus className="w-4 h-4" /> Create Campaign
            </span>
          </button>

          {campaigns.length === 0 ? (
            <EmptyState icon={<Megaphone className="w-8 h-8" />} title="No Campaigns" message="Create your first campaign to start reaching users." />
          ) : (
            <div className="space-y-3">
              {campaigns.map((camp) => (
                <CampaignCard key={camp.id} campaign={camp} onToggle={() => toggleCampaign(camp)} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Analytics */}
      {tab === 'analytics' && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <StatCard icon={<Eye className="w-5 h-5" />} label="Impressions" value={campaigns.reduce((s, c) => s + c.impressions, 0).toString()} color="fcx" />
            <StatCard icon={<MousePointerClick className="w-5 h-5" />} label="Clicks" value={campaigns.reduce((s, c) => s + c.clicks, 0).toString()} color="accent" />
            <StatCard icon={<CheckCircle2 className="w-5 h-5" />} label="Completions" value={campaigns.reduce((s, c) => s + c.completions, 0).toString()} color="success" />
          </div>

          <div>
            <SectionHeader title="Recent Events" />
            {events.length === 0 ? (
              <GlassCard className="text-center py-6"><p className="text-sm text-white/40">No events yet</p></GlassCard>
            ) : (
              <div className="space-y-2">
                {events.map((evt) => (
                  <GlassCard key={evt.id} className="flex items-center gap-3 py-3">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      evt.event_type === 'complete' ? 'bg-success-500/10 text-success-400' :
                      evt.event_type === 'click' ? 'bg-fcx-500/10 text-fcx-400' :
                      'bg-accent-500/10 text-accent-400'
                    }`}>
                      {evt.event_type === 'complete' ? <CheckCircle2 className="w-4 h-4" /> :
                       evt.event_type === 'click' ? <MousePointerClick className="w-4 h-4" /> :
                       <Eye className="w-4 h-4" />}
                    </div>
                    <div className="flex-1">
                      <p className="text-sm text-white capitalize">{evt.event_type}</p>
                      <p className="text-xs text-white/40">{timeAgo(evt.created_at)}</p>
                    </div>
                    {evt.reward_amount > 0 && <Badge color="accent" size="sm">{formatFCX(evt.reward_amount)} FCX</Badge>}
                  </GlassCard>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tasks */}
      {tab === 'tasks' && (
        <div className="space-y-4">
          <button onClick={() => setShowTaskEditor(true)} className="btn-primary w-full">
            <span className="flex items-center justify-center gap-2">
              <Plus className="w-4 h-4" /> Create Sponsored Task
            </span>
          </button>

          {tasks.length === 0 ? (
            <EmptyState icon={<ListChecks className="w-8 h-8" />} title="No Tasks" message="Create a sponsored task to start rewarding users for completing actions." />
          ) : (
            <div className="space-y-3">
              {tasks.map((task) => (
                <TaskCard key={task.id} task={task} />
              ))}
            </div>
          )}
        </div>
      )}

      {showTaskEditor && advertiser && (
        <TaskEditorScreen
          advertiser={advertiser}
          onBack={() => setShowTaskEditor(false)}
          onSaved={() => { setShowTaskEditor(false); load(); }}
        />
      )}

      <CreateCampaignModal open={showCreateCampaign} onClose={() => setShowCreateCampaign(false)} onCreate={createCampaign} />
    </div>
  );
}

function DepositTab({ advertiser, deposits, settings, onDeposit }: {
  advertiser: Advertiser;
  deposits: AdvertiserDeposit[];
  settings: { min_deposit_usd: number; nowpayments_enabled: boolean } | null;
  onDeposit: (amount: number, method: string, payCurrency?: string) => void;
}) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'crypto' | 'card'>('crypto');
  const [payCurrency, setPayCurrency] = useState('USDT');
  const [depositing, setDepositing] = useState(false);

  const cryptoOptions = ['USDT', 'USDC', 'BTC', 'ETH', 'TRX', 'BNB'];

  async function handleDeposit() {
    const amt = parseFloat(amount) || 0;
    if (amt < (settings?.min_deposit_usd ?? 5)) return;
    setDepositing(true);
    await onDeposit(amt, method, method === 'crypto' ? payCurrency : undefined);
    setDepositing(false);
  }

  return (
    <div className="space-y-4">
      <div className="glass-card-dark p-6">
        <p className="text-sm text-white/50 mb-1">Current Balance</p>
        <p className="text-3xl font-bold text-success-400 mb-4">{formatUSD(advertiser.wallet_balance)}</p>

        <div className="space-y-3">
          <div>
            <label className="text-xs text-white/50 mb-1.5 block">Amount (USD)</label>
            <input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={settings?.min_deposit_usd?.toString() || '10'} className="input-field" />
            <p className="text-xs text-white/40 mt-1">Minimum: ${settings?.min_deposit_usd ?? 10}</p>
          </div>

          <div>
            <label className="text-xs text-white/50 mb-1.5 block">Payment Method</label>
            <div className="flex gap-2">
              {[
                { key: 'crypto' as const, label: 'Crypto', desc: 'BTC, ETH, USDT...' },
                { key: 'card' as const, label: 'Card', desc: 'Visa, Mastercard' },
              ].map((m) => (
                <button
                  key={m.key}
                  onClick={() => { haptic('light'); setMethod(m.key); }}
                  className={`flex-1 p-3 rounded-xl text-center transition-all ${
                    method === m.key ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
                  }`}
                >
                  <p className="text-sm font-medium">{m.label}</p>
                  <p className="text-[10px] opacity-70">{m.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {method === 'crypto' && (
            <div>
              <label className="text-xs text-white/50 mb-1.5 block">Pay With</label>
              <div className="flex flex-wrap gap-2">
                {cryptoOptions.map((c) => (
                  <button
                    key={c}
                    onClick={() => { haptic('light'); setPayCurrency(c); }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                      payCurrency === c ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            onClick={handleDeposit}
            disabled={depositing || !amount || parseFloat(amount) < (settings?.min_deposit_usd ?? 10)}
            className="btn-primary w-full"
          >
            {depositing ? 'Creating Invoice...' : `Deposit ${amount ? formatUSD(parseFloat(amount)) : ''}`}
          </button>

          {!settings?.nowpayments_enabled && (
            <p className="text-xs text-warning-400 text-center">Payments are not yet enabled. Contact admin.</p>
          )}
        </div>
      </div>

      <div>
        <SectionHeader title="Deposit History" />
        {deposits.length === 0 ? (
          <GlassCard className="text-center py-6"><p className="text-sm text-white/40">No deposits yet</p></GlassCard>
        ) : (
          <div className="space-y-2">
            {deposits.map((dep) => (
              <GlassCard key={dep.id} className="flex items-center justify-between py-3">
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    dep.status === 'confirmed' ? 'bg-success-500/10 text-success-400' :
                    dep.status === 'pending' ? 'bg-warning-500/10 text-warning-400' :
                    'bg-error-500/10 text-error-400'
                  }`}>
                    {dep.status === 'pending' ? <Clock className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-white">{formatUSD(dep.amount_usd)}</p>
                    <p className="text-xs text-white/40">{dep.payment_method}{dep.pay_currency ? ` • ${dep.pay_currency.toUpperCase()}` : ''} • {timeAgo(dep.created_at)}</p>
                  </div>
                </div>
                <Badge color={dep.status === 'confirmed' ? 'success' : dep.status === 'pending' ? 'warning' : 'error'} size="sm">
                  {dep.status}
                </Badge>
              </GlassCard>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CampaignCard({ campaign, onToggle }: { campaign: Campaign; onToggle: () => void }) {
  const budgetPct = campaign.budget > 0 ? (campaign.spent / campaign.budget) * 100 : 0;
  void budgetPct;
  return (
    <GlassCard>
      <div className="flex items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="font-semibold text-white">{campaign.name}</h3>
          <p className="text-xs text-white/40 capitalize">{campaign.action_type} • {campaign.target_url ? 'Has URL' : 'No URL'}</p>
        </div>
        <Badge color={
          campaign.status === 'active' ? 'success' :
          campaign.status === 'paused' ? 'warning' :
          campaign.status === 'draft' ? 'neutral' :
          campaign.status === 'completed' ? 'fcx' : 'error'
        } size="sm">
          {campaign.status}
        </Badge>
      </div>

      <div className="grid grid-cols-3 gap-2 mb-3 text-center">
        <div><p className="text-sm font-bold text-white">{campaign.impressions}</p><p className="text-[10px] text-white/40">Views</p></div>
        <div><p className="text-sm font-bold text-white">{campaign.clicks}</p><p className="text-[10px] text-white/40">Clicks</p></div>
        <div><p className="text-sm font-bold text-white">{campaign.completions}</p><p className="text-[10px] text-white/40">Done</p></div>
      </div>

      <div className="mb-3">
        <div className="flex justify-between text-xs text-white/40 mb-1">
          <span>Budget</span>
          <span>{formatUSD(campaign.spent)} / {formatUSD(campaign.budget)}</span>
        </div>
        <ProgressBar value={campaign.spent} max={campaign.budget} color="accent" />
      </div>

      <button onClick={onToggle} className={`w-full py-2 rounded-xl text-sm font-medium transition-all ${
        campaign.status === 'active' ? 'bg-warning-500/10 text-warning-400' : 'btn-primary'
      }`}>
        {campaign.status === 'active' ? 'Pause Campaign' : 'Activate Campaign'}
      </button>
    </GlassCard>
  );
}

function TaskCard({ task }: { task: SponsoredTask }) {
  const statusColor =
    task.status === 'active' ? 'success' :
    task.status === 'pending_approval' ? 'warning' :
    task.status === 'draft' ? 'neutral' :
    task.status === 'rejected' ? 'error' : 'fcx';
  const statusLabel = task.status === 'pending_approval' ? 'Pending' : task.status;
  const budgetPct = task.budget > 0 ? Math.min(100, (task.spent / task.budget) * 100) : 0;
  void budgetPct;

  return (
    <GlassCard>
      {task.banner_image && (
        <div className="relative h-20 rounded-lg overflow-hidden mb-3 -mx-1 -mt-1">
          <img src={task.banner_image} alt="" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/30 to-transparent" />
        </div>
      )}
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex-1 min-w-0">
          <h3 className="font-semibold text-white text-sm truncate">{task.title}</h3>
          <p className="text-xs text-white/40 capitalize">{task.category.replace('_', ' ')}</p>
        </div>
        <Badge color={statusColor as 'success' | 'warning' | 'neutral' | 'error' | 'fcx'} size="sm">{statusLabel}</Badge>
      </div>
      <div className="grid grid-cols-3 gap-2 mb-3 text-center">
        <div><p className="text-sm font-bold text-white">{formatFCX(task.reward_amount)}</p><p className="text-[10px] text-white/40">Reward</p></div>
        <div><p className="text-sm font-bold text-white">{task.completed_count}/{task.max_participants || '∞'}</p><p className="text-[10px] text-white/40">Done</p></div>
        <div><p className="text-sm font-bold text-white">{formatFCX(task.budget - task.spent)}</p><p className="text-[10px] text-white/40">Left</p></div>
      </div>
      <ProgressBar value={task.spent} max={task.budget} color="accent" />
    </GlassCard>
  );
}

function RegisterModal({ open, onClose, onRegister }: {
  open: boolean;
  onClose: () => void;
  onRegister: (company: string, email: string) => void;
}) {
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  return (
    <Modal open={open} onClose={onClose} title="Register as Advertiser">
      <div className="space-y-4">
        <div>
          <label className="text-xs text-white/50 mb-1.5 block">Company Name</label>
          <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Your company" className="input-field" />
        </div>
        <div>
          <label className="text-xs text-white/50 mb-1.5 block">Contact Email</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className="input-field" />
        </div>
        <button onClick={() => onRegister(company, email)} disabled={!company || !email} className="btn-primary w-full">
          Register
        </button>
      </div>
    </Modal>
  );
}

function CreateCampaignModal({ open, onClose, onCreate }: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, budget: number, reward: number, url: string, actionType: string) => void;
}) {
  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [reward, setReward] = useState('');
  const [url, setUrl] = useState('');
  const [actionType, setActionType] = useState('view');

  return (
    <Modal open={open} onClose={onClose} title="Create Campaign">
      <div className="space-y-4">
        <div>
          <label className="text-xs text-white/50 mb-1.5 block">Campaign Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Summer Promo" className="input-field" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-white/50 mb-1.5 block">Budget (USD)</label>
            <input type="number" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="100" className="input-field" />
          </div>
          <div>
            <label className="text-xs text-white/50 mb-1.5 block">Reward per action (FCX)</label>
            <input type="number" value={reward} onChange={(e) => setReward(e.target.value)} placeholder="0.5" className="input-field" />
          </div>
        </div>
        <div>
          <label className="text-xs text-white/50 mb-1.5 block">Target URL</label>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." className="input-field" />
        </div>
        <div>
          <label className="text-xs text-white/50 mb-1.5 block">Action Type</label>
          <div className="flex gap-2">
            {['view', 'click', 'complete', 'install'].map((t) => (
              <button key={t} onClick={() => setActionType(t)} className={`flex-1 py-2 rounded-xl text-xs font-medium capitalize transition-all ${
                actionType === t ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
              }`}>{t}</button>
            ))}
          </div>
        </div>
        <button
          onClick={() => onCreate(name, parseFloat(budget) || 0, parseFloat(reward) || 0, url, actionType)}
          disabled={!name || !budget || !reward}
          className="btn-primary w-full"
        >
          Create Campaign
        </button>
      </div>
    </Modal>
  );
}
