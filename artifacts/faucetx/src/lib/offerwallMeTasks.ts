import { apiUrl } from './apiBase';

export interface OfferwallMeTask {
  id: string;
  title: string;
  provider: string | null;
  image: string | null;
  description: string | null;
  instructions: string | null;
  rewardUnits: number | null;
  rewardAmount: string | null;
  estimatedFcx: number | null;
  duration: number | null;
  status: string | null;
  devices: string[];
  countries: string[];
  launchTicket: string | null;
}

export type OfferwallMeTaskSessionStatus = 'started' | 'submitting' | 'submitted' | 'expired';

export interface OfferwallMeTaskSession {
  id: string;
  provider_task_id: string;
  title: string;
  provider: string | null;
  image_url: string | null;
  instructions: string | null;
  provider_reward: string | null;
  estimated_fcx: number | null;
  estimated_usd: number | null;
  devices: string[];
  countries: string[];
  status: OfferwallMeTaskSessionStatus;
  proof_text: string | null;
  provider_status: string | null;
  provider_message: string | null;
  started_at: string;
  expires_at: string;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OfferwallMeReward {
  id: string;
  provider_reward: number;
  provider_reward_value: number;
  fcx_reward: number;
  status: 'completed' | 'reversed' | 'reversal_pending';
  offer_name: string | null;
  offer_type: string | null;
  completed_at: string | null;
  reversed_at: string | null;
  created_at: string;
}

export class OfferwallMeTaskRequestError extends Error {
  code: string;
  status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'OfferwallMeTaskRequestError';
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  });
  if (!response.ok) {
    let message = `Offerwall.me request failed (${response.status}).`;
    let code = response.status >= 500 ? 'provider_api_failure' : 'invalid_task_configuration';
    try {
      const result: unknown = await response.json();
      if (result && typeof result === 'object') {
        const details = result as Record<string, unknown>;
        if (typeof details.error === 'string') message = details.error;
        if (typeof details.code === 'string') code = details.code;
      }
    } catch {
      message = `Offerwall.me request failed (${response.status}).`;
    }
    throw new OfferwallMeTaskRequestError(message, code, response.status);
  }
  return await response.json() as T;
}

function isOfferwallMeTask(value: unknown): value is OfferwallMeTask {
  if (!value || typeof value !== 'object') return false;
  const task = value as Record<string, unknown>;
  return typeof task.id === 'string'
    && typeof task.title === 'string'
    && (task.provider === null || typeof task.provider === 'string')
    && (task.image === null || typeof task.image === 'string')
    && (task.description === null || typeof task.description === 'string')
    && (task.instructions === null || typeof task.instructions === 'string')
    && (task.estimatedFcx === null || (typeof task.estimatedFcx === 'number' && Number.isFinite(task.estimatedFcx)))
    && Array.isArray(task.devices) && task.devices.every((entry) => typeof entry === 'string')
    && Array.isArray(task.countries) && task.countries.every((entry) => typeof entry === 'string')
    && (task.launchTicket === null || typeof task.launchTicket === 'string');
}

export async function fetchOfferwallMeTasks(token: string): Promise<OfferwallMeTask[]> {
  const result = await request<{ data?: unknown }>('/api/offerwallme/api/tasks', token);
  if (!Array.isArray(result.data) || !result.data.every(isOfferwallMeTask)) {
    throw new Error('Offerwall.me returned an invalid task list.');
  }
  return result.data;
}

export async function fetchOfferwallMeTaskSessions(token: string): Promise<{
  sessions: OfferwallMeTaskSession[];
  serverNow: string;
}> {
  const result = await request<{ sessions?: unknown; serverNow?: unknown }>(
    '/api/offerwallme/api/tasks/sessions',
    token,
  );
  if (!Array.isArray(result.sessions) || typeof result.serverNow !== 'string') {
    throw new Error('Offerwall.me returned invalid task sessions.');
  }
  return {
    sessions: result.sessions as OfferwallMeTaskSession[],
    serverNow: result.serverNow,
  };
}

export async function startOfferwallMeTask(token: string, taskId: string): Promise<{
  session: OfferwallMeTaskSession;
  launchTicket: string | null;
  serverNow: string;
}> {
  return await request('/api/offerwallme/api/tasks/start', token, {
    method: 'POST',
    body: JSON.stringify({ taskId }),
  });
}

export async function getOfferwallMeLaunchTicket(token: string, sessionId: string): Promise<string> {
  const result = await request<{ launchTicket?: unknown }>('/api/offerwallme/api/tasks/launch', token, {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  });
  if (typeof result.launchTicket !== 'string') {
    throw new Error('Offerwall.me did not return a task launch link.');
  }
  return result.launchTicket;
}

export async function submitOfferwallMeTaskProof(
  token: string,
  sessionId: string,
  proof: string,
): Promise<{ status: string | null; message: string | null; duplicate: boolean }> {
  return await request('/api/offerwallme/api/tasks/submit', token, {
    method: 'POST',
    body: JSON.stringify({ sessionId, proof }),
  });
}

export async function fetchOfferwallMeRewards(token: string): Promise<OfferwallMeReward[]> {
  const result = await request<{ rewards?: unknown }>('/api/offerwallme/rewards', token);
  if (!Array.isArray(result.rewards)) {
    throw new Error('Offerwall.me returned invalid reward history.');
  }
  return result.rewards as OfferwallMeReward[];
}
