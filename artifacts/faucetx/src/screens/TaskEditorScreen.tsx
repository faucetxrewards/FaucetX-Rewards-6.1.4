import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  DollarSign,
  Eye,
  FileText,
  Globe,
  Hash,
  Link2,
  Lock,
  Monitor,
  PlayCircle,
  Save,
  Send,
  Shield,
  Smartphone,
  Tablet,
  Target,
  Upload,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { formatFCX, formatUSD } from '../lib/format';
import { haptic, hapticNotify } from '../lib/telegram';
import { showToast } from '../components/ui/Toast';
import { Badge } from '../components/ui';
import { FCXAmount } from '../components/FCXAmount';
import { FCXCoin } from '../components/FCXCoin';
import { DEFAULT_TELEGRAM_TASK_BANNER, fetchTaskVerificationSecretStatus, saveTaskVerificationSecrets, testTelegramBotConnection as testBotAccess } from '../lib/tasks';
import type {
  Advertiser,
  BuilderVerificationMethod,
  SponsoredTask,
  SponsoredTaskConfig,
  TaskCategory,
} from '../lib/types';

const CATEGORIES: { key: TaskCategory; label: string; desc: string; icon: typeof Globe }[] = [
  { key: 'telegram_join', label: 'Community', desc: 'Channels and groups', icon: Send },
  { key: 'website_visit', label: 'Website', desc: 'Landing pages and content', icon: Globe },
  { key: 'app_install', label: 'App', desc: 'Mobile installs', icon: Smartphone },
  { key: 'social_follow', label: 'Social', desc: 'Profiles and creators', icon: Users },
  { key: 'survey', label: 'Research', desc: 'Surveys and feedback', icon: FileText },
  { key: 'custom', label: 'Other', desc: 'A custom user action', icon: Hash },
];

const PLATFORMS = [
  { key: 'telegram', label: 'Telegram', icon: Send },
  { key: 'web', label: 'Web', icon: Globe },
  { key: 'mobile', label: 'Mobile app', icon: Smartphone },
  { key: 'social', label: 'Social network', icon: Users },
];

const SUBCATEGORIES: Record<string, string[]> = {
  telegram: ['Channel join', 'Group join', 'Bot interaction'],
  web: ['Landing page', 'Product page', 'Content read'],
  mobile: ['App install', 'App registration', 'Feature trial'],
  social: ['Follow profile', 'Like or react', 'Share post'],
};

const VERIFICATION_METHODS: { key: BuilderVerificationMethod; label: string; desc: string; icon: typeof Shield }[] = [
  { key: 'automatic', label: 'Automatic verification', desc: 'Confirm completion instantly from the action.', icon: Zap },
  { key: 'manual', label: 'Manual review', desc: 'Participants submit proof for an admin to review.', icon: Eye },
  { key: 'completion_threshold', label: 'Completion threshold', desc: 'Require a minimum watch time before rewarding.', icon: PlayCircle },
  { key: 'screenshot_proof', label: 'Screenshot proof', desc: 'Participants submit a screenshot for review.', icon: FileText },
  { key: 'secret_code', label: 'Secret code', desc: 'Participants enter a code shown after the action.', icon: Lock },
  { key: 'postback', label: 'Postback / API', desc: 'Credit only after a provider confirms completion.', icon: Link2 },
];

const COUNTRIES = [
  { code: 'US', name: 'United States' }, { code: 'GB', name: 'United Kingdom' },
  { code: 'IN', name: 'India' }, { code: 'NG', name: 'Nigeria' }, { code: 'BR', name: 'Brazil' },
  { code: 'ID', name: 'Indonesia' }, { code: 'RU', name: 'Russia' }, { code: 'PH', name: 'Philippines' },
  { code: 'VN', name: 'Vietnam' }, { code: 'TR', name: 'Turkey' }, { code: 'PK', name: 'Pakistan' },
  { code: 'BD', name: 'Bangladesh' }, { code: 'EG', name: 'Egypt' }, { code: 'KE', name: 'Kenya' },
  { code: 'GH', name: 'Ghana' }, { code: 'ZA', name: 'South Africa' }, { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' }, { code: 'UA', name: 'Ukraine' }, { code: 'TH', name: 'Thailand' },
];

const DEVICES = [
  { key: 'mobile', label: 'Mobile', icon: Smartphone },
  { key: 'desktop', label: 'Desktop', icon: Monitor },
  { key: 'tablet', label: 'Tablet', icon: Tablet },
];

type PlatformKey = 'telegram' | 'web' | 'mobile' | 'social';
type TaskExperience = 'watch_earn';

interface TaskFormData {
  title: string;
  description: string;
  platform: PlatformKey;
  subcategory: string;
  category: TaskCategory;
  task_experience: TaskExperience;
  url: string;
  banner_image: string;
  reward_per_user: string;
  bonus_reward: string;
  budget: string;
  max_participants: string;
  daily_user_limit: string;
  estimated_completion_minutes: string;
  starts_at: string;
  ends_at: string;
  country_targeting: string[];
  device_targeting: string[];
  audience: SponsoredTaskConfig['targeting']['audience'];
  user_limit: string;
  verification_method: BuilderVerificationMethod;
  proof_mode: 'text' | 'image' | 'both';
  secret_code: string;
  completion_threshold_seconds: string;
  postback_url: string;
  postback_secret: string;
  telegram_chat_id: string;
  telegram_chat_type: string;
  telegram_join_url: string;
  telegram_membership_status: string;
  telegram_auto_verification_enabled: boolean;
  completion_challenge: string;
  allow_repeats: boolean;
  max_repeats: string;
  instructions: string;
}

const defaultStart = () => new Date(Date.now() + 60_000).toISOString().slice(0, 16);

const DEFAULT_FORM: TaskFormData = {
  title: '',
  description: '',
  platform: 'telegram',
  subcategory: 'Channel join',
  category: 'telegram_join',
  task_experience: 'watch_earn',
  url: '',
  banner_image: DEFAULT_TELEGRAM_TASK_BANNER,
  reward_per_user: '',
  bonus_reward: '0',
  budget: '',
  max_participants: '',
  daily_user_limit: '',
  estimated_completion_minutes: '1',
  starts_at: defaultStart(),
  ends_at: '',
  country_targeting: [],
  device_targeting: [],
  audience: 'all',
  user_limit: '',
  verification_method: 'completion_threshold',
  proof_mode: 'image',
  secret_code: '',
  completion_threshold_seconds: '30',
  postback_url: '',
  postback_secret: '',
  telegram_chat_id: '',
  telegram_chat_type: 'channel',
  telegram_join_url: '',
  telegram_membership_status: 'any_member',
  telegram_auto_verification_enabled: false,
  completion_challenge: '',
  allow_repeats: false,
  max_repeats: '',
  instructions: '',
};

function platformForCategory(category: TaskCategory): PlatformKey {
  if (category === 'telegram_join') return 'telegram';
  if (category === 'app_install') return 'mobile';
  if (category === 'social_follow') return 'social';
  return 'web';
}

function subcategoryForCategory(category: TaskCategory): string {
  const platform = platformForCategory(category);
  return SUBCATEGORIES[platform][0];
}

function taskToForm(task: SponsoredTask): TaskFormData {
  const platform = platformForCategory(task.category);
  const config = task.task_config;
  const legacyMethod: BuilderVerificationMethod = task.verification_method === 'secret_code'
    ? 'secret_code'
    : task.verification_method === 'proof_upload'
    ? 'screenshot_proof'
    : task.verification_method === 'manual'
    ? 'screenshot_proof'
    : 'automatic';
  return {
    ...DEFAULT_FORM,
    title: task.title,
    description: task.description ?? '',
    platform,
    subcategory: subcategoryForCategory(task.category),
    category: task.category,
    url: task.url ?? '',
    banner_image: task.banner_image ?? (task.category === 'telegram_join' ? DEFAULT_TELEGRAM_TASK_BANNER : ''),
    reward_per_user: Math.max(0, task.reward_amount - (config?.reward.bonus_amount ?? 0)).toString(),
    bonus_reward: config?.reward.bonus_amount?.toString() ?? '0',
    budget: task.budget.toString(),
    max_participants: task.max_participants.toString(),
    daily_user_limit: config?.reward.daily_user_limit?.toString() ?? '',
    estimated_completion_minutes: config?.reward.estimated_completion_minutes?.toString() ?? '1',
    starts_at: task.starts_at ? new Date(task.starts_at).toISOString().slice(0, 16) : defaultStart(),
    ends_at: task.expires_at ? new Date(task.expires_at).toISOString().slice(0, 16) : '',
    country_targeting: task.country_targeting ?? [],
    device_targeting: task.device_targeting ?? [],
    audience: config?.targeting.audience ?? 'all',
    user_limit: config?.targeting.user_limit?.toString() ?? '',
    verification_method: config?.verification.method ?? legacyMethod,
    proof_mode: config?.verification.proof_mode ?? 'image',
    // Credentials are intentionally write-only. The server returns only
    // configured/not-configured status, never the existing value.
    secret_code: '',
    completion_threshold_seconds: config?.verification.completion_threshold_seconds?.toString() ?? '30',
    postback_url: config?.verification.postback_url ?? '',
    postback_secret: '',
    telegram_chat_id: config?.verification.telegram_chat_id ?? '',
    telegram_chat_type: (config?.verification.telegram_chat_type as string) ?? 'channel',
    telegram_join_url: (config?.verification.telegram_join_url as string) ?? '',
    telegram_membership_status: (config?.verification.telegram_membership_status as string) ?? 'any_member',
    telegram_auto_verification_enabled: config?.verification.telegram_auto_verification_enabled ?? false,
    completion_challenge: '',
    allow_repeats: config?.reward.allow_repeats ?? false,
    max_repeats: config?.reward.max_repeats?.toString() ?? '',
    instructions: task.instructions ?? '',
  };
}

type UpdateForm = <K extends keyof TaskFormData>(key: K, value: TaskFormData[K]) => void;
type SectionKey = 'basics' | 'audience' | 'verification' | 'budget';

export function TaskEditorScreen({
  advertiser,
  task,
  onBack,
  onSaved,
  adminMode = false,
}: {
  advertiser?: Advertiser;
  task?: SponsoredTask;
  onBack: () => void;
  onSaved: () => void;
  adminMode?: boolean;
}) {
  const { settings } = useAuth();
  const [form, setForm] = useState<TaskFormData>(task ? taskToForm(task) : DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [credentialStatus, setCredentialStatus] = useState({
    secret_code_configured: false,
    postback_secret_configured: false,
    completion_challenge_configured: false,
  });
  const [telegramBotStatus, setTelegramBotStatus] = useState<{
    status: 'idle' | 'checking' | 'success' | 'error' | null;
    message: string | null;
    lastChecked: string | null;
  }>({
    status: null,
    message: null,
    lastChecked: null,
  });
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    basics: true,
    audience: true,
    verification: false,
    budget: true,
  });
  const previewRef = useRef<HTMLDivElement>(null);
  const editing = Boolean(task);

  useEffect(() => {
    let current = true;
    setCredentialStatus({
      secret_code_configured: false,
      postback_secret_configured: false,
      completion_challenge_configured: false,
    });
    if (task) {
      setForm(taskToForm(task));
      void fetchTaskVerificationSecretStatus(task.id).then(({ data }) => {
        if (!current || !data || typeof data !== 'object') return;
        const status = data as Record<string, unknown>;
        setCredentialStatus({
          secret_code_configured: status.secret_code_configured === true,
          postback_secret_configured: status.postback_secret_configured === true,
          completion_challenge_configured: status.completion_challenge_configured === true,
        });
      });
    }
    return () => {
      current = false;
    };
  }, [task]);

  const update: UpdateForm = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));
  const reward = Number.parseFloat(form.reward_per_user) || 0;
  const bonus = Number.parseFloat(form.bonus_reward) || 0;
  const maxParticipants = Number.parseInt(form.max_participants, 10) || 0;
  const budget = Number.parseFloat(form.budget) || 0;
  const dailyUserLimit = Number.parseInt(form.daily_user_limit, 10) || 0;
  const userLimit = Number.parseInt(form.user_limit, 10) || 0;
  const estimatedCost = (reward + bonus) * maxParticipants;
  const walletBalance = adminMode ? Number.POSITIVE_INFINITY : (advertiser?.wallet_balance ?? 0);
  const canAfford = adminMode || estimatedCost <= walletBalance;
  const exchangeRate = settings?.exchange_rate_fcx_usd ?? 0;
  const estimatedCostUsd = estimatedCost * exchangeRate;
  const category = CATEGORIES.find((item) => item.key === form.category);
  const completion = [
    form.title.trim().length >= 3,
    form.description.trim().length >= 10,
    Boolean(form.url.trim()) && isHttpUrl(form.url),
    reward > 0 && maxParticipants > 0 && budget >= estimatedCost && estimatedCost > 0,
    Boolean(form.starts_at),
  ].filter(Boolean).length;

  const formValid = form.title.trim().length >= 3
    && form.description.trim().length >= 10
    && Boolean(form.url.trim())
    && isHttpUrl(form.url)
    && Boolean(form.starts_at)
    && reward > 0
    && maxParticipants > 0
    && bonus >= 0
    && budget >= estimatedCost
    && estimatedCost > 0
    && (!dailyUserLimit || dailyUserLimit <= maxParticipants)
    && (!userLimit || userLimit <= maxParticipants)
    && Number(form.estimated_completion_minutes) > 0
    && (form.verification_method !== 'secret_code'
      || form.secret_code.trim().length >= 3
      || (editing && credentialStatus.secret_code_configured))
    && (form.verification_method !== 'postback' || isHttpUrl(form.postback_url))
    && canAfford
    ;

  function toggleSection(section: SectionKey) {
    haptic('light');
    setOpenSections((previous) => ({ ...previous, [section]: !previous[section] }));
  }

  function scrollToPreview() {
    haptic('light');
    previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function buildInsert(status: 'draft' | 'pending_approval' | 'active') {
    const legacyVerificationMethod = form.verification_method === 'secret_code'
      ? 'secret_code'
      : form.verification_method === 'screenshot_proof'
      ? 'proof_upload'
      : form.verification_method === 'postback' || form.verification_method === 'completion_threshold'
      ? 'automatic'
      : form.verification_method;
    return {
      advertiser_id: adminMode ? task?.advertiser_id ?? null : advertiser?.id ?? task?.advertiser_id ?? null,
      title: form.title.trim(),
      description: form.description.trim(),
      category: form.category,
      url: form.url.trim() || null,
      banner_image: form.banner_image.trim() || null,
      reward_amount: reward + bonus,
      task_config: {
        version: 1,
        experience: form.task_experience,
        platform: form.platform,
        subcategory: form.subcategory,
        reward: {
          bonus_amount: bonus,
          daily_user_limit: dailyUserLimit || null,
          estimated_completion_minutes: Math.max(1, Number(form.estimated_completion_minutes) || 1),
          allow_repeats: form.allow_repeats,
          max_repeats: form.allow_repeats ? (Number.parseInt(form.max_repeats, 10) || null) : null,
        },
        targeting: {
          countries: form.country_targeting,
          devices: form.device_targeting,
          audience: form.audience,
          user_limit: userLimit || null,
        },
        verification: {
          method: form.verification_method,
          proof_mode: form.verification_method === 'manual'
            ? form.proof_mode
            : form.verification_method === 'screenshot_proof' ? 'image' : null,
          completion_threshold_seconds: Math.max(0, Number.parseInt(form.completion_threshold_seconds, 10) || 0),
          secret_code: null,
          postback_url: form.verification_method === 'postback' ? form.postback_url.trim() : null,
          postback_secret: null,
          telegram_chat_id: form.platform === 'telegram' ? form.telegram_chat_id.trim() || null : null,
          telegram_chat_type: form.platform === 'telegram' ? form.telegram_chat_type as 'channel' | 'group' | 'supergroup' : null,
          telegram_join_url: form.platform === 'telegram' ? form.telegram_join_url.trim() || null : null,
          telegram_membership_status: form.platform === 'telegram' ? form.telegram_membership_status as 'any_member' | 'member_only' : null,
          telegram_auto_verification_enabled: form.platform === 'telegram' ? form.telegram_auto_verification_enabled : false,
          completion_challenge: null,
        },
      } satisfies SponsoredTaskConfig,
      budget,
      target_count: maxParticipants,
      max_participants: maxParticipants,
      task_type: categoryToTaskType(form.category),
      verification_method: legacyVerificationMethod,
      secret_code: null,
      instructions: form.instructions.trim() || null,
      starts_at: form.starts_at ? new Date(form.starts_at).toISOString() : null,
      expires_at: form.ends_at ? new Date(form.ends_at).toISOString() : null,
      country_targeting: form.country_targeting.length > 0 ? form.country_targeting : null,
      device_targeting: form.device_targeting.length > 0 ? form.device_targeting : null,
      status,
    };
  }

  async function persist(status: 'draft' | 'pending_approval' | 'active') {
    const payload = buildInsert(status);
    let taskId = task?.id;
    if (taskId) {
      const { error } = await supabase.from('sponsored_tasks').update(payload).eq('id', taskId);
      if (error) throw error;
    } else {
      const { data, error } = await supabase.from('sponsored_tasks').insert(payload).select('id').single();
      if (error) throw error;
      taskId = data?.id;
    }
    if (!taskId) throw new Error('Task was saved without an ID');
    const needsCredentialSave = form.verification_method === 'secret_code'
      || form.verification_method === 'postback'
      || Boolean(form.completion_challenge.trim())
      || credentialStatus.secret_code_configured
      || credentialStatus.postback_secret_configured
      || credentialStatus.completion_challenge_configured;
    if (needsCredentialSave) {
      const { data: secretData, error: secretError } = await saveTaskVerificationSecrets(taskId, form.verification_method, {
        secretCode: form.secret_code.trim() || null,
        postbackSecret: form.postback_secret.trim() || null,
        completionChallenge: form.completion_challenge.trim() || null,
      });
      if (secretError) throw secretError;
      if (secretData && typeof secretData === 'object') {
        const statusData = secretData as Record<string, unknown>;
        if (statusData.success === false) {
          throw new Error(typeof statusData.error === 'string' ? statusData.error : 'Verification settings could not be saved');
        }
        setCredentialStatus({
          secret_code_configured: statusData.secret_code_configured === true,
          postback_secret_configured: statusData.postback_secret_configured === true,
          completion_challenge_configured: statusData.completion_challenge_configured === true,
        });
      }
    }
  }

  async function saveDraft() {
    haptic('medium');
    setSaving(true);
    try {
      await persist('draft');
      hapticNotify('success');
      showToast('success', editing ? 'Draft updated' : 'Draft saved', editing ? 'Your campaign draft has been updated.' : 'Your campaign has been saved as a draft.');
      onSaved();
    } catch (error) {
      hapticNotify('error');
      showToast('error', 'Save failed', error instanceof Error && error.message ? error.message : 'Could not save draft. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function testTelegramBotConnection() {
    if (!form.telegram_chat_id.trim()) {
      showToast('warning', 'Enter Telegram Chat ID', 'Provide a chat ID before testing the connection.');
      return;
    }
    setTelegramBotStatus({ status: 'checking', message: 'Testing bot access...', lastChecked: null });
    haptic('medium');
    try {
      const result = await testBotAccess(form.telegram_chat_id.trim());
      const data = result && typeof result === 'object' && 'data' in result ? (result as { data?: Record<string, unknown> }).data : undefined;
      const error = result && typeof result === 'object' && 'error' in result ? (result as { error?: unknown }).error : undefined;
      const rawErrorMessage = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
      const functionUnavailable = /failed to send a request to the edge function|requested function was not found/i.test(rawErrorMessage);
      const telegramError = functionUnavailable
        ? 'The test-telegram-bot Edge Function is not deployed to the configured Supabase project.'
        : typeof data?.details === 'string' && data.details.trim()
        ? data.details.trim()
        : rawErrorMessage
        ? rawErrorMessage
        : null;
      const accessMessage = telegramError
        ? `Telegram: ${telegramError}`
        : 'Telegram did not return access details. Check that the deployed verification bot token is correct.';
      if (error) {
        setTelegramBotStatus({
          status: 'error',
          message: accessMessage,
          lastChecked: new Date().toISOString(),
        });
        showToast('error', 'Telegram connection failed', accessMessage);
        hapticNotify('error');
      } else if (data?.ok) {
        const detectedChatType = data.chat_type === 'channel' || data.chat_type === 'group' || data.chat_type === 'supergroup'
          ? data.chat_type
          : null;
        const detectedChatTitle = typeof data.chat_title === 'string' && data.chat_title.trim()
          ? data.chat_title.trim()
          : null;
        if (detectedChatType) update('telegram_chat_type', detectedChatType);
        setTelegramBotStatus({
          status: 'success',
          message: `Automatic verification ready. Detected ${detectedChatTitle ? `${detectedChatTitle} (${detectedChatType ?? 'chat'})` : `Telegram ${detectedChatType ?? 'chat'}`}.`,
          lastChecked: new Date().toISOString(),
        });
        update('telegram_auto_verification_enabled', true);
        showToast('success', 'Automatic verification ready', `Bot has access to this Telegram ${detectedChatType ?? 'chat'}.`);
        hapticNotify('success');
      } else {
        setTelegramBotStatus({
          status: 'error',
          message: accessMessage,
          lastChecked: new Date().toISOString(),
        });
        showToast('error', 'Verification unavailable', accessMessage);
        hapticNotify('error');
      }
    } catch (error) {
      setTelegramBotStatus({
        status: 'error',
        message: 'Connection test failed. Please try again.',
        lastChecked: new Date().toISOString(),
      });
      showToast('error', 'Test failed', error instanceof Error ? error.message : 'Could not test the connection.');
      hapticNotify('error');
    }
  }

  async function submitForApproval() {
    if (!formValid) {
      hapticNotify('warning');
      showToast('error', 'Finish the required fields', 'Add a title, description, schedule, reward, participant limit, and budget before submitting.');
      setOpenSections({ basics: true, audience: true, verification: true, budget: true });
      return;
    }
    if (!adminMode && !canAfford) {
      hapticNotify('error');
      showToast('error', 'Insufficient balance', `You need at least ${formatFCX(estimatedCost)} FCX (${formatUSD(estimatedCostUsd)}) in your ad wallet.`);
      return;
    }
    haptic('medium');
    setSubmitting(true);
    try {
      const status = adminMode ? 'active' : 'pending_approval';
      await persist(status);
      hapticNotify('success');
      showToast('success', adminMode ? 'Task published' : 'Submitted for review', adminMode ? 'The sponsored task is now live.' : 'Your campaign is pending admin review.');
      onSaved();
    } catch (error) {
      hapticNotify('error');
      showToast(
        'error',
        adminMode ? 'Publish failed' : 'Submission failed',
        error instanceof Error && error.message ? error.message : 'Could not save the task. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-[calc(100dvh-1rem)] pb-28 text-white animate-fade-in">
      <header className="mb-6 flex items-start gap-3 border-b border-card2 pb-5">
        <button
          type="button"
          onClick={onBack}
          data-testid="button-back-task-editor"
          aria-label="Back to campaigns"
          className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cardLine bg-cardRaised text-brand-violet transition hover:text-white active:scale-95"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted">Campaign builder</span>
            {editing && <Badge color="neutral" size="sm">Editing draft</Badge>}
          </div>
          <h1 data-testid="text-task-editor-title" className="text-[26px] font-extrabold leading-tight tracking-[-0.03em] text-white">
            {adminMode ? (editing ? 'Edit sponsored task' : 'Create sponsored task') : (editing ? 'Edit campaign' : 'Build a campaign')}
          </h1>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
            Shape a clear action, put the right reward behind it, and send it to the FaucetX audience.
          </p>
        </div>
        <button
          type="button"
          onClick={saveDraft}
          disabled={saving}
          data-testid="button-save-draft-header"
          className="hidden shrink-0 items-center gap-2 rounded-xl border border-cardLine bg-cardRaised px-3 py-2 text-xs font-bold text-white transition hover:text-white disabled:cursor-not-allowed disabled:opacity-50 sm:flex"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving' : 'Save draft'}
        </button>
      </header>

      <div className="mb-6 grid grid-cols-3 gap-2 rounded-2xl border border-cardLine bg-card p-3">
        <div className="border-r border-card2 pr-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Progress</p>
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-cardRaised">
              <div className="h-full rounded-full bg-brand-cyan transition-all duration-300" style={{ width: `${(completion / 5) * 100}%` }} />
            </div>
            <span data-testid="text-builder-progress" className="text-xs font-bold text-muted">{completion}/5</span>
          </div>
        </div>
        <div className="border-r border-card2 px-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Experience</p>
          <p className="mt-1.5 text-sm font-bold text-brand-violet">Watch &amp; Earn</p>
        </div>
        <div className="pl-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Est. spend</p>
          <p data-testid="text-estimated-cost-top" className="mt-1.5 truncate text-sm font-bold text-brand-violet">{formatFCX(estimatedCost)} FCX</p>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <main className="min-w-0 space-y-4">
          <EditorSection
            section="basics"
            icon={FileText}
            eyebrow="01 / Foundation"
            title="Basic information"
            subtitle="Give the task a crisp promise users can understand in one glance."
            open={openSections.basics}
            onToggle={toggleSection}
          >
            <BasicsSection form={form} update={update} />
          </EditorSection>

          <EditorSection
            section="audience"
            icon={Target}
            eyebrow="02 / Reach"
            title="Audience, platform & schedule"
            subtitle="Choose where the action lives, who can see it, and when it runs."
            open={openSections.audience}
            onToggle={toggleSection}
          >
            <AudienceSection form={form} update={update} />
          </EditorSection>

          <EditorSection
            section="verification"
            icon={Shield}
            eyebrow="03 / Trust"
            title="Verification configuration"
            subtitle="Protect the budget with a completion check that fits the action."
            open={openSections.verification}
            onToggle={toggleSection}
          >
            <VerificationSection 
              form={form} 
              update={update} 
              credentialStatus={credentialStatus} 
              telegramBotStatus={telegramBotStatus}
              onTestTelegramConnection={testTelegramBotConnection}
              testing={testing}
            />
          </EditorSection>

          <EditorSection
            section="budget"
            icon={DollarSign}
            eyebrow="04 / Payout"
            title="Reward & budget settings"
            subtitle="Set the FCX incentive, delivery limit, and campaign ceiling."
            open={openSections.budget}
            onToggle={toggleSection}
          >
           <BudgetSection
              form={form}
              update={update}
               reward={reward + bonus}
              maxParticipants={maxParticipants}
              budget={budget}
              estimatedCost={estimatedCost}
              estimatedCostUsd={estimatedCostUsd}
              walletBalance={walletBalance}
              canAfford={canAfford}
              adminMode={adminMode}
            />
          </EditorSection>
        </main>

        <aside ref={previewRef} className="min-w-0 scroll-mt-5 lg:sticky lg:top-4">
           <CampaignPreview form={form} reward={reward + bonus} estimatedCost={estimatedCost} category={category} />
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-cardLine bg-card px-4 py-3 backdrop-blur-xl safe-bottom">
        <div className="mx-auto flex max-w-6xl items-center gap-2 sm:gap-3">
          <div className="hidden flex-1 items-center gap-2 text-xs text-muted md:flex">
            <div className={`h-2 w-2 rounded-full ${formValid ? 'bg-brand-success' : 'bg-brand-violet/15'}`} />
            {formValid ? 'Ready to submit' : 'Complete required fields to submit'}
          </div>
          <button
            type="button"
            onClick={saveDraft}
            disabled={saving}
            data-testid="button-save-draft"
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-cardLine bg-cardRaised px-3 py-3 text-xs font-bold text-muted transition hover:text-white disabled:opacity-50 sm:flex-none sm:px-4"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Saving' : 'Save draft'}</span>
          </button>
          <button
            type="button"
            onClick={scrollToPreview}
            data-testid="button-preview-task"
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-cardLine bg-card px-3 py-3 text-xs font-bold text-muted transition hover:bg-cardRaised hover:text-white sm:flex-none sm:px-4"
          >
            <Eye className="h-4 w-4" />
            <span>Preview</span>
          </button>
          <button
            type="button"
            onClick={submitForApproval}
            disabled={submitting}
            data-testid="button-submit-review"
            className="flex flex-[1.35] items-center justify-center gap-2 rounded-xl bg-btn px-3 py-3 text-xs font-extrabold text-white transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none sm:px-5"
          >
            <Send className="h-4 w-4" />
            <span>{submitting ? 'Submitting' : adminMode ? 'Publish task' : 'Submit for review'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function categoryToTaskType(category: TaskCategory): string {
  switch (category) {
    case 'telegram_join': return 'join';
    case 'website_visit': return 'visit';
    case 'app_install': return 'custom';
    case 'social_follow': return 'follow';
    default: return 'custom';
  }
}

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function EditorSection({
  section,
  icon: Icon,
  eyebrow,
  title,
  subtitle,
  open,
  onToggle,
  children,
}: {
  section: SectionKey;
  icon: typeof FileText;
  eyebrow: string;
  title: string;
  subtitle: string;
  open: boolean;
  onToggle: (section: SectionKey) => void;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-cardLine bg-card">
      <button
        type="button"
        onClick={() => onToggle(section)}
        data-testid={`button-toggle-section-${section}`}
        className="flex w-full items-center gap-3 px-4 py-4 text-left transition hover:bg-cardRaised sm:px-5"
      >
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-violet/15 text-brand-violet">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">{eyebrow}</p>
          <h2 className="mt-0.5 text-base font-extrabold tracking-[-0.015em] text-white">{title}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{subtitle}</p>
        </div>
        <span className="rounded-lg border border-cardLine p-1.5 text-muted md:hidden">
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>
      <div className={`${open ? 'block' : 'hidden'} border-t border-card2 px-4 py-5 sm:px-5 md:block`}>
        {children}
      </div>
    </section>
  );
}

function BasicsSection({ form, update }: { form: TaskFormData; update: UpdateForm }) {
  const [uploading, setUploading] = useState(false);

  async function uploadBanner(file: File) {
    if (!file.type.startsWith('image/')) {
      showToast('error', 'Invalid image', 'Choose a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast('error', 'Image is too large', 'Banner images must be 5 MB or smaller.');
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Could not read image dimensions'));
        image.src = objectUrl;
      });
      const sourceWidth = image.naturalWidth;
      const sourceHeight = image.naturalHeight;
      const sourceRatio = sourceWidth / sourceHeight;
      const cropWidth = sourceRatio > 2 ? sourceHeight * 2 : sourceWidth;
      const cropHeight = sourceRatio > 2 ? sourceHeight : sourceWidth / 2;
      const outputWidth = Math.min(Math.round(cropWidth), 1600);
      const outputHeight = outputWidth / 2;
      const canvas = document.createElement('canvas');
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not prepare image for upload');
      context.drawImage(
        image,
        (sourceWidth - cropWidth) / 2,
        (sourceHeight - cropHeight) / 2,
        cropWidth,
        cropHeight,
        0,
        0,
        outputWidth,
        outputHeight,
      );
      const normalizedBanner = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Could not encode image for upload'));
        }, 'image/jpeg', 0.9);
      });
      setUploading(true);
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error('Not authenticated');
      const path = `${user.id}/${crypto.randomUUID()}.jpg`;
      const { error } = await supabase.storage.from('task-banners').upload(path, normalizedBanner, {
        cacheControl: '31536000',
        contentType: 'image/jpeg',
        upsert: false,
      });
      if (error) throw error;
      const { data } = supabase.storage.from('task-banners').getPublicUrl(path);
      update('banner_image', data.publicUrl);
      hapticNotify('success');
    } catch (error) {
      hapticNotify('error');
      const message = error instanceof Error ? error.message : 'Unknown upload error';
      console.error('Banner upload failed:', error);
      const detail = message.toLowerCase().includes('bucket not found')
        ? 'The banner storage bucket is not configured. Apply the latest Supabase migration.'
        : message.toLowerCase().includes('row-level security') || message.toLowerCase().includes('unauthorized')
        ? 'Your upload permission is not configured. Apply the latest Supabase migration.'
        : 'Could not upload the banner image. Please try again.';
      showToast('error', 'Upload failed', detail);
    } finally {
      URL.revokeObjectURL(objectUrl);
      setUploading(false);
    }
  }

  function selectPlatform(platform: PlatformKey) {
    const firstSubcategory = SUBCATEGORIES[platform][0];
    const categoryForPlatform: Record<PlatformKey, TaskCategory> = {
      telegram: 'telegram_join',
      web: 'website_visit',
      mobile: 'app_install',
      social: 'social_follow',
    };
    haptic('light');
    update('platform', platform);
    update('subcategory', firstSubcategory);
    update('category', categoryForPlatform[platform]);
    update('verification_method', platform === 'telegram' ? 'automatic' : 'completion_threshold');
    if (platform === 'telegram' && !form.banner_image) {
      update('banner_image', DEFAULT_TELEGRAM_TASK_BANNER);
    } else if (platform !== 'telegram' && form.banner_image === DEFAULT_TELEGRAM_TASK_BANNER) {
      update('banner_image', '');
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-5 md:grid-cols-[minmax(0,1.35fr)_minmax(220px,0.65fr)]">
        <div className="space-y-5">
          <Field label="Task title" required hint={`${form.title.length}/80`}>
            <input
              value={form.title}
              onChange={(event) => update('title', event.target.value)}
              placeholder="Invite people to your new product"
              maxLength={80}
              data-testid="input-task-title"
              className="input-field"
            />
          </Field>
          <Field label="Description" required hint={`${form.description.length}/300`}>
            <textarea
              value={form.description}
              onChange={(event) => update('description', event.target.value)}
              placeholder="Tell participants exactly what they will do and why it matters."
              maxLength={300}
              rows={4}
              data-testid="input-task-description"
              className="input-field resize-none"
            />
          </Field>
        </div>
        <div className="rounded-xl border border-cardLine bg-cardRaised p-4">
          <div className="mb-3 flex items-start gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-violet/15 text-brand-violet"><PlayCircle className="h-4 w-4" /></div>
            <div>
              <p className="text-xs font-bold text-white">Watch &amp; Earn</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">A single, reward-led action built for high-intent participants.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => update('task_experience', 'watch_earn')}
            data-testid="button-task-type-watch-earn"
            className="flex w-full items-center justify-between rounded-lg border border-cardLine bg-card px-3 py-2.5 text-left text-xs font-bold text-white"
          >
            <span>Watch &amp; Earn task type</span>
            <Check className="h-4 w-4 text-brand-violet" />
          </button>
        </div>
      </div>

      <Field label="Platform">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PLATFORMS.map((platform) => {
            const Icon = platform.icon;
            const active = form.platform === platform.key;
            return (
              <button
                type="button"
                key={platform.key}
                onClick={() => selectPlatform(platform.key as PlatformKey)}
                data-testid={`button-platform-${platform.key}`}
                className={`flex items-center gap-2 rounded-xl border px-3 py-3 text-left text-xs font-bold transition ${active ? 'border-violetLine bg-brand-violet/15 text-white' : 'border-cardLine bg-cardRaised text-muted'}`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-brand-violet' : 'text-muted'}`} />
                <span>{platform.label}</span>
              </button>
            );
          })}
        </div>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          <select
            value={form.category}
            onChange={(event) => {
              const next = event.target.value as TaskCategory;
              update('category', next);
              update('platform', platformForCategory(next));
              update('subcategory', subcategoryForCategory(next));
              update('verification_method', next === 'telegram_join' ? 'automatic' : next === 'survey' ? 'postback' : next === 'website_visit' ? 'completion_threshold' : 'manual');
              if (next === 'telegram_join' && !form.banner_image) {
                update('banner_image', DEFAULT_TELEGRAM_TASK_BANNER);
              } else if (next !== 'telegram_join' && form.banner_image === DEFAULT_TELEGRAM_TASK_BANNER) {
                update('banner_image', '');
              }
            }}
            data-testid="select-task-category"
            className="input-field appearance-none"
          >
            {CATEGORIES.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </Field>
        <Field label="Subcategory">
          <select
            value={form.subcategory}
            onChange={(event) => update('subcategory', event.target.value)}
            data-testid="select-task-subcategory"
            className="input-field appearance-none"
          >
            {SUBCATEGORIES[form.platform].map((subcategory) => <option key={subcategory} value={subcategory}>{subcategory}</option>)}
          </select>
        </Field>
      </div>

      <Field label="Destination URL" hint="Where the action happens">
        <div className="relative">
          <Link2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            value={form.url}
            onChange={(event) => update('url', event.target.value)}
            placeholder="https://t.me/yourchannel"
            data-testid="input-task-url"
            className="input-field pl-10"
          />
        </div>
      </Field>

      <Field label="Campaign banner" hint="Automatically fitted to 2:1 · up to 5 MB">
        {form.banner_image ? (
          <div className="relative overflow-hidden rounded-xl border border-cardLine">
            <img src={form.banner_image} alt="Campaign banner preview" className="aspect-[2/1] w-full object-cover" />
            <button
              type="button"
              onClick={() => update('banner_image', '')}
              data-testid="button-remove-banner"
              aria-label="Remove campaign banner"
              className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-lg bg-card text-white transition hover:bg-brand-violet/15"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <label className="flex aspect-[2/1] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-cardLine bg-card text-center text-muted transition hover:bg-cardRaised">
            <Upload className="h-6 w-6 text-muted" />
            <span className="text-xs font-bold">{uploading ? 'Uploading banner' : 'Upload a banner'}</span>
            <span className="text-[10px] text-muted">PNG, JPEG or WebP</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploading}
              data-testid="input-banner-upload"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void uploadBanner(file);
              }}
            />
          </label>
        )}
        <input
          value={form.banner_image}
          onChange={(event) => update('banner_image', event.target.value)}
          placeholder="Or paste an image URL"
          data-testid="input-banner-url"
          className="input-field mt-2 text-xs"
        />
      </Field>
    </div>
  );
}

function AudienceSection({ form, update }: { form: TaskFormData; update: UpdateForm }) {
  function toggleCountry(code: string) {
    haptic('light');
    update('country_targeting', form.country_targeting.includes(code) ? form.country_targeting.filter((item) => item !== code) : [...form.country_targeting, code]);
  }
  function toggleDevice(device: string) {
    haptic('light');
    update('device_targeting', form.device_targeting.includes(device) ? form.device_targeting.filter((item) => item !== device) : [...form.device_targeting, device]);
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Start date" required>
          <input type="datetime-local" value={form.starts_at} onChange={(event) => update('starts_at', event.target.value)} data-testid="input-start-date" className="input-field text-sm" />
        </Field>
        <Field label="End date" hint="Optional">
          <input type="datetime-local" value={form.ends_at} onChange={(event) => update('ends_at', event.target.value)} data-testid="input-end-date" className="input-field text-sm" />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Audience">
          <select
            value={form.audience}
            onChange={(event) => update('audience', event.target.value as TaskFormData['audience'])}
            data-testid="select-task-audience"
            className="input-field appearance-none"
          >
            <option value="all">New and existing users</option>
            <option value="new_users">New users only</option>
            <option value="existing_users">Existing users only</option>
          </select>
          <p className="mt-1.5 text-[10px] text-muted">Audience eligibility is rechecked when the task is completed.</p>
        </Field>
        <Field label="Optional user limit" hint="Leave blank for none">
          <div className="relative">
            <Users className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              inputMode="numeric"
              value={form.user_limit}
              onChange={(event) => update('user_limit', event.target.value)}
              placeholder="e.g. 500"
              data-testid="input-user-limit"
              className="input-field pl-9"
            />
          </div>
          <p className="mt-1.5 text-[10px] text-muted">A second cap for this audience segment.</p>
        </Field>
      </div>

      <Field label="Device targeting">
        <div className="grid grid-cols-3 gap-2">
          {DEVICES.map((device) => {
            const Icon = device.icon;
            const active = form.device_targeting.includes(device.key);
            return (
              <button
                type="button"
                key={device.key}
                onClick={() => toggleDevice(device.key)}
                data-testid={`button-device-${device.key}`}
                className={`flex flex-col items-center gap-2 rounded-xl border px-2 py-3 text-xs font-bold transition ${active ? 'border-violetLine bg-brand-violet/15 text-white' : 'border-cardLine bg-cardRaised text-muted'}`}
              >
                <Icon className={`h-5 w-5 ${active ? 'text-muted' : 'text-muted'}`} />
                {device.label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-muted">{form.device_targeting.length ? `${form.device_targeting.length} device types selected` : 'No filter applied — all devices can participate.'}</p>
      </Field>

      <Field label="Country targeting">
        <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-cardLine bg-card p-3">
          {COUNTRIES.map((country) => {
            const active = form.country_targeting.includes(country.code);
            return (
              <button
                type="button"
                key={country.code}
                onClick={() => toggleCountry(country.code)}
                data-testid={`button-country-${country.code}`}
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${active ? 'border-violetLine bg-brand-violet/15 text-white' : 'border-transparent bg-cardRaised text-muted'}`}
              >
                {country.name}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-muted">{form.country_targeting.length ? `${form.country_targeting.length} countries selected` : 'No filter applied — reach the full FaucetX audience.'}</p>
      </Field>
    </div>
  );
}

function VerificationSection({
  form,
  update,
  credentialStatus,
  telegramBotStatus,
  onTestTelegramConnection,
  testing,
}: {
  form: TaskFormData;
  update: UpdateForm;
  credentialStatus: {
    secret_code_configured: boolean;
    postback_secret_configured: boolean;
    completion_challenge_configured: boolean;
  };
  telegramBotStatus?: {
    status: 'idle' | 'checking' | 'success' | 'error' | null;
    message: string | null;
    lastChecked: string | null;
  };
  onTestTelegramConnection?: () => Promise<void>;
  testing?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2">
        {VERIFICATION_METHODS.map((method) => {
          const Icon = method.icon;
          const active = form.verification_method === method.key;
          return (
            <button
              type="button"
              key={method.key}
              onClick={() => { haptic('light'); update('verification_method', method.key); }}
              data-testid={`button-verification-${method.key}`}
              className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${active ? 'border-violetLine bg-brand-violet/15' : 'border-cardLine bg-cardRaised'}`}
            >
              <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-brand-violet/15 text-brand-violet' : 'bg-cardRaised text-muted'}`}><Icon className="h-4 w-4" /></div>
              <div className="min-w-0 flex-1">
                <p className={`text-xs font-extrabold ${active ? 'text-white' : 'text-muted'}`}>{method.label}</p>
                <p className="mt-1 text-[10px] leading-relaxed text-muted">{method.desc}</p>
              </div>
              {active && <Check className="h-4 w-4 shrink-0 text-brand-violet" />}
            </button>
          );
        })}
      </div>
      {form.verification_method === 'secret_code' && (
        <Field label="Secret code" required hint={credentialStatus.secret_code_configured ? 'Configured · leave blank to keep it' : 'Write-only credential'}>
          <input value={form.secret_code} onChange={(event) => update('secret_code', event.target.value)} placeholder={credentialStatus.secret_code_configured ? 'Enter a new code to rotate it' : 'e.g. FCX2024'} maxLength={30} data-testid="input-secret-code" className="input-field" />
        </Field>
      )}
      {form.verification_method === 'manual' && (
        <Field label="Proof required" required hint="Proof is reviewed by a FaucetX admin before any reward is credited.">
          <select
            value={form.proof_mode}
            onChange={(event) => update('proof_mode', event.target.value as TaskFormData['proof_mode'])}
            data-testid="select-task-proof-mode"
            className="input-field"
          >
            <option value="text">Text proof only</option>
            <option value="image">Screenshot only</option>
            <option value="both">Text and screenshot</option>
          </select>
        </Field>
      )}
      {form.verification_method === 'completion_threshold' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Minimum watch time" required hint="5–86,400 seconds">
            <div className="relative">
              <PlayCircle className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                type="text"
                inputMode="numeric"
                value={form.completion_threshold_seconds}
                onChange={(event) => update('completion_threshold_seconds', event.target.value)}
                placeholder="30"
                data-testid="input-completion-threshold"
                className="input-field pl-9"
              />
            </div>
          </Field>
          <div className="rounded-xl border border-cardLine bg-cardRaised p-3 text-[11px] leading-relaxed text-muted">
            Participants must keep the task open until the threshold is met. The server checks elapsed time before the reward RPC is called.
          </div>
        </div>
      )}
      {form.verification_method === 'postback' && (
        <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Provider postback URL" required hint="HTTPS endpoint only">
          <div className="relative">
            <Link2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={form.postback_url}
              onChange={(event) => update('postback_url', event.target.value)}
              placeholder="https://partner.example.com/postback"
              data-testid="input-postback-url"
              className="input-field pl-10"
            />
          </div>
          <p className="mt-1.5 text-[10px] text-muted">Rewards stay locked until the provider confirmation reaches this endpoint.</p>
        </Field>
        <Field label="Postback secret" hint={credentialStatus.postback_secret_configured ? 'Configured · leave blank to keep it' : 'Optional write-only credential'}>
          <input value={form.postback_secret} onChange={(event) => update('postback_secret', event.target.value)} placeholder={credentialStatus.postback_secret_configured ? 'Enter a new secret to rotate it' : 'Provider signing secret'} data-testid="input-postback-secret" className="input-field" />
        </Field>
        </div>
      )}
      {form.platform === 'telegram' && (
        <Field label="Telegram chat ID" hint="Required for channel, group, or bot automatic verification">
          <input value={form.telegram_chat_id} onChange={(event) => update('telegram_chat_id', event.target.value)} placeholder="-1001234567890 or @channel" data-testid="input-telegram-chat-id" className="input-field" />
        </Field>
      )}
      {form.platform === 'telegram' && form.verification_method === 'automatic' && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Chat type" required>
              <select 
                value={form.telegram_chat_type} 
                onChange={(event) => update('telegram_chat_type', event.target.value)}
                className="input-field"
              >
                <option value="channel">Channel</option>
                <option value="group">Group</option>
                <option value="supergroup">Supergroup</option>
              </select>
            </Field>
            <Field label="Membership requirement" required>
              <select 
                value={form.telegram_membership_status} 
                onChange={(event) => update('telegram_membership_status', event.target.value)}
                className="input-field"
              >
                <option value="any_member">Any member (member, admin, creator)</option>
                <option value="member_only">Member or higher only</option>
              </select>
            </Field>
          </div>
          
          <Field label="Join/Invite URL" hint="Link participants will use to join the channel/group">
            <div className="relative">
              <Link2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input 
                value={form.telegram_join_url} 
                onChange={(event) => update('telegram_join_url', event.target.value)} 
                placeholder="https://t.me/yourchannel or invite link" 
                data-testid="input-telegram-join-url"
                className="input-field pl-10"
              />
            </div>
          </Field>

          {form.telegram_chat_id.trim() && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={onTestTelegramConnection}
                disabled={testing}
                data-testid="button-test-telegram-connection"
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-btn px-4 py-2.5 text-sm font-bold text-white transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {testing ? (
                  <>
                    <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand-violet border-t-transparent" />
                    Testing...
                  </>
                ) : (
                  <>
                    <Zap className="h-4 w-4" />
                    Test Connection
                  </>
                )}
              </button>

              {telegramBotStatus?.status === 'success' && (
                <div className="flex items-start gap-2 rounded-xl border border-cardLine bg-cardRaised p-3 text-[11px] leading-relaxed text-brand-success">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-bold">Automatic verification ready</p>
                    <p>Bot has access to this Telegram {form.telegram_chat_type}.</p>
                  </div>
                </div>
              )}
              {telegramBotStatus?.status === 'error' && (
                <div className="flex items-start gap-2 rounded-xl border border-cardLine bg-cardRaised p-3 text-[11px] leading-relaxed text-brand-violet">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-bold">Verification unavailable</p>
                    <p>{telegramBotStatus.message ?? 'Telegram did not return access details.'}</p>
                    <p className="mt-1 text-brand-violet">For private channels and groups, use the numeric chat ID, usually starting with <code>-100</code>. Public chats can use their exact <code>@username</code>.</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {form.verification_method === 'completion_threshold' && (
        <Field label="Completion challenge" hint={credentialStatus.completion_challenge_configured ? 'Configured · leave blank to keep it' : 'Optional write-only challenge'}>
          <input value={form.completion_challenge} onChange={(event) => update('completion_challenge', event.target.value)} placeholder={credentialStatus.completion_challenge_configured ? 'Enter a new challenge to rotate it' : 'e.g. video_finished'} data-testid="input-completion-challenge" className="input-field" />
        </Field>
      )}
      {(form.verification_method === 'screenshot_proof' || form.verification_method === 'manual') && (
        <div className="flex items-start gap-2 rounded-xl border border-cardLine bg-cardRaised p-3 text-[11px] leading-relaxed text-brand-violet">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" />
          Screenshot submissions remain pending until an admin approves them. No reward is credited at submission time.
        </div>
      )}
      <Field label="Participant instructions" hint={`${form.instructions.length}/500`}>
        <textarea value={form.instructions} onChange={(event) => update('instructions', event.target.value)} placeholder="Write the steps participants should follow..." maxLength={500} rows={4} data-testid="input-task-instructions" className="input-field resize-none" />
      </Field>
      <div className="flex items-start gap-2 rounded-xl border border-cardLine bg-cardRaised p-3 text-[11px] leading-relaxed text-muted">
        <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-success" />
        Verification protects your budget and keeps the participant experience clear.
      </div>
    </div>
  );
}

function BudgetSection({
  form,
  update,
  reward,
  maxParticipants,
  budget,
  estimatedCost,
  estimatedCostUsd,
  walletBalance,
  canAfford,
  adminMode,
}: {
  form: TaskFormData;
  update: UpdateForm;
  reward: number;
  maxParticipants: number;
  budget: number;
  estimatedCost: number;
  estimatedCostUsd: number;
  walletBalance: number;
  canAfford: boolean;
  adminMode: boolean;
}) {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Reward per user" required>
          <div className="relative">
            <FCXCoin size={16} />
            <input type="text" inputMode="decimal" value={form.reward_per_user} onChange={(event) => update('reward_per_user', event.target.value)} placeholder="0.5" data-testid="input-reward-per-user" className="input-field pl-9" />
          </div>
          <p className="mt-1 text-[10px] text-muted">Paid in FCX</p>
        </Field>
        <Field label="Bonus per user" hint="Optional">
          <div className="relative">
            <FCXCoin size={16} />
            <input type="text" inputMode="decimal" value={form.bonus_reward} onChange={(event) => update('bonus_reward', event.target.value)} placeholder="0" data-testid="input-bonus-reward" className="input-field pl-9" />
          </div>
          <p className="mt-1 text-[10px] text-muted">Added to the completion payout</p>
        </Field>
        <Field label="Max participants" required>
          <div className="relative">
            <Users className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input type="text" inputMode="numeric" value={form.max_participants} onChange={(event) => update('max_participants', event.target.value)} placeholder="100" data-testid="input-max-participants" className="input-field pl-9" />
          </div>
        </Field>
        <Field label="Daily user limit" hint="Optional">
          <div className="relative">
            <Users className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input type="text" inputMode="numeric" value={form.daily_user_limit} onChange={(event) => update('daily_user_limit', event.target.value)} placeholder="No limit" data-testid="input-daily-user-limit" className="input-field pl-9" />
          </div>
        </Field>
        <Field label="Allow repeats" hint="Let users complete more than once">
          <button type="button" data-testid="button-allow-repeats" onClick={() => update('allow_repeats', !form.allow_repeats)} className={`input-field text-left ${form.allow_repeats ? 'border-cardLine' : ''}`}>{form.allow_repeats ? 'Enabled' : 'Disabled'}</button>
        </Field>
        {form.allow_repeats && <Field label="Max repeats" hint="Optional">
          <input type="text" inputMode="numeric" value={form.max_repeats} onChange={(event) => update('max_repeats', event.target.value)} placeholder="No limit" data-testid="input-max-repeats" className="input-field" />
        </Field>}
        <Field label="Campaign budget" required>
          <input type="text" inputMode="decimal" value={form.budget} onChange={(event) => update('budget', event.target.value)} placeholder="50" data-testid="input-campaign-budget" className="input-field" />
          <p className="mt-1 text-[10px] text-muted">Maximum FCX spend</p>
        </Field>
      </div>

      <div className="max-w-xs">
        <Field label="Estimated completion time" required hint="Minutes">
          <div className="relative">
            <PlayCircle className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input type="text" inputMode="numeric" value={form.estimated_completion_minutes} onChange={(event) => update('estimated_completion_minutes', event.target.value)} placeholder="1" data-testid="input-estimated-completion-time" className="input-field pl-9" />
          </div>
        </Field>
      </div>

      <div className="rounded-xl border border-cardLine bg-cardRaised p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted">Spend forecast</p>
            <p className="mt-1 text-sm font-extrabold text-white">Plan your reward delivery</p>
          </div>
          <DollarSign className="h-5 w-5 text-brand-violet" />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Metric label="Per completion" value={<FCXAmount amount={reward} size={13} />} />
          <Metric label="At full delivery" value={<FCXAmount amount={estimatedCost} size={13} />} emphasis />
          <Metric label="USD estimate" value={formatUSD(estimatedCostUsd)} />
        </div>
        {!adminMode && reward > 0 && maxParticipants > 0 && (
          <div className={`mt-4 flex items-center gap-2 rounded-lg px-3 py-2.5 text-[11px] font-bold ${canAfford ? 'bg-brand-success/15 text-brand-success' : 'bg-cardRaised text-muted'}`}>
            {canAfford ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
            {canAfford ? `Wallet ready · ${formatFCX(walletBalance)} FCX available` : `Add ${formatFCX(estimatedCost - walletBalance)} FCX to fund this campaign`}
          </div>
        )}
        {budget > 0 && budget < estimatedCost && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-brand-violet/15 px-3 py-2.5 text-[11px] font-bold text-brand-violet">
            <AlertCircle className="h-4 w-4" />
            Budget is lower than the full delivery forecast.
          </div>
        )}
      </div>
    </div>
  );
}

function CampaignPreview({
  form,
  reward,
  estimatedCost,
  category,
}: {
  form: TaskFormData;
  reward: number;
  estimatedCost: number;
  category?: { key: TaskCategory; label: string; desc: string; icon: typeof Globe };
}) {
  const CatIcon = category?.icon ?? FileText;
  return (
    <div className="overflow-hidden rounded-2xl border border-cardLine bg-card">
      <div className="flex items-center justify-between border-b border-cardLine px-4 py-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted">Live preview</p>
          <h2 className="mt-1 text-base font-extrabold text-white">Participant view</h2>
        </div>
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-violet/15 text-brand-violet"><Eye className="h-4 w-4" /></div>
      </div>
      <div className="p-4">
        <div className="overflow-hidden rounded-xl border border-cardLine bg-card">
          {form.banner_image ? (
            <div className="relative h-32">
              <img src={form.banner_image} alt="" className="h-full w-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-card via-card/40 to-transparent" />
              <span className="absolute bottom-3 left-3 rounded-md border border-white/15 bg-card px-2 py-1 text-[9px] font-bold uppercase tracking-[0.13em] text-white">Sponsored task</span>
            </div>
          ) : (
            <div className="flex h-28 items-center justify-center bg-cardRaised">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-violet/15 text-brand-violet"><CatIcon className="h-6 w-6" /></div>
            </div>
          )}
          <div className="p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <Badge color="neutral" size="sm">{category?.label ?? 'Campaign'}</Badge>
              <span className="flex items-center gap-1 text-[10px] font-bold text-brand-violet"><Zap className="h-3 w-3" /> Watch &amp; Earn</span>
            </div>
            <h3 data-testid="text-live-preview-title" className="line-clamp-2 text-[17px] font-extrabold leading-snug tracking-[-0.02em] text-white">{form.title || 'Your task title'}</h3>
            <p data-testid="text-live-preview-description" className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">{form.description || 'Your task description will appear here, helping participants understand the action.'}</p>
            <div className="mt-4 flex items-center justify-between border-t border-cardLine pt-3">
              <div>
                <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted">Reward</p>
                <div data-testid="text-live-preview-reward" className="mt-1 flex items-center gap-1 text-lg font-extrabold text-brand-violet"><FCXCoin size={16} />{formatFCX(reward)} <span className="text-[10px] text-brand-violet">FCX</span></div>
              </div>
              <button type="button" onClick={() => showToast('info', 'Preview action', 'This is how the participant action button will behave.')} data-testid="button-preview-start-task" className="rounded-lg bg-btn px-3 py-2 text-[11px] font-extrabold text-white transition">Start task</button>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-medium text-muted">
              <span className="flex items-center gap-1"><Users className="h-3 w-3" />{form.max_participants || '0'} spots</span>
              <span className="flex items-center gap-1"><Target className="h-3 w-3" />{form.country_targeting.length ? `${form.country_targeting.length} countries` : 'Global'}</span>
              <span className="flex items-center gap-1"><DollarSign className="h-3 w-3" />{formatFCX(estimatedCost)} total</span>
            </div>
          </div>
        </div>
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-cardLine bg-cardRaised p-3 text-[10px] leading-relaxed text-muted">
          <CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
          This preview updates as you edit. The final card uses the same reward and targeting rules.
        </div>
      </div>
    </div>
  );
}

function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-muted">
          {label}{required && <span className="ml-1 text-brand-violet">*</span>}
        </label>
        {hint && <span className="text-[10px] text-muted">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Metric({ label, value, emphasis }: { label: string; value: ReactNode; emphasis?: boolean }) {
  return (
    <div className="rounded-lg border border-cardLine bg-card px-3 py-2.5">
      <p className="text-[10px] text-muted">{label}</p>
      <p className={`mt-1 text-sm font-extrabold ${emphasis ? 'text-brand-violet' : 'text-white'}`}>{value}</p>
    </div>
  );
}