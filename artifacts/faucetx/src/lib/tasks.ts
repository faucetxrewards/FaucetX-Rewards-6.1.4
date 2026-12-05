import { supabase } from './supabase';
import { apiUrl } from './apiBase';
import type { BuilderVerificationMethod, SponsoredTask, TaskCompletion, TaskDispute, TaskSession } from './types';

export const AVAILABLE_TASK_STATUS = 'active';
export const DEFAULT_TELEGRAM_TASK_BANNER = '/telegram-task-banner.png';

export function getTaskBanner(task: Pick<SponsoredTask, 'banner_image' | 'category'>) {
  return task.banner_image || (task.category === 'telegram_join' ? DEFAULT_TELEGRAM_TASK_BANNER : null);
}

function participantTask(task: SponsoredTask): SponsoredTask {
  if (!task.task_config) return { ...task, secret_code: null };
  return {
    ...task,
    // Verification secrets and provider endpoints are never needed by the
    // participant client. The database gate keeps those values server-side.
    secret_code: null,
    task_config: {
      ...task.task_config,
      verification: {
        ...task.task_config.verification,
        secret_code: null,
        postback_url: null,
        postback_secret: null,
        completion_challenge: null,
      },
    },
  };
}

export function isTaskAvailable(task: SponsoredTask) {
  const now = new Date();
  const startsAt = task.starts_at ? new Date(task.starts_at) : new Date(0);

  return (
    task.status === AVAILABLE_TASK_STATUS &&
    startsAt <= now &&
    (!task.expires_at || new Date(task.expires_at) >= now) &&
    (task.budget === 0 || task.spent + task.reward_amount <= task.budget) &&
    (task.max_participants === 0 || task.completed_count < task.max_participants)
  );
}

export function detectDeviceType() {
  if (typeof navigator === 'undefined') return undefined;
  const ua = navigator.userAgent || '';
  if (/Mobi|Android|iPhone|iPod|Opera Mini|IEMobile/.test(ua)) return 'mobile';
  if (/iPad|Tablet/.test(ua)) return 'tablet';
  return 'desktop';
}

export function detectCountryCode() {
  if (typeof navigator === 'undefined') return undefined;
  const locale = navigator.language || navigator.languages?.[0] || '';
  const code = locale.split('-')[1] || locale.split('_')[1] || locale.slice(-2);
  return code ? code.toUpperCase() : undefined;
}

export function matchesTaskTargeting(task: SponsoredTask, countryCode?: string, deviceType?: string) {
  if (task.country_targeting && task.country_targeting.length > 0) {
    if (!countryCode || !task.country_targeting.includes(countryCode)) return false;
  }
  if (task.device_targeting && task.device_targeting.length > 0) {
    if (!deviceType || !task.device_targeting.includes(deviceType)) return false;
  }
  return true;
}

export async function fetchAvailableTasks(countryCode?: string, deviceType?: string, limit?: number) {
  // Primary path: call the RPC in the DB which may apply server-side visibility rules
  try {
    const { data, error } = await supabase.rpc('get_available_tasks', {
      p_country_code: countryCode ?? null,
      p_device_type: deviceType ?? null,
      p_limit: limit ?? null,
    });
    if (error) throw error;
    return (data as SponsoredTask[] | null ?? []).map((task) => participantTask(task));
  } catch (rpcErr) {
    // Fallback: some Supabase setups may not have the RPC installed or it may fail.
    // Fall back to querying the sponsored_tasks table and apply the same filters client-side.
    console.warn('get_available_tasks RPC failed, falling back to sponsored_tasks query', rpcErr);
    try {
      let query: any = supabase.from('sponsored_tasks').select('*').eq('status', AVAILABLE_TASK_STATUS).order('reward_amount', { ascending: false });
      if (limit && Number.isInteger(limit)) query = query.limit(limit);
      const { data, error } = await query;
      if (error) throw error;
      const rows = (data ?? []) as SponsoredTask[];
      // Apply same availability & targeting checks as server function
      const filtered = rows.filter((t) => isTaskAvailable(t) && matchesTaskTargeting(t, countryCode, deviceType));
      return filtered.slice(0, limit ?? filtered.length).map(participantTask);
    } catch (fallbackErr) {
      // Re-throw original RPC error if fallback also fails so callers can handle it.
      console.error('Fallback fetchAvailableTasks failed', fallbackErr);
      throw rpcErr;
    }
  }
}

export async function fetchTaskCompletions(userId: string) {
  const { data, error } = await supabase
    .from('task_completions')
    .select('task_id, repeat_number')
    .eq('user_id', userId);
  if (error) throw error;
  return (data ?? []) as TaskCompletion[];
}

export async function fetchTaskSessions(userId: string) {
  const { data, error } = await supabase
    .from('task_sessions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as TaskSession[];
}

export async function fetchTaskSubmissions(userId: string) {
  const { data, error } = await supabase
    .from('task_sessions')
    .select(`
      *,
      sponsored_tasks (
        id,
        title,
        description,
        category,
        banner_image,
        reward_amount,
        status,
        verification_method,
        task_config,
        created_at,
        updated_at
      )
    `)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as TaskSession[];
}

export async function fetchTaskDisputes(userId: string) {
  const { data, error } = await supabase
    .from('task_disputes')
    .select(`
      *,
      sponsored_tasks (
        id,
        title,
        description,
        category,
        banner_image,
        reward_amount,
        status,
        verification_method,
        task_config,
        created_at,
        updated_at
      ),
      task_sessions (
        id,
        task_id,
        user_id,
        status,
        proof_url,
        started_at,
        action_opened_at,
        verification_started_at,
        verified_at,
        rewarded_at,
        expires_at,
        attempt_count,
        last_error,
        last_error_code,
        review_note,
        repeat_number,
        completion_id,
        created_at,
        updated_at
      )
    `)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as TaskDispute[];
}

export async function fileTaskDispute(sessionId: string, reason: string, evidence?: string) {
  return supabase.rpc('file_task_dispute', {
    p_session_id: sessionId,
    p_reason: reason,
    p_evidence: evidence?.trim() || null,
  });
}

export async function startTaskSession(taskId: string, countryCode?: string, deviceType?: string) {
  void countryCode;
  void deviceType;
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) return { data: null, error: sessionError };
  if (!session?.access_token) return { data: null, error: new Error('Authentication required') };
  try {
    const response = await fetch(apiUrl('/api/tasks/start'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ taskId }),
      cache: 'no-store',
    });
    const data: unknown = await response.json();
    if (!response.ok) {
      const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Unable to start task (${response.status}).`;
      return { data: null, error: new Error(message) };
    }
    return { data, error: null };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error : new Error('Unable to start task') };
  }
}

export async function fetchTaskServerTime() {
  const { data, error } = await supabase.rpc('get_task_server_time');
  if (error) throw error;
  if (typeof data !== 'string' && typeof data !== 'number') {
    throw new Error('Task server did not return its current time.');
  }
  return new Date(data).toISOString();
}

export async function markTaskActionOpened(sessionId: string) {
  return supabase.rpc('mark_task_action_opened', { p_session_id: sessionId });
}

export async function verifyTaskSession(sessionId: string, verificationData: Record<string, unknown> = {}) {
  return supabase.rpc('verify_task_session', {
    p_session_id: sessionId,
    p_verification_data: verificationData,
  });
}

export async function submitTaskProof(
  sessionId: string,
  proofText: string | null,
  proofPath: string | null,
) {
  return supabase.rpc('submit_task_proof', {
    p_session_id: sessionId,
    p_proof_text: proofText,
    p_proof_path: proofPath,
  });
}

export async function fetchApprovedTaskHistory(userId: string) {
  const { data, error } = await supabase
    .from('task_completions')
    .select(`
      id,
      task_id,
      reward_amount,
      repeat_number,
      created_at,
      sponsored_tasks (
        id,
        title,
        description,
        category,
        banner_image
      )
    `)
    .eq('user_id', userId)
    .eq('verified', true)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []) as unknown as TaskCompletion[];
}

export async function saveTaskVerificationSecrets(
  taskId: string,
  verificationMethod: BuilderVerificationMethod,
  secrets: {
    secretCode?: string | null;
    postbackSecret?: string | null;
    completionChallenge?: string | null;
  } = {},
) {
  return supabase.rpc('set_task_verification_secrets', {
    p_task_id: taskId,
    p_verification_method: verificationMethod,
    p_secret_code: secrets.secretCode ?? null,
    p_postback_secret: secrets.postbackSecret ?? null,
    p_completion_challenge: secrets.completionChallenge ?? null,
  });
}

export async function fetchTaskVerificationSecretStatus(taskId: string) {
  return supabase.rpc('get_task_verification_secret_status', { p_task_id: taskId });
}

export async function testTelegramBotConnection(chatId: string) {
  try {
    const response = await supabase.functions.invoke('test-telegram-bot', {
      body: { chat_id: chatId },
    });
    return response;
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Connection test failed' };
  }
}

export async function getTelegramChatAccessStatus(taskId: string) {
  return supabase.from('telegram_chat_access')
    .select('bot_has_access, access_verified_at, access_error, last_check_at')
    .eq('task_id', taskId)
    .single();
}

export async function completeSponsoredTask(
  taskId: string,
  verificationData: Record<string, unknown> | null = null,
  countryCode?: string,
  deviceType?: string,
  taskConfig?: SponsoredTask['task_config'],
) {
  const payload = {
    p_task_id: taskId,
    p_verification_data: {
      ...verificationData,
      country_code: countryCode,
      device_type: deviceType,
    },
  };

  const verification = await supabase.rpc('verify_task_completion', {
    p_task_id: taskId,
    p_verification_data: payload.p_verification_data,
  });

  if (verification.error) {
    // Keep older installations working for legacy rows. New builder rows must
    // have the verification migration installed instead of bypassing it.
    if (taskConfig?.version === 1 || !/function .*verify_task_completion|does not exist/i.test(verification.error.message)) {
      return { data: null, error: verification.error };
    }
    console.warn('verify_task_completion is unavailable; using legacy completion path');
  } else if (!verification.data?.verified) {
    return { data: verification.data, error: null };
  }

  const { data, error } = await supabase.rpc('complete_task', payload);
  return { data, error };
}
