import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock, CheckCircle, Clock3, Edit3, Filter, Gift, History,
  Plus, RefreshCw, Search, ShieldCheck, Trash2, Users, XCircle,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import {
  bonusCodeFormSchema,
  getBonusCodeStatus,
  normalizeBonusCode,
  toDateTimeLocal,
  toIsoDateTime,
  type BonusCodeFormValues,
} from '../../lib/bonusCodes';
import type { BonusCode, BonusCodeClaim, BonusCodeStatus } from '../../lib/types';
import { formatFCX, timeAgo } from '../../lib/format';
import { haptic, hapticNotify } from '../../lib/telegram';
import { Badge, EmptyState, GlassCard, StatCard } from '../../components/ui';
import { SkeletonList } from '../../components/ui/Skeleton';
import { ConfirmModal, Modal, showToast } from '../../components/ui/Toast';

const STATUS_FILTERS: Array<'all' | BonusCodeStatus> = ['all', 'active', 'inactive', 'expired'];

function defaultForm(): BonusCodeFormValues {
  const start = new Date();
  const expiry = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
  return {
    code: '',
    reward_amount: 100,
    max_claims: 100,
    max_claims_per_user: 1,
    starts_at: toDateTimeLocal(start.toISOString()),
    expires_at: toDateTimeLocal(expiry.toISOString()),
    status: 'active',
    description: '',
    minimum_account_age_days: 0,
    minimum_user_level: 1,
  };
}

function formFromCode(code: BonusCode): BonusCodeFormValues {
  return {
    code: code.code,
    reward_amount: code.reward_amount,
    max_claims: code.max_claims,
    max_claims_per_user: code.max_claims_per_user,
    starts_at: toDateTimeLocal(code.starts_at),
    expires_at: toDateTimeLocal(code.expires_at),
    status: code.status,
    description: code.description ?? '',
    minimum_account_age_days: code.minimum_account_age_days,
    minimum_user_level: code.minimum_user_level,
  };
}

export function BonusCodesTab() {
  const [codes, setCodes] = useState<BonusCode[]>([]);
  const [claims, setClaims] = useState<BonusCodeClaim[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | BonusCodeStatus>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<BonusCode | null>(null);
  const [historyCode, setHistoryCode] = useState<BonusCode | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BonusCode | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [codesResult, claimsResult] = await Promise.all([
      supabase.from('bonus_codes').select('*').order('created_at', { ascending: false }),
      supabase.from('bonus_code_claims').select('*, profiles:user_id(first_name, last_name, username, telegram_id)').order('claimed_at', { ascending: false }).limit(500),
    ]);

    if (codesResult.error) {
      showToast('error', 'Could not load bonus codes', codesResult.error.message);
      setCodes([]);
    } else {
      setCodes((codesResult.data as BonusCode[]) ?? []);
    }
    if (claimsResult.error) {
      showToast('warning', 'Claim history unavailable', claimsResult.error.message);
      setClaims([]);
    } else {
      setClaims((claimsResult.data as BonusCodeClaim[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filteredCodes = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return codes.filter((code) => {
      const status = getBonusCodeStatus(code);
      const matchesFilter = filter === 'all' || status === filter;
      const matchesSearch = !needle
        || code.code_normalized.toLowerCase().includes(needle)
        || (code.description ?? '').toLowerCase().includes(needle);
      return matchesFilter && matchesSearch;
    });
  }, [codes, filter, search]);

  const stats = useMemo(() => ({
    total: codes.length,
    active: codes.filter((code) => getBonusCodeStatus(code) === 'active').length,
    claims: codes.reduce((sum, code) => sum + Number(code.total_claims || 0), 0),
    distributed: codes.reduce((sum, code) => sum + Number(code.total_claims || 0) * Number(code.reward_amount || 0), 0),
  }), [codes, claims]);

  async function saveCode(values: BonusCodeFormValues, existing: BonusCode | null) {
    const parsed = bonusCodeFormSchema.safeParse(values);
    if (!parsed.success) {
      showToast('error', 'Check the form', parsed.error.issues[0]?.message ?? 'Invalid bonus code details');
      return false;
    }
    if (existing && parsed.data.max_claims < existing.total_claims) {
      showToast('error', 'Max claims is too low', `This code already has ${existing.total_claims} claim(s).`);
      return false;
    }

    const payload = {
      code: normalizeBonusCode(parsed.data.code),
      reward_amount: parsed.data.reward_amount,
      max_claims: parsed.data.max_claims,
      max_claims_per_user: parsed.data.max_claims_per_user,
      starts_at: toIsoDateTime(parsed.data.starts_at),
      expires_at: toIsoDateTime(parsed.data.expires_at),
      status: parsed.data.status,
      description: parsed.data.description || null,
      minimum_account_age_days: parsed.data.minimum_account_age_days,
      minimum_user_level: parsed.data.minimum_user_level,
      updated_at: new Date().toISOString(),
    };

    const result = existing
      ? await supabase.from('bonus_codes').update(payload).eq('id', existing.id).select().single()
      : await supabase.from('bonus_codes').insert(payload).select().single();

    if (result.error) {
      const message = result.error.code === '23505'
        ? 'A bonus code with that name already exists'
        : result.error.message;
      showToast('error', 'Could not save bonus code', message);
      return false;
    }

    showToast('success', existing ? 'Bonus code updated' : 'Bonus code created');
    hapticNotify('success');
    await load();
    return true;
  }

  async function toggleCode(code: BonusCode) {
    const current = getBonusCodeStatus(code);
    if (current === 'expired') {
      showToast('warning', 'Code has expired', 'Edit the expiration date before activating it again.');
      return;
    }
    const nextStatus = current === 'active' ? 'inactive' : 'active';
    const { error } = await supabase.from('bonus_codes').update({
      status: nextStatus,
      updated_at: new Date().toISOString(),
    }).eq('id', code.id);
    if (error) {
      showToast('error', 'Could not update status', error.message);
      return;
    }
    showToast('success', nextStatus === 'active' ? 'Bonus code activated' : 'Bonus code deactivated');
    await load();
  }

  async function deleteCode() {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from('bonus_codes').delete().eq('id', deleteTarget.id);
    if (error) {
      if (error.code === '23503') {
        showToast('warning', 'Code has claim history', 'Deactivate it instead so redemptions remain auditable.');
      } else {
        showToast('error', 'Could not delete bonus code', error.message);
      }
    } else {
      showToast('success', 'Bonus code deleted');
      await load();
    }
    setDeleting(false);
    setDeleteTarget(null);
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={<Gift className="w-5 h-5" />} label="Total Codes" value={stats.total.toString()} color="accent" />
        <StatCard icon={<CheckCircle className="w-5 h-5" />} label="Active Now" value={stats.active.toString()} color="success" />
        <StatCard icon={<Users className="w-5 h-5" />} label="Total Claims" value={stats.claims.toString()} color="fcx" />
        <StatCard icon={<ShieldCheck className="w-5 h-5" />} label="FCX Distributed" value={`${formatFCX(stats.distributed)} FCX`} color="warning" />
      </div>

      <GlassCard className="p-4 space-y-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search code or description…"
              className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-card border border-white/10 focus:border-cardLine outline-none text-white text-sm font-bold"
            />
          </div>
          <button onClick={() => void load()} aria-label="Refresh bonus codes" className="w-11 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-white active:scale-95">
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            onClick={() => { setEditing(null); setFormOpen(true); }}
            className="px-3 rounded-xl bg-btn text-white font-bold text-sm flex items-center gap-1.5 active:scale-95"
          >
            <Plus className="w-4 h-4" /> New
          </button>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide">
          <Filter className="w-4 h-4 text-muted shrink-0" />
          {STATUS_FILTERS.map((status) => (
            <button
              key={status}
              onClick={() => { haptic('light'); setFilter(status); }}
              className={`px-3 py-1.5 rounded-full border text-xs font-bold capitalize whitespace-nowrap ${filter === status ? 'bg-btn border-cardLine text-white' : 'bg-white/5 border-white/10 text-muted'}`}
            >
              {status}
            </button>
          ))}
        </div>
      </GlassCard>

      {loading ? <SkeletonList count={4} /> : filteredCodes.length === 0 ? (
        <EmptyState
          icon={<Gift className="w-8 h-8" />}
          title={codes.length ? 'No matching codes' : 'No bonus codes yet'}
          message={codes.length ? 'Try a different search or status filter.' : 'Create a code to reward your FaucetX community.'}
          action={!codes.length ? <button onClick={() => { setEditing(null); setFormOpen(true); }} className="btn-primary w-full">Create code</button> : undefined}
        />
      ) : (
        <div className="space-y-3">
          {filteredCodes.map((code) => {
            const status = getBonusCodeStatus(code);
            const codeClaims = claims.filter((claim) => claim.bonus_code_id === code.id);
            const remaining = Math.max(0, code.max_claims - code.total_claims);
            return (
              <GlassCard key={code.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold tracking-widest text-white">{code.code_normalized}</span>
                      <StatusBadge status={status} />
                    </div>
                    {code.description && <p className="text-xs text-muted mt-1">{code.description}</p>}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-lg font-extrabold text-brand-violet">{formatFCX(code.reward_amount)} FCX</p>
                    <p className="text-[10px] text-muted">per claim</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <InfoCell icon={<Users className="w-3.5 h-3.5" />} label="Claims" value={`${code.total_claims} / ${code.max_claims}`} />
                  <InfoCell icon={<Clock3 className="w-3.5 h-3.5" />} label="Remaining" value={remaining.toString()} />
                  <InfoCell icon={<CalendarClock className="w-3.5 h-3.5" />} label="Expires" value={new Date(code.expires_at).toLocaleDateString()} />
                  <InfoCell icon={<ShieldCheck className="w-3.5 h-3.5" />} label="Per user" value={code.max_claims_per_user.toString()} />
                </div>

                <div className="flex gap-2">
                  <button onClick={() => setHistoryCode(code)} className="flex-1 py-2.5 rounded-xl bg-white/5 border border-white/10 text-muted font-bold text-xs flex items-center justify-center gap-1.5 active:scale-95">
                    <History className="w-4 h-4" /> History ({code.total_claims})
                  </button>
                  <button onClick={() => { setEditing(code); setFormOpen(true); }} aria-label={`Edit ${code.code_normalized}`} className="w-11 rounded-xl bg-white/5 border border-white/10 text-white flex items-center justify-center active:scale-95">
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button onClick={() => void toggleCode(code)} aria-label={`${status === 'active' ? 'Deactivate' : 'Activate'} ${code.code_normalized}`} className={`w-11 rounded-xl border flex items-center justify-center active:scale-95 ${status === 'active' ? 'bg-brand-violet/10 border-violetLine/30 text-brand-violet' : 'bg-brand-success/10 border-brand-success/35 text-brand-success'}`}>
                    {status === 'active' ? <XCircle className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}
                  </button>
                  <button onClick={() => setDeleteTarget(code)} aria-label={`Delete ${code.code_normalized}`} className="w-11 rounded-xl bg-brand-violet/10 border border-violetLine/30 text-brand-violet flex items-center justify-center active:scale-95">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}

      <BonusCodeFormModal
        open={formOpen}
        existing={editing}
        onClose={() => setFormOpen(false)}
        onSave={async (values) => {
          const saved = await saveCode(values, editing);
          if (saved) setFormOpen(false);
          return saved;
        }}
      />
      {historyCode && (
        <ClaimHistoryModal
          code={historyCode}
          claims={claims.filter((claim) => claim.bonus_code_id === historyCode.id)}
          onClose={() => setHistoryCode(null)}
        />
      )}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete bonus code?"
        message={deleteTarget ? `Delete ${deleteTarget.code_normalized}? Codes with claims are protected so the redemption history stays intact.` : ''}
        confirmText={deleting ? 'Deleting…' : 'Delete'}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void deleteCode()}
        danger
      />
    </div>
  );
}

function StatusBadge({ status }: { status: BonusCodeStatus }) {
  const color = status === 'active' ? 'success' : status === 'expired' ? 'error' : 'neutral';
  return <Badge color={color} size="sm">{status}</Badge>;
}

function InfoCell({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="bg-card border border-white/5 rounded-xl p-2.5">
      <div className="flex items-center gap-1.5 text-muted">
        {icon}<span className="text-[10px] font-bold uppercase tracking-wider">{label}</span>
      </div>
      <p className="text-sm text-white font-bold mt-1">{value}</p>
    </div>
  );
}

function BonusCodeFormModal({
  open,
  existing,
  onClose,
  onSave,
}: {
  open: boolean;
  existing: BonusCode | null;
  onClose: () => void;
  onSave: (values: BonusCodeFormValues) => Promise<boolean>;
}) {
  const [form, setForm] = useState<BonusCodeFormValues>(defaultForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setForm(existing ? formFromCode(existing) : defaultForm());
  }, [existing, open]);

  function update<K extends keyof BonusCodeFormValues>(key: K, value: BonusCodeFormValues[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    setSaving(true);
    haptic('medium');
    try {
      await onSave(form);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={existing ? 'Edit Bonus Code' : 'Create Bonus Code'} maxWidth="max-w-lg">
      <div className="space-y-4">
        <div>
          <label className="field-label">Code</label>
          <input value={form.code} onChange={(event) => update('code', normalizeBonusCode(event.target.value))} placeholder="WELCOME100" className="field-input font-extrabold tracking-widest" maxLength={40} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Reward (FCX)" type="number" min="0.01" step="0.01" value={form.reward_amount} onChange={(value) => update('reward_amount', Number(value))} />
          <Field label="Max claims" type="number" min="1" step="1" value={form.max_claims} onChange={(value) => update('max_claims', Number(value))} />
          <Field label="Claims per user" type="number" min="1" step="1" value={form.max_claims_per_user} onChange={(value) => update('max_claims_per_user', Number(value))} />
          <Field label="Min level" type="number" min="1" step="1" value={form.minimum_user_level} onChange={(value) => update('minimum_user_level', Number(value))} />
          <Field label="Account age (days)" type="number" min="0" step="1" value={form.minimum_account_age_days} onChange={(value) => update('minimum_account_age_days', Number(value))} />
          <div>
            <label className="field-label">Status</label>
            <select value={form.status} onChange={(event) => update('status', event.target.value as BonusCodeStatus)} className="field-input">
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="expired">Expired</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label">Starts</label>
            <input type="datetime-local" value={form.starts_at} onChange={(event) => update('starts_at', event.target.value)} className="field-input text-xs" />
          </div>
          <div>
            <label className="field-label">Expires</label>
            <input type="datetime-local" value={form.expires_at} onChange={(event) => update('expires_at', event.target.value)} className="field-input text-xs" />
          </div>
        </div>
        <div>
          <label className="field-label">Description</label>
          <textarea value={form.description} onChange={(event) => update('description', event.target.value)} placeholder="What is this code for?" rows={3} className="field-input resize-none" maxLength={240} />
        </div>
        <button onClick={() => void submit()} disabled={saving} className="w-full py-3.5 rounded-xl bg-btn text-white font-bold disabled:opacity-50 active:scale-95">
          {saving ? 'Saving…' : existing ? 'Save Changes' : 'Create Code'}
        </button>
      </div>
    </Modal>
  );
}

function Field({ label, value, onChange, ...props }: { label: string; value: number; onChange: (value: string) => void; type: string; min: string; step: string }) {
  return (
    <div>
      <label className="field-label">{label}</label>
      <input {...props} value={value} onChange={(event) => onChange(event.target.value)} className="field-input" />
    </div>
  );
}

function ClaimHistoryModal({ code, claims, onClose }: { code: BonusCode; claims: BonusCodeClaim[]; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={`${code.code_normalized} claims`} maxWidth="max-w-lg">
      {claims.length === 0 ? (
        <EmptyState icon={<History className="w-8 h-8" />} title="No claims yet" message="Redemptions will appear here as users claim this code." />
      ) : (
        <div className="space-y-2">
          {claims.map((claim) => {
            const profile = claim.profiles;
            const name = profile?.first_name || profile?.username || 'FaucetX user';
            return (
              <div key={claim.id} className="flex items-center gap-3 p-3 rounded-xl bg-card border border-white/5">
                <div className="w-9 h-9 rounded-full bg-brand-violet/15 text-brand-violet flex items-center justify-center font-extrabold">
                  {name[0]?.toUpperCase() ?? 'U'}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-white truncate">{name}</p>
                  <p className="text-[11px] text-muted">{profile?.username ? `@${profile.username} · ` : ''}{timeAgo(claim.claimed_at)}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm text-brand-violet font-bold">+{formatFCX(claim.reward_amount)} FCX</p>
                  {claim.claim_number > 1 && <p className="text-[10px] text-muted">Claim #{claim.claim_number}</p>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}