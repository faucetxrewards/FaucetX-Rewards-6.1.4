import { useEffect, useRef, useState } from 'react';
import { Image, ListChecks } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { loadAdsgramSdk } from '../../lib/ads';
import { supabase } from '../../lib/supabase';
import { showToast } from '../ui/Toast';

const TASK_BLOCK_ID_PATTERN = /^task-\d+$/;
const ADSGRAM_TASK_AVAILABILITY_POLL_MS = 500;
const ADSGRAM_TASK_AVAILABILITY_TIMEOUT_MS = 30_000;

type TaskState = 'unconfigured' | 'loading' | 'ready' | 'empty' | 'timeout' | 'error';
type AdsgramTaskEntity = {
  data?: unknown;
  doneTimestamp?: number;
};
type AdsgramTaskElement = HTMLElement & {
  _hasTaskEntityData?: () => boolean;
  taskEntity?: AdsgramTaskEntity;
};

function hasAvailableAdsgramTask(element: HTMLElement): boolean {
  const taskElement = element as AdsgramTaskElement;
  return typeof taskElement._hasTaskEntityData === 'function' &&
    taskElement._hasTaskEntityData() &&
    Boolean(taskElement.taskEntity?.data) &&
    typeof taskElement.taskEntity?.doneTimestamp !== 'number';
}

function getAdsgramTaskData(element: HTMLElement): unknown {
  return (element as AdsgramTaskElement).taskEntity?.data;
}

export function AdsgramTelegramTasks({
  compact = false,
  onCompletionStatusChange,
}: {
  compact?: boolean;
  onCompletionStatusChange?: (status: {
    completionCount: number;
    dailyLimit: number;
    reward: number;
    pendingReward: number;
    rewardsClaimed: boolean;
    completedReward?: number;
  }) => void;
}) {
  const { settings, refreshProfile } = useAuth();
  const mountRef = useRef<HTMLDivElement>(null);
  const completionStatusChangeRef = useRef(onCompletionStatusChange);
  completionStatusChangeRef.current = onCompletionStatusChange;
  const refreshProfileRef = useRef(refreshProfile);
  refreshProfileRef.current = refreshProfile;
  const refreshTaskRef = useRef<() => void>(() => {});
  const blockId = settings?.adsgram_task_block_id?.trim() ?? '';
  const configured = TASK_BLOCK_ID_PATTERN.test(blockId);
  const [state, setState] = useState<TaskState>('unconfigured');
  const [taskMessage, setTaskMessage] = useState('');
  const [completionStatus, setCompletionStatus] = useState<{
    completionCount: number;
    dailyLimit: number;
    reward: number;
    pendingReward: number;
    rewardsClaimed: boolean;
    completedReward?: number;
  } | null>(null);

  useEffect(() => {
    if (!configured || !mountRef.current) {
      if (!configured) setState('unconfigured');
      return;
    }
    setState('loading');
    setTaskMessage('');
    let active = true;
    let availabilityPoll: number | null = null;
    let availabilityTimeout: number | null = null;
    let sdkReady = false;
    let mounted = false;
    let previousTaskData: unknown;
    let waitingForFreshTask = false;
    let confirmedCompletionCount: number | null = null;
    let pendingRewards = 0;
    let trackingRewards = false;
    const publishCompletionStatus = (status: NonNullable<typeof completionStatus>) => {
      setCompletionStatus(status);
      completionStatusChangeRef.current?.(status);
    };
    const readCompletionStatus = async () => {
      const { data, error } = await supabase.functions.invoke('daily-missions', {
        body: { action: 'status' },
      });
      if (error) throw error;
      const missions: unknown = data?.missions;
      const mission = Array.isArray(missions)
        ? missions.find((item: unknown): item is Record<string, unknown> =>
            typeof item === 'object' &&
            item !== null &&
            'id' in item &&
            item.id === 'adsgram_task')
        : null;
      if (
        !mission ||
        typeof mission.completionCount !== 'number' ||
        !Number.isInteger(mission.completionCount) ||
        typeof mission.dailyLimit !== 'number' ||
        !Number.isInteger(mission.dailyLimit) ||
        mission.dailyLimit < 1 ||
        typeof mission.reward !== 'number' ||
        typeof mission.pendingReward !== 'number' ||
        typeof mission.rewardsClaimed !== 'boolean'
      ) {
        throw new Error('Adsgram completion status is unavailable.');
      }
      return {
        completionCount: mission.completionCount,
        dailyLimit: mission.dailyLimit,
        reward: mission.reward,
        pendingReward: mission.pendingReward,
        rewardsClaimed: mission.rewardsClaimed,
        completedReward:
          typeof mission.completedReward === 'number'
            ? mission.completedReward
            : undefined,
      };
    };
    const initialCompletionStatus = readCompletionStatus().then((status) => {
      confirmedCompletionCount = status.completionCount;
      publishCompletionStatus(status);
      return status;
    }).catch((error: unknown) => {
      console.error('Unable to load Adsgram completion status:', error);
      return null;
    });
    const trackSuccessfulRewards = async () => {
      if (trackingRewards) return;
      trackingRewards = true;
      try {
        const initialStatus = await initialCompletionStatus;
        if (!initialStatus) {
          pendingRewards = 0;
          return;
        }

        for (let attempt = 0; attempt < 30 && pendingRewards > 0 && active; attempt++) {
          const currentStatus = await readCompletionStatus();
          const previousCount = confirmedCompletionCount ?? initialStatus.completionCount;
          const newlyVerified = Math.max(
            currentStatus.completionCount - previousCount,
            0,
          );
          const notifications = Math.min(pendingRewards, newlyVerified);
          publishCompletionStatus(currentStatus);
          if (newlyVerified > 0) {
            confirmedCompletionCount = currentStatus.completionCount;
            pendingRewards -= notifications;
            await refreshProfileRef.current().catch((error: unknown) => {
              console.error('Unable to refresh wallet after Adsgram reward:', error);
              if (active) {
                showToast(
                  'warning',
                  'Reward credited',
                  'Your wallet balance could not refresh. Reopen FaucetX to sync it.',
                );
              }
            });
            for (let index = 0; index < notifications; index++) {
              const remaining = Math.max(
                currentStatus.dailyLimit - currentStatus.completionCount,
                0,
              );
              if (active) {
                showToast(
                  'success',
                  'Adsgram task completed',
                  remaining > 0
                    ? `Your session reward was credited. ${remaining} more ${remaining === 1 ? 'session is' : 'sessions are'} available today.`
                    : "Your session reward was credited, and today's target is complete.",
                );
              }
            }
          }
          if (pendingRewards > 0) {
            await new Promise((resolve) => window.setTimeout(resolve, 1000));
          }
        }
        pendingRewards = 0;
      } catch (error) {
        console.error('Unable to confirm Adsgram reward:', error);
        pendingRewards = 0;
      } finally {
        trackingRewards = false;
      }
    };
    const stopAvailabilityPoll = () => {
      if (availabilityPoll !== null) {
        window.clearInterval(availabilityPoll);
        availabilityPoll = null;
      }
      if (availabilityTimeout !== null) {
        window.clearTimeout(availabilityTimeout);
        availabilityTimeout = null;
      }
    };
    const detectAvailableTask = () => {
      if (!active) return false;
      try {
        if (
          waitingForFreshTask &&
          getAdsgramTaskData(taskElement) === previousTaskData
        ) {
          return false;
        }
        if (!hasAvailableAdsgramTask(taskElement)) return false;
      } catch (error) {
        console.error('Unable to inspect Adsgram task availability:', error);
        stopAvailabilityPoll();
        setTaskMessage('Adsgram could not check for a task. Refresh to try again.');
        setState('error');
        return true;
      }
      waitingForFreshTask = false;
      setState('ready');
      stopAvailabilityPoll();
      return true;
    };
    const watchForAvailableTask = (checkImmediately = true) => {
      stopAvailabilityPoll();
      setTaskMessage('');
      setState('loading');
      if (checkImmediately && detectAvailableTask()) return;
      availabilityPoll = window.setInterval(
        detectAvailableTask,
        ADSGRAM_TASK_AVAILABILITY_POLL_MS,
      );
      availabilityTimeout = window.setTimeout(() => {
        stopAvailabilityPoll();
        if (active) {
          setTaskMessage('No task appeared within 30 seconds. Refresh to check again.');
          setState('timeout');
        }
      }, ADSGRAM_TASK_AVAILABILITY_TIMEOUT_MS);
    };
    const taskElement = document.createElement('adsgram-task');
    taskElement.setAttribute('data-block-id', blockId);
    taskElement.setAttribute('data-debug', 'false');
    taskElement.setAttribute('data-debug-console', 'false');
    taskElement.className = 'adsgram-task-widget';
    taskElement.style.display = 'block';
    taskElement.style.width = '100%';
    taskElement.style.boxSizing = 'border-box';
    taskElement.style.height = '100%';
    taskElement.style.maxHeight = '100%';
    taskElement.style.padding = '10px';
    taskElement.style.border = '0';
    taskElement.style.borderRadius = '18px';
    taskElement.style.overflow = 'hidden';
    taskElement.style.backgroundColor = 'transparent';
    taskElement.style.color = 'white';
    taskElement.style.fontFamily = 'inherit';
    taskElement.style.setProperty('--adsgram-task-font-size', '14px');
    taskElement.style.setProperty('--adsgram-task-icon-size', '48px');
    taskElement.style.setProperty('--adsgram-task-icon-title-gap', '8px');
    taskElement.style.setProperty('--adsgram-task-icon-border-radius', '15px');
    taskElement.style.setProperty('--adsgram-task-button-width', '72px');

    const visitSlot = document.createElement('div');
    visitSlot.slot = 'button';
    visitSlot.className = 'inline-flex h-10 min-h-11 min-w-[72px] items-center justify-center rounded-xl bg-btn px-2 text-[15px] font-bold text-white';
    visitSlot.style.backgroundImage = 'linear-gradient(135deg, #8B5CF6, #4F8BFF)';
    visitSlot.style.color = '#FFFFFF';
    visitSlot.style.textAlign = 'center';
    visitSlot.textContent = 'Visit';

    const claimSlot = document.createElement('div');
    claimSlot.slot = 'claim';
    claimSlot.className = 'inline-flex h-10 min-h-11 min-w-[72px] items-center justify-center rounded-xl bg-btn px-4 text-[15px] font-bold text-white';
    claimSlot.style.backgroundImage = 'linear-gradient(135deg, #8B5CF6, #4F8BFF)';
    claimSlot.textContent = 'Claim';

    const doneSlot = document.createElement('div');
    doneSlot.slot = 'done';
    doneSlot.className = 'inline-flex h-10 min-h-11 min-w-[72px] items-center justify-center rounded-xl border border-cardLine bg-cardRaised px-4 text-[15px] font-bold text-muted';
    doneSlot.textContent = 'Completed';

    taskElement.append(visitSlot, claimSlot, doneSlot);

    const onError = () => {
      stopAvailabilityPoll();
      if (active) {
        setTaskMessage('Adsgram encountered an error while loading the task. Refresh to try again.');
        setState('error');
      }
    };
    const onBannerNotFound = () => {
      stopAvailabilityPoll();
      if (active) {
        setTaskMessage('No Adsgram tasks are available right now. Refresh to check again later.');
        setState('empty');
      }
    };
    const onTooLongSession = () => {
      stopAvailabilityPoll();
      if (active) {
        setTaskMessage('Adsgram requires a restart before showing more tasks.');
        setState('error');
      }
    };
    const onAdsgramReward = () => {
      previousTaskData = getAdsgramTaskData(taskElement);
      waitingForFreshTask = previousTaskData !== undefined;
      if (active) watchForAvailableTask(false);
      pendingRewards++;
      void trackSuccessfulRewards();
    };
    const onAdsgramFastReturn = () => {
      previousTaskData = getAdsgramTaskData(taskElement);
      waitingForFreshTask = previousTaskData !== undefined;
      if (active) watchForAvailableTask(false);
    };

    taskElement.addEventListener('onError', onError);
    taskElement.addEventListener('onBannerNotFound', onBannerNotFound);
    taskElement.addEventListener('onTooLongSession', onTooLongSession);
    taskElement.addEventListener('reward', onAdsgramReward);
    taskElement.addEventListener('onFastReturn', onAdsgramFastReturn);

    const mountTask = () => {
      if (!active) return;
      if (!taskElement.isConnected) {
        const mount = mountRef.current;
        if (!mount) {
          setTaskMessage('Adsgram could not find its task display area. Refresh to try again.');
          setState('error');
          return;
        }
        mount.appendChild(taskElement);
      }
      mounted = true;
      detectAvailableTask();
    };
    const loadAndMountTask = () => {
      void loadAdsgramSdk().then(() => {
        if (!active) return;
        sdkReady = true;
        mountTask();
      }).catch((error: unknown) => {
        console.error('Unable to load Adsgram SDK:', error);
        if (active) {
          stopAvailabilityPoll();
          setTaskMessage('Adsgram could not load. Refresh to try again.');
          setState('error');
        }
      });
    };
    refreshTaskRef.current = () => {
      if (!active) return;
      watchForAvailableTask(sdkReady && mounted);
      if (!sdkReady || !mounted) {
        loadAndMountTask();
      }
    };
    watchForAvailableTask(false);
    loadAndMountTask();

    return () => {
      active = false;
      stopAvailabilityPoll();
      refreshTaskRef.current = () => {};
      taskElement.removeEventListener('onError', onError);
      taskElement.removeEventListener('onBannerNotFound', onBannerNotFound);
      taskElement.removeEventListener('onTooLongSession', onTooLongSession);
      taskElement.removeEventListener('reward', onAdsgramReward);
      taskElement.removeEventListener('onFastReturn', onAdsgramFastReturn);
      taskElement.remove();
    };
  }, [
    blockId,
    configured,
  ]);

  const taskContent = (
    <div className={compact ? "" : "space-y-3 p-3 sm:p-5"}>
        {!configured ? (
          <div role="status" className="rounded-[20px] border border-dashed border-cardLine bg-cardRaised p-4 text-sm text-white">
            <p className="font-semibold">Telegram Tasks are not configured</p>
            <p className="mt-1 leading-5 text-muted">Set a valid Adsgram Task Block ID in the format <code className="text-brand-cyan">task-123</code> before loading the widget.</p>
          </div>
        ) : (
          <>
            <div className="relative mt-3 h-[84px] overflow-hidden rounded-[18px] border border-cardLine bg-cardRaised">
              <div
                ref={mountRef}
                className="relative z-[1] h-full overflow-hidden"
                aria-label="Adsgram Telegram tasks"
              />
              <span
                aria-hidden="true"
                className="absolute left-[11px] top-1/2 z-0 flex size-12 -translate-y-1/2 items-center justify-center rounded-[15px] border border-cardLine bg-gradient-to-br from-cardLine to-card"
              >
                <Image className="size-5 text-muted" />
              </span>
              {configured && state === 'loading' && (
                <div
                  role="status"
                  aria-label="Adsgram task placeholder"
                  className="pointer-events-none absolute inset-0 flex items-center gap-2.5 overflow-hidden p-2.5"
                >
                  <span className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-cardLine bg-gradient-to-br from-cardLine to-card motion-safe:animate-pulse">
                    <Image
                      className="h-5 w-5 text-muted"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block h-4 w-full max-w-48 rounded bg-white/10 motion-safe:animate-pulse" />
                  </span>
                </div>
              )}
            </div>
            {(state === 'empty' || state === 'timeout' || state === 'error') && (
              <div
                role={state === 'error' ? 'alert' : 'status'}
                className="rounded-[16px] border border-violetLine bg-violetCard p-3 text-sm text-white"
              >
                <p className="font-semibold">
                  {state === 'empty'
                    ? 'No task available'
                    : state === 'timeout'
                      ? 'Task loading timed out'
                      : 'Adsgram task error'}
                </p>
                <p className="mt-1 leading-5 text-muted">{taskMessage}</p>
              </div>
            )}
            {completionStatus && !compact && (
              <div className="space-y-2 rounded-[16px] border border-cardLine bg-cardRaised p-3">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-white">Task sessions</span>
                  <span className="font-bold text-brand-cyan">
                    {completionStatus.completionCount}/{completionStatus.dailyLimit}
                  </span>
                </div>
                <div
                  className="h-2 overflow-hidden rounded-full bg-white/10"
                  role="progressbar"
                  aria-label="Adsgram task sessions completed"
                  aria-valuemin={0}
                  aria-valuemax={completionStatus.dailyLimit}
                  aria-valuenow={completionStatus.completionCount}
                >
                  <div
                    className="h-full rounded-full bg-brand-cyan transition-[width]"
                    style={{
                      width: `${Math.min(
                        completionStatus.completionCount /
                          completionStatus.dailyLimit *
                          100,
                        100,
                      )}%`,
                    }}
                  />
                </div>
                {completionStatus.rewardsClaimed ? (
                  <p className="text-center text-xs font-semibold text-brand-success">
                    Today&apos;s Adsgram session rewards are in your wallet.
                  </p>
                ) : completionStatus.completionCount >= completionStatus.dailyLimit &&
                  completionStatus.pendingReward > 0 ? (
                  <p className="text-center text-xs font-semibold text-brand-success">
                    All sessions are complete. Claim your rewards below.
                  </p>
                ) : (
                  <p className="text-center text-xs text-muted">
                  Each completed session reward is credited automatically to your wallet.
                  </p>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => refreshTaskRef.current()}
              className="mt-1.5 flex min-h-11 w-full items-center justify-center px-3 py-2 text-[13px] font-semibold text-muted underline underline-offset-4"
            >
              Refresh task availability
            </button>
          </>
        )}
    </div>
  );

  if (compact) return taskContent;

  return (
    <section className="relative overflow-hidden rounded-2xl border border-cardLine bg-card">
      <div className="border-b border-cardLine px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-violet/15 text-brand-violet">
            <ListChecks className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white">Adsgram Tasks</h2>
            <p className="mt-1 text-sm leading-5 text-muted">Native tasks available in Telegram</p>
          </div>
        </div>
      </div>
      {taskContent}
    </section>
  );
}