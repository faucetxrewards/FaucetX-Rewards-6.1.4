import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Underline from '@tiptap/extension-underline';
import {
  ArrowDown, ArrowUp, Bold, CheckCircle, ChevronDown, ChevronUp,
  Eraser, ExternalLink, Italic, Link2, Loader2, MessageCircle,
  Minus, Plus, Redo2, RefreshCw, Send, Smile, Underline as UnderlineIcon,
  Undo2, Users, X, XCircle,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { timeAgo } from '../../lib/format';
import { GlassCard, Badge } from '../../components/ui';
import { showToast } from '../../components/ui/Toast';

type InlineButtonDraft = { id: string; text: string; url: string };
type BroadcastCounts = {
  sent: number;
  failed: number;
  blocked: number;
  pending: number;
  sending: number;
  cancelled: number;
};
type BroadcastHistoryEntry = {
  id: string;
  created_by: string;
  label: string;
  audience: string;
  recipient_count: number;
  status: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  creator: { first_name: string | null; username: string | null } | null;
  counts: BroadcastCounts;
  can_manage: boolean;
};
type DeliveryEntry = {
  status: string;
  attempts: number;
  last_error_code: string | null;
  sent_at: string | null;
  created_at: string;
  next_attempt_at: string;
};

function testDeliveryMessage(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  const messages: Record<string, string> = {
    MISSING_BOT_TOKEN: 'Telegram test delivery is not configured.',
    ADMIN_PROFILE_LOOKUP_FAILED: 'Could not verify your administrator profile. Try again.',
    TEST_AUDIT_WRITE_FAILED: 'Could not record the test delivery attempt. Contact an administrator.',
    TELEGRAM_PROFILE_NOT_FOUND: 'Your administrator profile could not be found.',
    TELEGRAM_ACCOUNT_NOT_LINKED: 'Link a Telegram account to your administrator profile.',
    ADMIN_ACCOUNT_BANNED: 'Banned accounts cannot receive administrator test messages.',
    ADMIN_WALLET_INACTIVE: 'An active FaucetX wallet is required to receive an administrator test message.',
    BOT_NOT_STARTED: 'Start a private conversation with the FaucetX Telegram bot, then try again.',
    INVALID_CHAT_ID: 'Your linked Telegram chat ID is invalid. Relink your Telegram account.',
    TELEGRAM_HTTP_400: 'Telegram rejected the test message. Check the message text and formatting.',
    TELEGRAM_HTTP_401: 'Telegram bot authorization failed. Contact an administrator.',
    TELEGRAM_HTTP_403: 'Telegram cannot message this account. Start the bot and make sure it is not blocked.',
    TELEGRAM_HTTP_404: 'Telegram rejected the bot API endpoint. Contact an administrator.',
    TELEGRAM_RATE_LIMIT: 'Telegram is temporarily rate-limiting messages. Try again shortly.',
    TELEGRAM_NETWORK_TIMEOUT: 'The Telegram request timed out. Try again.',
    TELEGRAM_NETWORK_ERROR: 'Could not connect to Telegram. Try again.',
    TELEGRAM_SERVER_FAILURE: 'Telegram is temporarily unavailable. Try again later.',
    TELEGRAM_OUTCOME_UNKNOWN: 'Telegram did not confirm delivery. Check Telegram before retrying.',
  };
  return messages[code] ?? null;
}

const EMOJI = ['👋', '🎉', '💰', '🎁', '🚀', '✅', '📢', '💎', '🔥', '🌟', '📱', '💬'];
const inputClass = 'w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white outline-none placeholder:text-muted focus:border-brand-success/40';
const buttonClass = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-40';

function isAllowedUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function renderPreviewNode(node: unknown, key: string): React.ReactNode {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
  const content = node as Record<string, unknown>;
  if (content.type === 'hardBreak') return <br key={key} />;
  if (content.type === 'text' && typeof content.text === 'string') {
    let child: React.ReactNode = content.text;
    const marks = Array.isArray(content.marks) ? content.marks : [];
    marks.forEach((value, index) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const mark = value as Record<string, unknown>;
      if (mark.type === 'bold') child = <b key={`${key}-b-${index}`}>{child}</b>;
      else if (mark.type === 'italic') child = <i key={`${key}-i-${index}`}>{child}</i>;
      else if (mark.type === 'underline') child = <u key={`${key}-u-${index}`}>{child}</u>;
      else if (mark.type === 'link') {
        const href = (mark.attrs as Record<string, unknown> | undefined)?.href;
        if (typeof href === 'string' && isAllowedUrl(href)) {
          child = <a key={`${key}-a-${index}`} href={href} target="_blank" rel="noreferrer" className="text-sky-300 underline">{child}</a>;
        }
      }
    });
    return <span key={key}>{child}</span>;
  }
  if (content.type === 'paragraph') {
    const children = Array.isArray(content.content) ? content.content : [];
    return <p key={key} className="min-h-[1em]">{children.map((child, index) => renderPreviewNode(child, `${key}-${index}`))}</p>;
  }
  return null;
}

function TelegramPreview({
  document,
  rows,
}: {
  document: unknown;
  rows: Array<Array<{ id?: string; text: string; url: string }>>;
}) {
  const paragraphs = document && typeof document === 'object' && !Array.isArray(document)
    && Array.isArray((document as Record<string, unknown>).content)
    ? (document as { content: unknown[] }).content
    : [];
  return (
    <div className="mx-auto w-full max-w-[390px] rounded-3xl border border-[#263b47] bg-[#0e1b24] p-3 shadow-xl">
      <div className="flex items-center gap-2 border-b border-white/10 pb-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-500/20 text-sky-200"><MessageCircle className="h-5 w-5" /></div>
        <div><p className="text-xs font-bold text-white">FaucetX Rewards</p><p className="text-[10px] text-emerald-300">bot</p></div>
      </div>
      <div className="mt-3 rounded-xl rounded-tl-sm bg-[#182a36] p-3 text-sm leading-5 text-white">
        <div className="space-y-2 break-words">
          {paragraphs.map((paragraph, index) => renderPreviewNode(paragraph, `p-${index}`))}
          {paragraphs.length === 0 && <span className="text-white/35">Your Telegram message preview</span>}
        </div>
        <p className="mt-2 text-right text-[9px] text-white/40">now</p>
      </div>
      {rows.length > 0 && (
        <div className="mt-2 space-y-1">
          {rows.map((row) => (
            <div key={row[0]?.id ?? row.map((item) => item.id).join('-')} className="flex gap-1">
              {row.map((button) => (
                <div key={button.id} className="flex min-h-9 flex-1 items-center justify-center rounded-lg border border-sky-400/20 bg-[#172b39] px-2 text-center text-xs font-medium text-sky-300">
                  {button.text || 'Button'}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function statusColor(status: string): 'success' | 'warning' | 'error' | 'neutral' | 'accent' {
  if (status === 'COMPLETED') return 'success';
  if (status === 'SENDING' || status === 'QUEUED') return 'warning';
  if (status === 'FAILED') return 'error';
  if (status === 'PAUSED') return 'accent';
  if (status === 'DRAFT') return 'neutral';
  return 'neutral';
}

export function AdminTelegramBroadcast() {
  const [label, setLabel] = useState('');
  const [rows, setRows] = useState<InlineButtonDraft[][]>([]);
  const [audienceCount, setAudienceCount] = useState<number | null>(null);
  const [history, setHistory] = useState<BroadcastHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [testSending, setTestSending] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<Record<string, DeliveryEntry[]>>({});
  const [loadingDetails, setLoadingDetails] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const [, setDocumentVersion] = useState(0);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit,
      Underline,
      Link.configure({ openOnClick: false, autolink: false, linkOnPaste: false }),
    ],
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: {
      attributes: {
        class: 'min-h-36 w-full outline-none text-sm leading-6 text-white [&_p]:mb-2 [&_p:last-child]:mb-0 [&_a]:text-sky-300 [&_a]:underline',
        'aria-label': 'Telegram broadcast message',
      },
    },
    onUpdate: () => setDocumentVersion((version) => version + 1),
  });

  const document = editor?.getJSON();
  const characterCount = editor?.getText({ blockSeparator: '\n\n' }).length ?? 0;
  const validButtons = useMemo(
    () => rows.flat().filter((button) => button.text.trim() && isAllowedUrl(button.url)).length,
    [rows],
  );
  const allButtonsValid = validButtons === rows.flat().length;
  const draftValid = Boolean(editor && characterCount > 0 && characterCount <= 4096);

  const invoke = useCallback(async (action: string, payload: Record<string, unknown> = {}) => {
    const { data, error } = await supabase.functions.invoke('admin-telegram-broadcast', {
      body: { action, ...payload },
    });
    let result = data && typeof data === 'object' ? data as Record<string, unknown> : {};
    if (error && 'context' in error && error.context instanceof Response) {
      const errorBody: unknown = await error.context.clone().json().catch(() => null);
      if (errorBody && typeof errorBody === 'object' && !Array.isArray(errorBody)) {
        result = errorBody as Record<string, unknown>;
      }
    }
    if (error || result.success === false) {
      const codeMessage = testDeliveryMessage(result.error_code);
      throw new Error(codeMessage ?? (typeof result.error === 'string' ? result.error : error?.message ?? 'Broadcast request failed.'));
    }
    return result;
  }, []);

  const refreshAudience = useCallback(async () => {
    try {
      const result = await invoke('estimate');
      setAudienceCount(Number(result.recipient_count) || 0);
    } catch (error) {
      showToast('error', 'Audience estimate unavailable', error instanceof Error ? error.message : 'Try again.');
    }
  }, [invoke]);

  const refreshHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const result = await invoke('history');
      setHistory(Array.isArray(result.history) ? result.history as BroadcastHistoryEntry[] : []);
    } catch (error) {
      showToast('error', 'Broadcast history unavailable', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setHistoryLoading(false);
    }
  }, [invoke]);

  useEffect(() => {
    void refreshAudience();
    void refreshHistory();
  }, [refreshAudience, refreshHistory]);

  useEffect(() => {
    if (!history.some((entry) => ['QUEUED', 'SENDING'].includes(entry.status))) return;
    const timer = window.setInterval(() => void refreshHistory(), 5000);
    return () => window.clearInterval(timer);
  }, [history, refreshHistory]);

  function updateButton(rowIndex: number, buttonIndex: number, update: Partial<InlineButtonDraft>) {
    setRows((current) => current.map((row, rowAt) => rowAt !== rowIndex
      ? row
      : row.map((button, buttonAt) => buttonAt === buttonIndex ? { ...button, ...update } : button)));
  }

  function moveButton(rowIndex: number, buttonIndex: number, direction: -1 | 1) {
    setRows((current) => current.map((row, rowAt) => {
      if (rowAt !== rowIndex) return row;
      const next = [...row];
      const target = buttonIndex + direction;
      if (target < 0 || target >= next.length) return row;
      [next[buttonIndex], next[target]] = [next[target]!, next[buttonIndex]!];
      return next;
    }));
  }

  function moveRow(rowIndex: number, direction: -1 | 1) {
    setRows((current) => {
      const next = [...current];
      const target = rowIndex + direction;
      if (target < 0 || target >= next.length) return current;
      [next[rowIndex], next[target]] = [next[target]!, next[rowIndex]!];
      return next;
    });
  }

  async function sendTest() {
    if (!editor || !draftValid) {
      showToast('error', 'Message is not ready', 'Enter a message within Telegram’s 4,096-character limit.');
      return;
    }
    setTestSending(true);
    try {
      await invoke('test', { editor_content: editor.getJSON(), inline_keyboard: rows });
      showToast('success', 'Test message sent', 'Check the Telegram account linked to your administrator profile.');
    } catch (error) {
      showToast('error', 'Test message failed', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setTestSending(false);
    }
  }

  async function persistDraft(): Promise<string> {
    if (!editor || !draftValid || !label.trim()) {
      throw new Error('Enter a label and valid message before saving the draft.');
    }
    const idempotencyKey = editingDraftId ? null : idempotencyKeyRef.current ?? crypto.randomUUID();
    if (idempotencyKey) idempotencyKeyRef.current = idempotencyKey;
    const result = await invoke('save_draft', {
      draft_id: editingDraftId,
      idempotency_key: idempotencyKey,
      label: label.trim(),
      editor_content: editor.getJSON(),
      inline_keyboard: rows,
    });
    if (typeof result.draft_id !== 'string') throw new Error('Draft save returned an invalid response.');
    setEditingDraftId(result.draft_id);
    idempotencyKeyRef.current = null;
    return result.draft_id;
  }

  async function saveDraft() {
    setSavingDraft(true);
    try {
      await persistDraft();
      showToast('success', 'Draft saved', 'You can continue editing it from broadcast history.');
      await refreshHistory();
    } catch (error) {
      showToast('error', 'Draft not saved', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setSavingDraft(false);
    }
  }

  async function loadDraft(entry: BroadcastHistoryEntry) {
    setLoadingDetails(entry.id);
    try {
      const result = await invoke('details', { broadcast_id: entry.id });
      const saved = result.broadcast && typeof result.broadcast === 'object'
        ? result.broadcast as Record<string, unknown>
        : {};
      const savedDocument = saved.editor_content;
      if (!savedDocument || typeof savedDocument !== 'object' || Array.isArray(savedDocument)
        || (savedDocument as Record<string, unknown>).type !== 'doc'
        || !Array.isArray((savedDocument as Record<string, unknown>).content)) {
        throw new Error('The saved draft content is invalid.');
      }
      if (!editor) throw new Error('The message editor is not ready.');
      editor.commands.setContent(savedDocument as Parameters<typeof editor.commands.setContent>[0]);
      setRows(Array.isArray(saved.inline_keyboard)
        ? saved.inline_keyboard.flatMap((row) => {
          if (!Array.isArray(row)) return [];
          const buttons = row.flatMap((button) => {
            if (!button || typeof button !== 'object' || Array.isArray(button)) return [];
            const value = button as Record<string, unknown>;
            return typeof value.text === 'string' && typeof value.url === 'string'
              ? [{ id: crypto.randomUUID(), text: value.text, url: value.url }]
              : [];
          });
          return buttons.length > 0 ? [buttons] : [];
        })
        : []);
      setLabel(typeof saved.label === 'string' ? saved.label : entry.label);
      setEditingDraftId(entry.id);
      setExpandedId(null);
      showToast('success', 'Draft loaded', 'Continue editing and save or review it when ready.');
    } catch (error) {
      showToast('error', 'Draft unavailable', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setLoadingDetails(null);
    }
  }

  async function launchBroadcast() {
    if (!editor || !draftValid || !label.trim()) return;
    setLaunching(true);
    try {
      let result: Record<string, unknown>;
      if (editingDraftId) {
        const draftId = await persistDraft();
        result = await invoke('launch_draft', { draft_id: draftId });
      } else {
        const idempotencyKey = idempotencyKeyRef.current ?? crypto.randomUUID();
        idempotencyKeyRef.current = idempotencyKey;
        result = await invoke('create', {
          label: label.trim(),
          editor_content: editor.getJSON(),
          inline_keyboard: rows,
          idempotency_key: idempotencyKey,
        });
      }
      idempotencyKeyRef.current = null;
      setEditingDraftId(null);
      setConfirming(false);
      showToast('success', 'Broadcast queued', `Delivery has been queued for ${Number(result.recipient_count) || 0} eligible users.`);
      await refreshHistory();
    } catch (error) {
      showToast('error', 'Broadcast not queued', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setLaunching(false);
    }
  }

  async function manageBroadcast(entry: BroadcastHistoryEntry, action: 'pause' | 'resume' | 'cancel') {
    if (action === 'cancel' && !window.confirm(`Cancel the remaining deliveries for "${entry.label}"? Already sent messages cannot be recalled.`)) return;
    try {
      await invoke('manage', { broadcast_id: entry.id, management_action: action });
      showToast('success', `Broadcast ${action === 'resume' ? 'resumed' : `${action}d`}.`);
      await refreshHistory();
    } catch (error) {
      showToast('error', 'Broadcast update failed', error instanceof Error ? error.message : 'Try again.');
    }
  }

  async function toggleDetails(entry: BroadcastHistoryEntry) {
    if (expandedId === entry.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(entry.id);
    if (deliveries[entry.id]) return;
    setLoadingDetails(entry.id);
    try {
      const result = await invoke('details', { broadcast_id: entry.id });
      setDeliveries((current) => ({
        ...current,
        [entry.id]: Array.isArray(result.deliveries) ? result.deliveries as DeliveryEntry[] : [],
      }));
    } catch (error) {
      showToast('error', 'Delivery details unavailable', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setLoadingDetails(null);
    }
  }

  const keyboard = rows
    .map((row) => row.filter((button) => button.text.trim() && isAllowedUrl(button.url))
      .map(({ text, url }) => ({ text: text.trim(), url: url.trim() })))
    .filter((row) => row.length > 0);

  return (
    <div className="space-y-4">
      <GlassCard className="space-y-4 border-brand-success/20 p-4 sm:p-5">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white"><Send className="h-4 w-4 text-brand-success" /> Telegram Broadcast</h3>
            {editingDraftId && <button type="button" className={buttonClass} onClick={() => {
              setEditingDraftId(null);
              setLabel('');
              setRows([]);
              editor?.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] });
            }}>New message</button>}
          </div>
          <p className="mt-1 text-xs leading-5 text-muted">Compose a rich Telegram message and queue it for FaucetX users who have started the bot and remain eligible. The existing in-app notification composer is unchanged.</p>
        </div>

        <label className="block space-y-1 text-xs font-semibold text-muted">
          Internal broadcast label
          <input value={label} onChange={(event) => setLabel(event.target.value)} maxLength={120} className={inputClass} placeholder="November product update" />
        </label>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-muted">Compose message</p>
            <span className={`text-[11px] ${characterCount > 4096 ? 'text-red-300' : 'text-muted'}`}>{characterCount.toLocaleString()} / 4,096</span>
          </div>
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] p-2" role="toolbar" aria-label="Message formatting">
            <button type="button" className={buttonClass} title="Bold" aria-label="Bold" onClick={() => editor?.chain().focus().toggleBold().run()}><Bold className="h-4 w-4" /></button>
            <button type="button" className={buttonClass} title="Italic" aria-label="Italic" onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic className="h-4 w-4" /></button>
            <button type="button" className={buttonClass} title="Underline" aria-label="Underline" onClick={() => editor?.chain().focus().toggleUnderline().run()}><UnderlineIcon className="h-4 w-4" /></button>
            <button type="button" className={buttonClass} title="Insert link" aria-label="Insert link" onClick={() => {
              if (!editor) return;
              const href = window.prompt('Enter an HTTP or HTTPS link');
              if (href && isAllowedUrl(href)) editor.chain().focus().setLink({ href: href.trim() }).run();
              else if (href) showToast('error', 'Link not added', 'Links must use a valid HTTP or HTTPS URL.');
            }}><Link2 className="h-4 w-4" /></button>
            <button type="button" className={buttonClass} title="Undo" aria-label="Undo" disabled={!editor?.can().undo()} onClick={() => editor?.chain().focus().undo().run()}><Undo2 className="h-4 w-4" /></button>
            <button type="button" className={buttonClass} title="Redo" aria-label="Redo" disabled={!editor?.can().redo()} onClick={() => editor?.chain().focus().redo().run()}><Redo2 className="h-4 w-4" /></button>
            <button type="button" className={buttonClass} title="Clear formatting" aria-label="Clear formatting" onClick={() => editor?.chain().focus().unsetAllMarks().clearNodes().run()}><Eraser className="h-4 w-4" /></button>
            <div className="relative">
              <button type="button" className={buttonClass} title="Insert emoji" aria-label="Insert emoji" aria-expanded={showEmoji} onClick={() => setShowEmoji((value) => !value)}><Smile className="h-4 w-4" /></button>
              {showEmoji && <div className="absolute left-0 top-12 z-20 grid w-48 grid-cols-6 gap-1 rounded-xl border border-white/10 bg-card p-2 shadow-xl">
                {EMOJI.map((emoji) => <button key={emoji} type="button" aria-label={`Insert ${emoji}`} className="rounded-lg p-2 text-lg hover:bg-white/10" onClick={() => { editor?.chain().focus().insertContent(emoji).run(); setShowEmoji(false); }}>{emoji}</button>)}
              </div>}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-card px-4 py-3 focus-within:border-brand-success/30">
            {editor ? <EditorContent editor={editor} /> : <div className="min-h-36" />}
          </div>
          {characterCount > 4096 && <p className="text-xs text-red-300">Telegram message limit exceeded. Shorten this draft before testing or sending.</p>}
        </section>

        <section className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
          <div className="flex items-center justify-between gap-2">
            <div><p className="text-xs font-bold text-white">Inline buttons</p><p className="mt-0.5 text-[11px] leading-4 text-muted">Only validated HTTP/HTTPS buttons are enabled. Callback buttons are unavailable because Notify has no secure callback handler.</p></div>
            <button type="button" disabled={rows.length >= 8} className={buttonClass} onClick={() => setRows((current) => [...current, [{ id: crypto.randomUUID(), text: '', url: '' }]])}><Plus className="h-4 w-4" /> Row</button>
          </div>
          {rows.length === 0 && <p className="rounded-lg bg-white/[0.03] p-3 text-xs text-muted">No inline buttons yet.</p>}
          {rows.map((row, rowIndex) => (
            <div key={row[0]?.id ?? rowIndex} className="space-y-2 rounded-xl border border-white/10 bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Button row {rowIndex + 1} · horizontal</p>
                <div className="flex gap-1">
                  <button type="button" className={buttonClass} disabled={rowIndex === 0} aria-label="Move row up" onClick={() => moveRow(rowIndex, -1)}><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button type="button" className={buttonClass} disabled={rowIndex === rows.length - 1} aria-label="Move row down" onClick={() => moveRow(rowIndex, 1)}><ArrowDown className="h-3.5 w-3.5" /></button>
                  <button type="button" className={buttonClass} aria-label="Delete row" onClick={() => setRows((current) => current.filter((_, index) => index !== rowIndex))}><X className="h-3.5 w-3.5" /></button>
                </div>
              </div>
              {row.map((button, buttonIndex) => (
                <div key={button.id} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
                  <input value={button.text} onChange={(event) => updateButton(rowIndex, buttonIndex, { text: event.target.value })} maxLength={64} className={inputClass} placeholder="Button label" aria-label="Button label" />
                  <input value={button.url} onChange={(event) => updateButton(rowIndex, buttonIndex, { url: event.target.value })} maxLength={2048} className={inputClass} placeholder="https://example.com" aria-label="Button URL" />
                  <div className="flex gap-1">
                    <button type="button" className={buttonClass} disabled={buttonIndex === 0} aria-label="Move button left" onClick={() => moveButton(rowIndex, buttonIndex, -1)}><ArrowUp className="h-3.5 w-3.5 sm:rotate-[-90deg]" /></button>
                    <button type="button" className={buttonClass} disabled={buttonIndex === row.length - 1} aria-label="Move button right" onClick={() => moveButton(rowIndex, buttonIndex, 1)}><ArrowDown className="h-3.5 w-3.5 sm:rotate-[-90deg]" /></button>
                    <button type="button" className={buttonClass} aria-label="Delete button" onClick={() => setRows((current) => current.map((items, index) => index === rowIndex ? items.filter((_, at) => at !== buttonIndex) : items).filter((items) => items.length > 0))}><Minus className="h-3.5 w-3.5" /></button>
                  </div>
                  {button.url && !isAllowedUrl(button.url) && <p className="text-xs text-red-300 sm:col-span-3">Use a valid HTTP or HTTPS destination.</p>}
                </div>
              ))}
              <button type="button" disabled={row.length >= 8 || validButtons >= 100} className={buttonClass} onClick={() => setRows((current) => current.map((items, index) => index === rowIndex ? [...items, { id: crypto.randomUUID(), text: '', url: '' }] : items))}><Plus className="h-3.5 w-3.5" /> Button in this row</button>
            </div>
          ))}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="text-xs font-bold text-white">Telegram preview</p><p className="text-[11px] text-muted">Preview updates with the current draft and inline buttons.</p></div>
            <button type="button" className={buttonClass} onClick={() => {
              setPreviewOpen(true);
              requestAnimationFrame(() => previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
            }}><ExternalLink className="h-3.5 w-3.5" /> Preview message</button>
          </div>
          {previewOpen && <div ref={previewRef}><TelegramPreview document={document} rows={keyboard} /></div>}
        </section>

        <section className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
          <div className="flex items-start justify-between gap-3">
            <div><p className="text-xs font-bold text-white">Potential recipients</p><p className="mt-1 text-xs text-muted">Registered FaucetX users who meet the account eligibility requirements. Actual delivery depends on whether Telegram allows the bot to message each user.</p></div>
            <button type="button" className={buttonClass} onClick={() => void refreshAudience()} aria-label="Refresh potential recipients count"><RefreshCw className="h-3.5 w-3.5" /></button>
          </div>
          <div className="flex items-center gap-2 rounded-lg bg-white/[0.04] p-3 text-sm text-white"><Users className="h-4 w-4 text-muted" />{audienceCount === null ? 'Estimating potential recipients…' : `${audienceCount.toLocaleString()} potential recipients`}</div>
        </section>

        <div className="grid gap-2 sm:grid-cols-3">
          <button type="button" className={`${buttonClass} w-full`} disabled={testSending || !draftValid || !allButtonsValid} onClick={() => void sendTest()}>
            {testSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {testSending ? 'Sending test…' : 'Send test to my Telegram'}
          </button>
          <button type="button" className={`${buttonClass} w-full`} disabled={savingDraft || launching || !label.trim() || !draftValid || !allButtonsValid} onClick={() => void saveDraft()}>
            {savingDraft ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
            {savingDraft ? 'Saving draft…' : editingDraftId ? 'Save draft changes' : 'Save draft'}
          </button>
          <button type="button" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-btn px-4 py-2 text-sm font-bold text-white disabled:opacity-40" disabled={launching || !label.trim() || !draftValid || !allButtonsValid || audienceCount === null || audienceCount < 1} onClick={() => setConfirming(true)}>
            <Send className="h-4 w-4" /> Review broadcast
          </button>
        </div>
        <p className="text-[11px] leading-4 text-muted">Delivery is queued server-side at a conservative maximum of about 14 messages per second. Rate-limited requests are retried; blocked chats are marked inaccessible. Ambiguous network outcomes are not retried automatically to avoid duplicate messages.</p>
      </GlassCard>

      <GlassCard className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div><h3 className="text-sm font-bold text-white">Broadcast history</h3><p className="mt-1 text-xs text-muted">Delivery status and recent recipient outcomes.</p></div>
          <button type="button" className={buttonClass} aria-label="Refresh broadcast history" onClick={() => void refreshHistory()}><RefreshCw className="h-3.5 w-3.5" /></button>
        </div>
        {historyLoading ? <div className="flex items-center gap-2 py-4 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading broadcasts…</div>
          : history.length === 0 ? <p className="rounded-lg bg-white/[0.03] p-3 text-xs text-muted">No Telegram broadcasts yet.</p>
          : <div className="space-y-2">
            {history.map((entry) => (
              <div key={entry.id} className="rounded-xl border border-white/10 bg-white/[0.025]">
                <button type="button" className="w-full space-y-2 p-3 text-left" onClick={() => void toggleDetails(entry)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="truncate text-sm font-bold text-white">{entry.label}</p><p className="mt-0.5 text-[11px] text-muted">{entry.creator?.first_name || (entry.creator?.username ? `@${entry.creator.username}` : `Admin ${entry.created_by.slice(0, 8)}`)} · {timeAgo(entry.created_at)}</p></div>
                    <Badge color={statusColor(entry.status)} size="sm">{entry.status}</Badge>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                    <span>{entry.recipient_count.toLocaleString()} potential recipients</span>
                    <span className="text-emerald-300">{entry.counts.sent} sent</span>
                    <span>{entry.counts.failed} failed</span>
                    <span>{entry.counts.blocked} inaccessible</span>
                    <span>{entry.counts.pending + entry.counts.sending} pending</span>
                    <span className="ml-auto">{expandedId === entry.id ? <ChevronUp className="inline h-3.5 w-3.5" /> : <ChevronDown className="inline h-3.5 w-3.5" />}</span>
                  </div>
                </button>
                {entry.can_manage && entry.status === 'DRAFT' && (
                  <div className="px-3 pb-3">
                    <button type="button" className={buttonClass} disabled={loadingDetails === entry.id} onClick={() => void loadDraft(entry)}>
                      {loadingDetails === entry.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
                      Edit draft
                    </button>
                  </div>
                )}
                {entry.can_manage && ['QUEUED', 'SENDING', 'PAUSED'].includes(entry.status) && (
                  <div className="flex gap-2 px-3 pb-3">
                    {entry.status === 'PAUSED'
                      ? <button type="button" className={buttonClass} onClick={() => void manageBroadcast(entry, 'resume')}><Send className="h-3.5 w-3.5" /> Resume</button>
                      : <button type="button" className={buttonClass} onClick={() => void manageBroadcast(entry, 'pause')}><Minus className="h-3.5 w-3.5" /> Pause</button>}
                    <button type="button" className={`${buttonClass} text-red-200`} onClick={() => void manageBroadcast(entry, 'cancel')}><XCircle className="h-3.5 w-3.5" /> Cancel remaining</button>
                  </div>
                )}
                {expandedId === entry.id && (
                  <div className="space-y-2 border-t border-white/10 px-3 py-3">
                    {loadingDetails === entry.id ? <p className="text-xs text-muted">Loading delivery details…</p>
                      : (deliveries[entry.id] ?? []).length === 0 ? <p className="text-xs text-muted">No recipient delivery details returned.</p>
                        : (deliveries[entry.id] ?? []).map((delivery, index) => (
                          <div key={`${entry.id}-${index}`} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="text-white">{delivery.status}</span>
                            <span className="text-muted">{delivery.attempts} attempt{delivery.attempts === 1 ? '' : 's'}</span>
                            {delivery.last_error_code && <span className="font-mono text-amber-200">{delivery.last_error_code}</span>}
                            {delivery.status === 'PENDING' && <span className="text-muted">Next attempt {new Date(delivery.next_attempt_at).toLocaleString()}</span>}
                            {delivery.sent_at && <span className="text-muted">{new Date(delivery.sent_at).toLocaleString()}</span>}
                          </div>
                        ))}
                    <p className="text-[10px] text-muted">Delivery rows show status only; Telegram chat identifiers and user records are not exposed.</p>
                  </div>
                )}
              </div>
            ))}
          </div>}
      </GlassCard>

      {confirming && (
        <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/70 p-3 sm:items-center">
          <div role="dialog" aria-modal="true" aria-labelledby="broadcast-confirm-title" className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl border border-white/10 bg-card p-4 shadow-2xl sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div><h3 id="broadcast-confirm-title" className="text-base font-bold text-white">Review Telegram broadcast</h3><p className="mt-1 text-xs text-muted">Final review before queueing this message.</p></div>
              <button type="button" className={buttonClass} aria-label="Close review" onClick={() => setConfirming(false)}><X className="h-4 w-4" /></button>
            </div>
            <p className="rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-xs leading-5 text-amber-100">This queues a Telegram message to {audienceCount?.toLocaleString()} potential recipients. Messages already delivered cannot be recalled. The same request cannot create a duplicate broadcast.</p>
            <p className="text-xs font-bold text-white">{label}</p>
            <TelegramPreview document={document} rows={keyboard} />
            <div className="flex gap-2">
              <button type="button" className={`${buttonClass} flex-1`} disabled={launching} onClick={() => setConfirming(false)}>Cancel</button>
              <button type="button" className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-btn px-4 py-2 text-sm font-bold text-white disabled:opacity-40" disabled={launching || !draftValid} onClick={() => void launchBroadcast()}>
                {launching ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                {launching ? 'Queueing…' : 'Confirm & queue broadcast'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
