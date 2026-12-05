import { useState, useMemo } from 'react';
import {
  ArrowLeft, ArrowRight, Check, X, Globe, Smartphone, Monitor, Tablet,
  Send, Save, Eye, DollarSign, Users, Target, Shield, FileText, Link2,
  Hash, AlertCircle, CheckCircle2, Lock, Zap,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatUSD } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { showToast } from '../components/ui/Toast';
import { Badge } from '../components/ui';
import { FCXCoin } from '../components/FCXCoin';
import type { TaskCategory, VerificationMethod, Advertiser } from '../lib/types';

const CATEGORIES: { key: TaskCategory; label: string; icon: typeof Globe; desc: string }[] = [
  { key: 'telegram_join', label: 'Telegram Join', icon: Send, desc: 'Join a Telegram channel or group' },
  { key: 'website_visit', label: 'Website Visit', icon: Globe, desc: 'Visit a website or landing page' },
  { key: 'app_install', label: 'App Install', icon: Smartphone, desc: 'Install a mobile app' },
  { key: 'social_follow', label: 'Social Follow', icon: Users, desc: 'Follow on social media' },
  { key: 'survey', label: 'Survey', icon: FileText, desc: 'Complete a survey or form' },
  { key: 'custom', label: 'Custom', icon: Hash, desc: 'Custom task with your own instructions' },
];

const VERIFICATION_METHODS: { key: VerificationMethod; label: string; icon: typeof Shield; desc: string }[] = [
  { key: 'automatic', label: 'Automatic', icon: Zap, desc: 'Verified instantly after action' },
  { key: 'manual', label: 'Manual Review', icon: Eye, desc: 'Admin reviews each completion' },
  { key: 'proof_upload', label: 'Proof Upload', icon: FileText, desc: 'Users upload a screenshot' },
  { key: 'secret_code', label: 'Secret Code', icon: Lock, desc: 'Users enter a hidden code' },
];

const COUNTRIES = [
  { code: 'US', name: 'United States' }, { code: 'GB', name: 'United Kingdom' },
  { code: 'IN', name: 'India' }, { code: 'NG', name: 'Nigeria' },
  { code: 'BR', name: 'Brazil' }, { code: 'ID', name: 'Indonesia' },
  { code: 'RU', name: 'Russia' }, { code: 'PH', name: 'Philippines' },
  { code: 'VN', name: 'Vietnam' }, { code: 'TR', name: 'Turkey' },
  { code: 'PK', name: 'Pakistan' }, { code: 'BD', name: 'Bangladesh' },
  { code: 'EG', name: 'Egypt' }, { code: 'KE', name: 'Kenya' },
  { code: 'GH', name: 'Ghana' }, { code: 'ZA', name: 'South Africa' },
  { code: 'DE', name: 'Germany' }, { code: 'FR', name: 'France' },
  { code: 'UA', name: 'Ukraine' }, { code: 'TH', name: 'Thailand' },
];

const DEVICES = [
  { key: 'mobile', label: 'Mobile', icon: Smartphone },
  { key: 'desktop', label: 'Desktop', icon: Monitor },
  { key: 'tablet', label: 'Tablet', icon: Tablet },
];

const BANNER_PRESETS = [
  'https://images.pexels.com/photos/7804145/pexels-photo-7804145.jpeg?auto=compress&cs=tinysrgb&w=800',
  'https://images.pexels.com/photos/6325988/pexels-photo-6325988.jpeg?auto=compress&cs=tinysrgb&w=800',
  'https://images.pexels.com/photos/4386466/pexels-photo-4386466.jpeg?auto=compress&cs=tinysrgb&w=800',
  'https://images.pexels.com/photos/5475750/pexels-photo-5475750.jpeg?auto=compress&cs=tinysrgb&w=800',
  'https://images.pexels.com/photos/7210262/pexels-photo-7210262.jpeg?auto=compress&cs=tinysrgb&w=800',
  'https://images.pexels.com/photos/5668858/pexels-photo-5668858.jpeg?auto=compress&cs=tinysrgb&w=800',
];

const STEPS = ['Basics', 'Targeting', 'Verification', 'Budget & Review'];

interface TaskFormData {
  title: string;
  description: string;
  category: TaskCategory;
  url: string;
  banner_image: string;
  reward_per_user: string;
  budget: string;
  max_participants: string;
  starts_at: string;
  ends_at: string;
  country_targeting: string[];
  device_targeting: string[];
  verification_method: VerificationMethod;
  secret_code: string;
  instructions: string;
}

const DEFAULT_FORM: TaskFormData = {
  title: '',
  description: '',
  category: 'telegram_join',
  url: '',
  banner_image: '',
  reward_per_user: '',
  budget: '',
  max_participants: '',
  starts_at: new Date(Date.now() + 60_000).toISOString().slice(0, 16),
  ends_at: '',
  country_targeting: [],
  device_targeting: [],
  verification_method: 'automatic',
  secret_code: '',
  instructions: '',
};

export function TaskEditorScreen({
  advertiser,
  onBack,
  onSaved,
}: {
  advertiser: Advertiser;
  onBack: () => void;
  onSaved: () => void;
}) {
  const { settings } = useAuth();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<TaskFormData>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const update = <K extends keyof TaskFormData>(key: K, value: TaskFormData[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const reward = parseFloat(form.reward_per_user) || 0;
  const maxParticipants = parseInt(form.max_participants) || 0;
  const budget = parseFloat(form.budget) || 0;
  const estimatedCost = reward * maxParticipants;

  const walletBalance = advertiser.wallet_balance;
  const canAfford = estimatedCost <= walletBalance;
  const exchangeRate = settings?.exchange_rate_fcx_usd ?? 0;
  const estimatedCostUsd = estimatedCost * exchangeRate;

  const stepValid = useMemo(() => {
    switch (step) {
      case 0:
        return form.title.trim().length >= 3 && form.description.trim().length >= 10;
      case 1:
        return form.starts_at > '';
      case 2:
        return form.verification_method === 'secret_code' ? form.secret_code.trim().length >= 3 : true;
      case 3:
        return reward > 0 && maxParticipants > 0 && budget > 0 && canAfford;
      default:
        return false;
    }
  }, [step, form, reward, maxParticipants, budget, canAfford]);

  function nextStep() {
    if (!stepValid) {
      hapticNotify('warning');
      return;
    }
    haptic('light');
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  function prevStep() {
    haptic('light');
    setStep((s) => Math.max(s - 1, 0));
  }

  function buildInsert(status: 'draft' | 'pending_approval') {
    return {
      advertiser_id: advertiser.id,
      title: form.title.trim(),
      description: form.description.trim(),
      category: form.category,
      url: form.url.trim() || null,
      banner_image: form.banner_image.trim() || null,
      reward_amount: reward,
      budget,
      target_count: maxParticipants,
      max_participants: maxParticipants,
      task_type: categoryToTaskType(form.category),
      verification_method: form.verification_method,
      secret_code: form.verification_method === 'secret_code' ? form.secret_code.trim() : null,
      instructions: form.instructions.trim() || null,
      starts_at: form.starts_at ? new Date(form.starts_at).toISOString() : null,
      expires_at: form.ends_at ? new Date(form.ends_at).toISOString() : null,
      country_targeting: form.country_targeting.length > 0 ? form.country_targeting : null,
      device_targeting: form.device_targeting.length > 0 ? form.device_targeting : null,
      status,
    };
  }

  async function saveDraft() {
    haptic('medium');
    setSaving(true);
    try {
      const { error } = await supabase.from('sponsored_tasks').insert(buildInsert('draft'));
      if (error) throw error;
      hapticNotify('success');
      showToast('success', 'Draft Saved', 'Your campaign has been saved as a draft.');
      onSaved();
    } catch {
      hapticNotify('error');
      showToast('error', 'Save Failed', 'Could not save draft. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function submitForApproval() {
    if (!canAfford) {
      hapticNotify('error');
      showToast('error', 'Insufficient Balance', `You need at least ${formatFCX(estimatedCost)} FCX (${formatUSD(estimatedCostUsd)}) in your ad wallet.`);
      return;
    }
    haptic('medium');
    setSubmitting(true);
    try {
      const { error } = await supabase.from('sponsored_tasks').insert(buildInsert('pending_approval'));
      if (error) throw error;
      hapticNotify('success');
      showToast('success', 'Submitted for Approval', 'Your campaign is pending admin review.');
      onSaved();
    } catch {
      hapticNotify('error');
      showToast('error', 'Submission Failed', 'Could not submit campaign. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4 pb-4 animate-fade-in">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={onBack} className="w-10 h-10 rounded-xl glass-card-dark flex items-center justify-center active:scale-95">
          <ArrowLeft className="w-5 h-5 text-white/60" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold text-white">Campaign Editor</h1>
          <p className="text-xs text-white/50">Create a sponsored task campaign</p>
        </div>
        <button onClick={saveDraft} disabled={saving} className="px-3 py-2 rounded-xl glass-card-dark text-xs font-medium text-white/70 active:scale-95 flex items-center gap-1.5">
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : 'Draft'}
        </button>
      </div>

      {/* Step Progress */}
      <div className="flex items-center gap-1">
        {STEPS.map((label, i) => (
          <div key={i} className="flex-1">
            <div className="flex items-center gap-1">
              {i > 0 && <div className={`h-0.5 flex-1 rounded-full ${i <= step ? 'bg-fcx-500' : 'bg-white/10'}`} />}
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all flex-shrink-0 ${
                  i < step ? 'bg-success-500 text-white' :
                  i === step ? 'bg-fcx-500 text-white animate-pulse-glow' :
                  'bg-white/10 text-white/40'
                }`}
              >
                {i < step ? <Check className="w-3.5 h-3.5" /> : i + 1}
              </div>
              {i < STEPS.length - 1 && <div className={`h-0.5 flex-1 rounded-full ${i < step ? 'bg-fcx-500' : 'bg-white/10'}`} />}
            </div>
            <p className={`text-[9px] mt-1 text-center ${i === step ? 'text-fcx-400 font-medium' : 'text-white/30'}`}>{label}</p>
          </div>
        ))}
      </div>

      {/* Step Content */}
      <div className="space-y-4 animate-slide-up" key={step}>
        {step === 0 && <BasicsStep form={form} update={update} />}
        {step === 1 && <TargetingStep form={form} update={update} />}
        {step === 2 && <VerificationStep form={form} update={update} />}
        {step === 3 && (
          <BudgetReviewStep
            form={form}
            update={update}
            reward={reward}
            maxParticipants={maxParticipants}
            budget={budget}
            estimatedCost={estimatedCost}
            estimatedCostUsd={estimatedCostUsd}
            walletBalance={walletBalance}
            canAfford={canAfford}
          />
        )}
      </div>

      {/* Live Preview (always visible) */}
      <CampaignPreview form={form} reward={reward} estimatedCost={estimatedCost} />

      {/* Navigation */}
      <div className="flex gap-3 pt-2">
        {step > 0 && (
          <button onClick={prevStep} className="btn-secondary flex-1">
            <span className="flex items-center justify-center gap-2">
              <ArrowLeft className="w-4 h-4" /> Back
            </span>
          </button>
        )}
        {step < STEPS.length - 1 ? (
          <button onClick={nextStep} disabled={!stepValid} className="btn-primary flex-1">
            <span className="flex items-center justify-center gap-2">
              Next <ArrowRight className="w-4 h-4" />
            </span>
          </button>
        ) : (
          <button onClick={submitForApproval} disabled={submitting || !canAfford} className="btn-primary flex-1">
            <span className="flex items-center justify-center gap-2">
              <Send className="w-4 h-4" />
              {submitting ? 'Submitting...' : 'Submit for Approval'}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

function categoryToTaskType(cat: TaskCategory): string {
  switch (cat) {
    case 'telegram_join': return 'join';
    case 'website_visit': return 'visit';
    case 'app_install': return 'install';
    case 'social_follow': return 'follow';
    case 'survey': return 'custom';
    default: return 'custom';
  }
}

// ============================================================
// STEP 1: BASICS
// ============================================================
function BasicsStep({ form, update }: { form: TaskFormData; update: <K extends keyof TaskFormData>(key: K, value: TaskFormData[K]) => void }) {
  return (
    <div className="space-y-4">
      <SectionTitle icon={FileText} title="Campaign Basics" subtitle="Tell users what your campaign is about" />

      {/* Title */}
      <Field label="Task Title" required>
        <input
          value={form.title}
          onChange={(e) => update('title', e.target.value)}
          placeholder="e.g. Join our Telegram Channel"
          maxLength={80}
          className="input-field"
        />
        <CharCount value={form.title.length} max={80} />
      </Field>

      {/* Description */}
      <Field label="Description" required>
        <textarea
          value={form.description}
          onChange={(e) => update('description', e.target.value)}
          placeholder="Describe what users need to do and what they'll get..."
          maxLength={300}
          rows={3}
          className="input-field resize-none"
        />
        <CharCount value={form.description.length} max={300} />
      </Field>

      {/* Category */}
      <Field label="Category">
        <div className="grid grid-cols-2 gap-2">
          {CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const active = form.category === cat.key;
            return (
              <button
                key={cat.key}
                onClick={() => { haptic('light'); update('category', cat.key); }}
                className={`p-3 rounded-xl text-left transition-all ${
                  active ? 'bg-fcx-500/15 border-2 border-fcx-500' : 'glass-card-dark border-2 border-transparent'
                }`}
              >
                <Icon className={`w-5 h-5 mb-1.5 ${active ? 'text-fcx-400' : 'text-white/40'}`} />
                <p className={`text-xs font-semibold ${active ? 'text-white' : 'text-white/60'}`}>{cat.label}</p>
                <p className="text-[10px] text-white/40 leading-tight mt-0.5">{cat.desc}</p>
              </button>
            );
          })}
        </div>
      </Field>

      {/* URL */}
      <Field label="Task URL">
        <div className="relative">
          <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/30" />
          <input
            value={form.url}
            onChange={(e) => update('url', e.target.value)}
            placeholder="https://t.me/yourchannel"
            className="input-field pl-10"
          />
        </div>
      </Field>

      {/* Banner Image */}
      <Field label="Banner Image">
        {form.banner_image ? (
          <div className="relative rounded-xl overflow-hidden">
            <img src={form.banner_image} alt="Banner preview" className="w-full h-32 object-cover" />
            <button
              onClick={() => update('banner_image', '')}
              className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 flex items-center justify-center"
            >
              <X className="w-4 h-4 text-white" />
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {BANNER_PRESETS.map((url) => (
              <button
                key={url}
                onClick={() => { haptic('light'); update('banner_image', url); }}
                className="aspect-video rounded-lg overflow-hidden border-2 border-transparent hover:border-fcx-500 transition-all"
              >
                <img src={url} alt="Banner option" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        )}
        <input
          value={form.banner_image}
          onChange={(e) => update('banner_image', e.target.value)}
          placeholder="Or paste an image URL"
          className="input-field mt-2 text-sm"
        />
      </Field>
    </div>
  );
}

// ============================================================
// STEP 2: TARGETING
// ============================================================
function TargetingStep({ form, update }: { form: TaskFormData; update: <K extends keyof TaskFormData>(key: K, value: TaskFormData[K]) => void }) {
  function toggleCountry(code: string) {
    haptic('light');
    const current = form.country_targeting;
    update('country_targeting', current.includes(code) ? current.filter((c) => c !== code) : [...current, code]);
  }

  function toggleDevice(device: string) {
    haptic('light');
    const current = form.device_targeting;
    update('device_targeting', current.includes(device) ? current.filter((d) => d !== device) : [...current, device]);
  }

  return (
    <div className="space-y-4">
      <SectionTitle icon={Target} title="Audience Targeting" subtitle="Define who can see your campaign" />

      {/* Schedule */}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Start Date">
          <input
            type="datetime-local"
            value={form.starts_at}
            onChange={(e) => update('starts_at', e.target.value)}
            className="input-field text-sm"
          />
        </Field>
        <Field label="End Date">
          <input
            type="datetime-local"
            value={form.ends_at}
            onChange={(e) => update('ends_at', e.target.value)}
            className="input-field text-sm"
          />
        </Field>
      </div>

      {/* Device Targeting */}
      <Field label="Device Targeting">
        <div className="flex gap-2">
          {DEVICES.map((d) => {
            const Icon = d.icon;
            const active = form.device_targeting.includes(d.key);
            return (
              <button
                key={d.key}
                onClick={() => toggleDevice(d.key)}
                className={`flex-1 p-3 rounded-xl flex flex-col items-center gap-1.5 transition-all ${
                  active ? 'bg-fcx-500/15 border-2 border-fcx-500' : 'glass-card-dark border-2 border-transparent'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'text-fcx-400' : 'text-white/40'}`} />
                <span className={`text-xs font-medium ${active ? 'text-white' : 'text-white/50'}`}>{d.label}</span>
              </button>
            );
          })}
        </div>
        {form.device_targeting.length === 0 && (
          <p className="text-xs text-white/40 mt-1">No filter — all devices can participate</p>
        )}
      </Field>

      {/* Country Targeting */}
      <Field label="Country Targeting">
        <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
          {COUNTRIES.map((country) => {
            const active = form.country_targeting.includes(country.code);
            return (
              <button
                key={country.code}
                onClick={() => toggleCountry(country.code)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  active ? 'bg-fcx-500 text-white' : 'glass-card-dark text-white/50'
                }`}
              >
                {country.name}
              </button>
            );
          })}
        </div>
        {form.country_targeting.length === 0 && (
          <p className="text-xs text-white/40 mt-1">No filter — all countries can participate</p>
        )}
        {form.country_targeting.length > 0 && (
          <p className="text-xs text-fcx-400 mt-1">{form.country_targeting.length} countries selected</p>
        )}
      </Field>
    </div>
  );
}

// ============================================================
// STEP 3: VERIFICATION
// ============================================================
function VerificationStep({ form, update }: { form: TaskFormData; update: <K extends keyof TaskFormData>(key: K, value: TaskFormData[K]) => void }) {
  return (
    <div className="space-y-4">
      <SectionTitle icon={Shield} title="Verification Method" subtitle="How should task completion be verified?" />

      <div className="space-y-2">
        {VERIFICATION_METHODS.map((method) => {
          const Icon = method.icon;
          const active = form.verification_method === method.key;
          return (
            <button
              key={method.key}
              onClick={() => { haptic('light'); update('verification_method', method.key); }}
              className={`w-full p-4 rounded-xl text-left transition-all flex items-start gap-3 ${
                active ? 'bg-fcx-500/15 border-2 border-fcx-500' : 'glass-card-dark border-2 border-transparent'
              }`}
            >
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                active ? 'bg-fcx-500/20 text-fcx-400' : 'bg-white/5 text-white/40'
              }`}>
                <Icon className="w-5 h-5" />
              </div>
              <div className="flex-1">
                <p className={`text-sm font-semibold ${active ? 'text-white' : 'text-white/60'}`}>{method.label}</p>
                <p className="text-xs text-white/40 mt-0.5">{method.desc}</p>
              </div>
              {active && <Check className="w-5 h-5 text-fcx-400 flex-shrink-0 mt-0.5" />}
            </button>
          );
        })}
      </div>

      {form.verification_method === 'secret_code' && (
        <Field label="Secret Code" required>
          <input
            value={form.secret_code}
            onChange={(e) => update('secret_code', e.target.value)}
            placeholder="e.g. FCX2024"
            maxLength={30}
            className="input-field"
          />
          <p className="text-xs text-white/40 mt-1">Users will need to enter this code to complete the task</p>
        </Field>
      )}

      {/* Instructions */}
      <Field label="Task Instructions">
        <textarea
          value={form.instructions}
          onChange={(e) => update('instructions', e.target.value)}
          placeholder="Step-by-step instructions for users to complete this task..."
          maxLength={500}
          rows={4}
          className="input-field resize-none"
        />
        <CharCount value={form.instructions.length} max={500} />
      </Field>
    </div>
  );
}

// ============================================================
// STEP 4: BUDGET & REVIEW
// ============================================================
function BudgetReviewStep({
  form, update, reward, maxParticipants, budget, estimatedCost, estimatedCostUsd, walletBalance, canAfford,
}: {
  form: TaskFormData;
  update: <K extends keyof TaskFormData>(key: K, value: TaskFormData[K]) => void;
  reward: number;
  maxParticipants: number;
  budget: number;
  estimatedCost: number;
  estimatedCostUsd: number;
  walletBalance: number;
  canAfford: boolean;
}) {
  return (
    <div className="space-y-4">
      <SectionTitle icon={DollarSign} title="Budget & Review" subtitle="Set your reward and campaign budget" />

      {/* Reward + Participants */}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Reward per User (FCX)" required>
          <div className="relative">
            <FCXCoin size={16} />
            <input
              type="number"
              value={form.reward_per_user}
              onChange={(e) => update('reward_per_user', e.target.value)}
              placeholder="0.5"
              step="0.1"
              min="0"
              className="input-field pl-9"
            />
          </div>
        </Field>
        <Field label="Max Participants" required>
          <div className="relative">
            <Users className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/30" />
            <input
              type="number"
              value={form.max_participants}
              onChange={(e) => update('max_participants', e.target.value)}
              placeholder="100"
              min="1"
              className="input-field pl-9"
            />
          </div>
        </Field>
      </div>

      <Field label="Campaign Budget (FCX)" required>
        <input
          type="number"
          value={form.budget}
          onChange={(e) => update('budget', e.target.value)}
          placeholder="50"
          min="0"
          step="0.1"
          className="input-field"
        />
      </Field>

      {/* Cost Summary */}
      <div className="glass-card-dark p-4 space-y-3">
        <h4 className="text-sm font-semibold text-white flex items-center gap-2">
          <DollarSign className="w-4 h-4 text-fcx-400" />
          Cost Summary
        </h4>
        <div className="space-y-2 text-sm">
          <Row label="Reward per user" value={`${formatFCX(reward)} FCX`} />
          <Row label="Max participants" value={maxParticipants.toString()} />
          <div className="border-t border-white/10 pt-2">
            <Row label="Estimated cost" value={`${formatFCX(estimatedCost)} FCX`} bold valueColor="text-fcx-400" />
            <Row label="In USD" value={formatUSD(estimatedCostUsd)} />
          </div>
          <div className="border-t border-white/10 pt-2">
            <Row label="Your wallet" value={`${formatFCX(walletBalance)} FCX`} bold valueColor="text-success-400" />
          </div>
        </div>

        {/* Affordability check */}
        {reward > 0 && maxParticipants > 0 && (
          <div className={`p-3 rounded-xl flex items-center gap-2 text-sm ${
            canAfford ? 'bg-success-500/10 text-success-400' : 'bg-error-500/10 text-error-400'
          }`}>
            {canAfford ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            <span className="text-xs">
              {canAfford
                ? 'Sufficient balance to cover this campaign'
                : `Insufficient balance — need ${formatFCX(estimatedCost - walletBalance)} FCX more`}
            </span>
          </div>
        )}

        {budget > 0 && budget < estimatedCost && (
          <div className="p-3 rounded-xl bg-warning-500/10 text-warning-400 flex items-center gap-2 text-sm">
            <AlertCircle className="w-4 h-4" />
            <span className="text-xs">Budget is lower than estimated cost — campaign may end early</span>
          </div>
        )}
      </div>

      {/* Review Summary */}
      <div className="glass-card-dark p-4">
        <h4 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
          <Eye className="w-4 h-4 text-accent-400" />
          Campaign Summary
        </h4>
        <div className="space-y-2 text-sm">
          <Row label="Title" value={form.title || '—'} />
          <Row label="Category" value={CATEGORIES.find((c) => c.key === form.category)?.label ?? '—'} />
          <Row label="Verification" value={VERIFICATION_METHODS.find((v) => v.key === form.verification_method)?.label ?? '—'} />
          <Row label="Start" value={form.starts_at ? new Date(form.starts_at).toLocaleDateString() : '—'} />
          <Row label="End" value={form.ends_at ? new Date(form.ends_at).toLocaleDateString() : 'No end'} />
          <Row label="Countries" value={form.country_targeting.length > 0 ? `${form.country_targeting.length} targeted` : 'All'} />
          <Row label="Devices" value={form.device_targeting.length > 0 ? form.device_targeting.join(', ') : 'All'} />
        </div>
      </div>
    </div>
  );
}

// ============================================================
// LIVE PREVIEW
// ============================================================
function CampaignPreview({ form, reward, estimatedCost }: { form: TaskFormData; reward: number; estimatedCost: number }) {
  const cat = CATEGORIES.find((c) => c.key === form.category);
  const CatIcon = cat?.icon ?? FileText;

  return (
    <div className="glass-card-dark p-4">
      <div className="flex items-center justify-between mb-3">
        <h4 className="text-xs font-semibold text-white/60 flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5" /> Live Preview
        </h4>
        <Badge color="neutral" size="sm">How users see it</Badge>
      </div>

      <div className="rounded-xl overflow-hidden bg-white/5 border border-white/10">
        {form.banner_image && (
          <div className="relative h-24 overflow-hidden">
            <img src={form.banner_image} alt="" className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/40 to-transparent" />
          </div>
        )}
        <div className="p-3">
          <div className="flex items-start gap-3">
            {!form.banner_image && (
              <div className="w-10 h-10 rounded-xl bg-fcx-500/10 flex items-center justify-center flex-shrink-0">
                <CatIcon className="w-5 h-5 text-fcx-400" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <h5 className="text-sm font-semibold text-white truncate">{form.title || 'Task title appears here'}</h5>
              <p className="text-xs text-white/50 line-clamp-2 mt-0.5">{form.description || 'Task description appears here...'}</p>
              <div className="flex items-center gap-2 mt-2">
                <Badge color="accent" size="sm">
                  <FCXCoin size={12} />
                  {reward > 0 ? formatFCX(reward) : '0.00'} FCX
                </Badge>
                <span className="text-[10px] text-white/40 capitalize">{cat?.label ?? 'Custom'}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 mt-2 pt-2 border-t border-white/5 text-[10px] text-white/40">
            <span className="flex items-center gap-1"><Users className="w-3 h-3" />{form.max_participants || 0} max</span>
            <span className="flex items-center gap-1"><DollarSign className="w-3 h-3" />{formatFCX(estimatedCost)} est.</span>
            {form.url && <span className="flex items-center gap-1"><Link2 className="w-3 h-3" />Has link</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// SHARED COMPONENTS
// ============================================================
function SectionTitle({ icon: Icon, title, subtitle }: { icon: typeof FileText; title: string; subtitle: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-xl bg-fcx-500/10 flex items-center justify-center">
        <Icon className="w-5 h-5 text-fcx-400" />
      </div>
      <div>
        <h3 className="text-base font-bold text-white">{title}</h3>
        <p className="text-xs text-white/50">{subtitle}</p>
      </div>
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-xs text-white/50 mb-1.5 block">
        {label}{required && <span className="text-error-400 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

function CharCount({ value, max }: { value: number; max: number }) {
  return (
    <p className={`text-[10px] text-right mt-0.5 ${value > max * 0.9 ? 'text-warning-400' : 'text-white/30'}`}>
      {value}/{max}
    </p>
  );
}

function Row({ label, value, bold, valueColor }: { label: string; value: string; bold?: boolean; valueColor?: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-white/50 text-xs">{label}</span>
      <span className={`${bold ? 'font-bold' : 'font-medium'} ${valueColor ?? 'text-white/80'} text-xs`}>{value}</span>
    </div>
  );
}
