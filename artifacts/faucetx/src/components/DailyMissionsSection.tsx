import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Handshake,
  Link,
  ListChecks,
  Megaphone,
  RefreshCw,
  Target,
  ThumbsUp,
  Users,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { hapticNotify, openExternalLink } from "../lib/telegram";
import { showMonetagDailyTaskPopup } from "../lib/ads";
import {
  getActiveDailyMissions,
  getCompletedDailyMissions,
  getDailyProviderVisibility,
  hasAdsgramTaskCompleted,
  hasReachedDailyTaskLimit,
  markDailyMissionClaims,
} from "../lib/daily-missions-view";
import type { AppView } from "../lib/types";
import { AdsgramTelegramTasks } from "./tasks/AdsgramTelegramTasks";
import { showToast } from "./ui/Toast";
import { SegmentedProgress } from "./AppTheme";
import {
  DailyTaskCard,
  IconBubble,
  PrimaryButton,
  RewardText,
  SecondaryButton,
  StatusPill,
} from "./DailyTaskPrimitives";

type MissionId =
  | "channel_follow"
  | "channel_visit"
  | "channel_reaction"
  | "mining_boost"
  | "adsgram_task"
  | "monetag_task"
  | "referral_milestone";
type MissionStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "claimable"
  | "claimed"
  | "unavailable"
  | "verification_pending";

interface DailyMission {
  id: MissionId;
  title: string;
  reward: number;
  status: MissionStatus;
  reason?: string | null;
  progress?: number;
  target?: number;
  visitUrl?: string;
  durationSeconds?: number;
  remainingSeconds?: number | null;
  period?: string;
  completedAt?: string;
  completedReward?: number;
  completionCount?: number;
  dailyLimit?: number;
  remainingCompletions?: number;
  pendingReward?: number;
  rewardsClaimed?: boolean;
}

interface AdsgramCompletionStatus {
  completionCount: number;
  dailyLimit: number;
  reward: number;
  pendingReward: number;
  rewardsClaimed: boolean;
  completedReward?: number;
}

type MonetagTaskState =
  | "available"
  | "opening"
  | "verification_pending"
  | "reward_available"
  | "completed"
  | "cooldown"
  | "expired"
  | "unavailable";

interface MonetagTaskStatus {
  enabled?: boolean;
  success?: boolean;
  status?: MonetagTaskState | "READY" | "PENDING" | "VERIFIED" | "CLAIMED";
  reason?: string | null;
  reward?: number;
  completionCount?: number;
  dailyLimit?: number;
  remainingCompletions?: number;
  cooldownSeconds?: number;
  sessionId?: string | null;
  ymid?: string | null;
  expiresAt?: string | null;
  code?: string;
  error?: string;
  duplicate?: boolean;
}

interface DailyMissionResponse {
  success: boolean;
  code?: string;
  verified?: boolean;
  alreadyCompleted?: boolean;
  status?: DailyMissionResponse | string;
  missions?: DailyMission[];
  claims?: Array<{ id: MissionId; reward: number }>;
  unavailable?: Array<{ id: string; reason: string }>;
  verificationErrors?: Array<{ id: string; reason: string }>;
  totalReward?: number;
  error?: string;
  startedAt?: string;
  visitUrl?: string;
  durationSeconds?: number;
  monetagTask?: MonetagTaskStatus;
  sessionId?: string;
  ymid?: string;
  reward?: number;
  duplicate?: boolean;
  completionCount?: number;
  dailyLimit?: number;
  cooldownSeconds?: number;
}

const missionIcons: Partial<Record<MissionId, LucideIcon>> = {
  channel_follow: Megaphone,
  channel_visit: Link,
  channel_reaction: ThumbsUp,
  mining_boost: Zap,
  adsgram_task: Target,
  referral_milestone: Users,
} as const;

function isMission(value: unknown): value is DailyMission {
  if (!value || typeof value !== "object") return false;
  const mission = value as Record<string, unknown>;
  return (
    typeof mission.id === "string" &&
    [
      "channel_follow",
      "channel_visit",
      "channel_reaction",
      "mining_boost",
      "adsgram_task",
      "referral_milestone",
    ].includes(mission.id) &&
    typeof mission.title === "string" &&
    typeof mission.reward === "number" &&
    [
      "not_started",
      "in_progress",
      "completed",
      "claimable",
      "claimed",
      "unavailable",
      "verification_pending",
    ].includes(String(mission.status))
  );
}

function isResponse(value: unknown): value is DailyMissionResponse {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return (
    typeof result.success === "boolean" &&
    (!Array.isArray(result.missions) || result.missions.every(isMission))
  );
}

function normalizeMonetagTask(
  value: MonetagTaskStatus | undefined,
): MonetagTaskStatus | null {
  if (!value) return null;
  const status = value.status;
  if (status === "READY") return { ...value, status: "available" };
  if (status === "PENDING") {
    return { ...value, status: "verification_pending" };
  }
  if (status === "VERIFIED") {
    return { ...value, status: "verification_pending" };
  }
  if (status === "CLAIMED") return { ...value, status: "completed" };
  return value;
}

function formatMonetagCooldown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function getAdsgramCompletionStatus(
  mission: DailyMission | undefined,
): AdsgramCompletionStatus | null {
  if (
    !mission ||
    typeof mission.completionCount !== "number" ||
    typeof mission.dailyLimit !== "number" ||
    typeof mission.reward !== "number" ||
    typeof mission.pendingReward !== "number" ||
    typeof mission.rewardsClaimed !== "boolean"
  ) {
    return null;
  }
  return {
    completionCount: mission.completionCount,
    dailyLimit: mission.dailyLimit,
    reward: mission.reward,
    pendingReward: mission.pendingReward,
    rewardsClaimed: mission.rewardsClaimed,
    completedReward:
      typeof mission.completedReward === "number"
        ? mission.completedReward
        : undefined,
  };
}

function ProviderTaskProgress({
  count,
  limit,
  label,
}: {
  count: number;
  limit: number;
  label: string;
}) {
  const completed = Math.min(count, limit);
  return (
    <div className="mt-3">
      <div
        className="flex gap-1.5"
        role="progressbar"
        aria-label={`${label} task progress`}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={completed}
      >
        {Array.from({ length: limit }, (_, index) => (
          <span
            key={index}
            className={`h-[6px] min-w-0 flex-1 rounded-full ${
              index < completed
                ? "bg-brand-cyan shadow-[0_0_8px_rgb(34_199_240_/_35%)]"
                : "bg-white/10"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

function DailyTaskRow({
  mission,
  followFeedback,
  checking,
  disabled,
  onJoin,
  onCheck,
}: {
  mission: DailyMission;
  followFeedback: { kind: "success" | "info" | "error"; message: string } | null;
  checking: boolean;
  disabled: boolean;
  onJoin: () => void;
  onCheck: () => void;
}) {
  const MissionIcon =
    mission.id === "channel_follow"
      ? Megaphone
      : mission.id === "channel_visit"
        ? Link
        : mission.id === "mining_boost"
          ? Zap
          : ThumbsUp;
  const isFollow = mission.id === "channel_follow";
  const isVisit = mission.id === "channel_visit";
  const isMiningBoost = mission.id === "mining_boost";
  const actionLabel = mission.status === "claimable"
    ? "Ready"
    : mission.status === "in_progress"
      ? "Continue"
      : isVisit
        ? "Start"
        : isMiningBoost
          ? "Boost"
          : "Check";

  return (
    <DailyTaskCard className="flex items-center gap-2.5">
      <IconBubble className="h-10 w-10">
        <MissionIcon className="h-4 w-4" aria-hidden="true" />
      </IconBubble>
      <div className="min-w-0 flex-1">
        <h4 className="break-words text-xs font-bold leading-4 text-white">
          {mission.title}
        </h4>
        <div className="mt-1">
          <RewardText amount={mission.reward} />
        </div>
        {isFollow && followFeedback && (
          <p
            className={`mt-1 text-[11px] leading-4 ${
              followFeedback.kind === "success"
                ? "text-brand-success"
                : followFeedback.kind === "error"
                  ? "text-brand-violet"
                  : "text-muted"
            }`}
            role={followFeedback.kind === "error" ? "alert" : "status"}
          >
            {followFeedback.message}
          </p>
        )}
      </div>
      {isFollow ? (
        <div className="flex shrink-0 flex-col gap-1.5">
          <SecondaryButton
            type="button"
            onClick={onJoin}
            disabled={disabled}
            compact
          >
            Join
          </SecondaryButton>
          <PrimaryButton
            type="button"
            onClick={onCheck}
            disabled={disabled || checking}
            busy={checking}
            compact
          >
            Check
          </PrimaryButton>
        </div>
      ) : (
        <PrimaryButton
          type="button"
          onClick={onCheck}
          disabled={disabled || checking || mission.status === "claimable"}
          busy={checking}
          compact
          className="shrink-0"
        >
          {actionLabel}
        </PrimaryButton>
      )}
    </DailyTaskCard>
  );
}

export function DailyMissionsSection({
  onNavigate,
}: {
  onNavigate: (view: AppView) => void;
}) {
  const { profile, settings, refreshProfile } = useAuth();
  const [result, setResult] = useState<DailyMissionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTab, setSelectedTab] = useState<"tasks" | "completed">(
    "tasks",
  );
  const [verifying, setVerifying] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [visitRemainingSeconds, setVisitRemainingSeconds] = useState<
    number | null
  >(null);
  const [startingVisit, setStartingVisit] = useState(false);
  const [monetagTask, setMonetagTask] = useState<MonetagTaskStatus | null>(null);
  const [monetagOpening, setMonetagOpening] = useState(false);
  const [monetagPreparing, setMonetagPreparing] = useState(false);
  const [monetagCooldownUntil, setMonetagCooldownUntil] = useState<number | null>(null);
  const [monetagNow, setMonetagNow] = useState(Date.now());
  const monetagPreparingRef = useRef(false);
  const [adsgramCompletion, setAdsgramCompletion] =
    useState<AdsgramCompletionStatus | null>(null);
  const [followFeedback, setFollowFeedback] = useState<{
    kind: "success" | "info" | "error";
    message: string;
  } | null>(null);
  const statusPollErrorShown = useRef(false);
  const returnStatusRefreshInFlight = useRef(false);
  const visitSessionActive = useRef(false);
  const visitWasHidden = useRef(false);
  const visitReturnCheckInFlight = useRef(false);

  const monetagCooldownRemaining = monetagCooldownUntil === null
    ? 0
    : Math.max(0, Math.ceil((monetagCooldownUntil - monetagNow) / 1000));

  function syncAdsgramCompletion(completion: AdsgramCompletionStatus) {
    setAdsgramCompletion(completion);
    setResult((current) => {
      if (!current) return current;
      const currentMissions = current.missions ?? [];
      const hasAdsgramMission = currentMissions.some(
        (mission) => mission.id === "adsgram_task",
      );
      const nextMission: DailyMission = {
        id: "adsgram_task",
        title: "Visit Sponsored Task",
        reward: completion.reward,
        status: completion.rewardsClaimed
          ? "claimed"
          : "in_progress",
        completionCount: completion.completionCount,
        dailyLimit: completion.dailyLimit,
        pendingReward: completion.pendingReward,
        rewardsClaimed: completion.rewardsClaimed,
        completedReward: completion.completedReward,
      };
      return {
        ...current,
        missions: hasAdsgramMission
          ? currentMissions.map((mission) =>
              mission.id === "adsgram_task"
                ? { ...mission, ...nextMission }
                : mission,
            )
          : [...currentMissions, nextMission],
      };
    });
  }

  const request = useCallback(
    async (
      action:
        | "status"
        | "verify_channel"
        | "claim"
        | "start_visit"
          | "cancel_visit"
          | "prepare_monetag"
          | "open_monetag"
          | "claim_monetag",
      payload?: Record<string, unknown>,
    ) => {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();
      if (sessionError)
        throw new Error("Unable to read your authenticated Supabase session.");
      if (!session?.access_token)
        throw new Error(
          "Your session has expired. Reopen FaucetX and try again.",
        );
      let accessToken = session.access_token;
      if (
        session.expires_at &&
        session.expires_at * 1000 <= Date.now() + 30_000
      ) {
        const { data: refreshed, error: refreshError } =
          await supabase.auth.refreshSession();
        if (refreshError || !refreshed.session?.access_token) {
          throw new Error(
            "Your session expired. Reopen FaucetX and try again.",
          );
        }
        accessToken = refreshed.session.access_token;
      }

      const { data, error: invokeError } = await supabase.functions.invoke(
        "daily-missions",
        {
          body: { action, ...payload },
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      if (invokeError) {
        let responseMessage: string | undefined;
        if (
          "context" in invokeError &&
          invokeError.context instanceof Response
        ) {
          const responseBody = await invokeError.context
            .clone()
            .json()
            .catch(() => null);
          if (
            responseBody &&
            typeof responseBody === "object" &&
            "error" in responseBody
          ) {
            const message = responseBody.error;
            if (typeof message === "string") responseMessage = message;
          }
        }
        throw new Error(
          responseMessage ||
            invokeError.message ||
            "Daily missions request failed.",
        );
      }
      if (!isResponse(data))
        throw new Error("Daily missions returned an invalid response.");
      if (
        !data.success &&
        action !== "verify_channel" &&
        action !== "prepare_monetag" &&
        action !== "open_monetag" &&
        action !== "claim_monetag" &&
        data.error
      )
        throw new Error(data.error);
      return data;
    },
    [],
  );

  const syncVisitCountdown = useCallback(
    (status: DailyMissionResponse) => {
      const visit = status.missions?.find(
        (mission) => mission.id === "channel_visit",
      );
      if (visit?.status === "claimable") {
        setVisitRemainingSeconds(0);
      } else if (visit?.status === "in_progress") {
        setVisitRemainingSeconds(
          typeof visit.remainingSeconds === "number"
            ? visit.remainingSeconds
            : null,
        );
      } else {
        setVisitRemainingSeconds(null);
      }
    },
    [],
  );

  const refresh = useCallback(async (announceError = true) => {
    setLoading(true);
    try {
      const status = await request("status");
      statusPollErrorShown.current = false;
      setResult(status);
      setMonetagTask(normalizeMonetagTask(status.monetagTask));
      const currentAdsgramCompletion = getAdsgramCompletionStatus(
        status.missions?.find((mission) => mission.id === "adsgram_task"),
      );
      if (currentAdsgramCompletion) {
        setAdsgramCompletion(currentAdsgramCompletion);
      }
      syncVisitCountdown(status);
    } catch (cause) {
      if (announceError) {
        showToast(
          "error",
          "Unable to load daily tasks",
          cause instanceof Error ? cause.message : "Please try again.",
        );
      }
    } finally {
      setLoading(false);
    }
  }, [request, syncVisitCountdown]);

  useEffect(() => {
    if (!profile) return;
    void refresh();
    const refreshOnReturn = () => {
      if (
        document.visibilityState === "hidden" ||
        returnStatusRefreshInFlight.current
      ) {
        return;
      }
      returnStatusRefreshInFlight.current = true;
      void refresh(false).finally(() => {
        returnStatusRefreshInFlight.current = false;
      });
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    const interval = window.setInterval(() => {
      void request("status")
        .then((status) => {
          setResult(status);
          setMonetagTask(normalizeMonetagTask(status.monetagTask));
          const currentAdsgramCompletion = getAdsgramCompletionStatus(
            status.missions?.find((mission) => mission.id === "adsgram_task"),
          );
          if (currentAdsgramCompletion) {
            setAdsgramCompletion(currentAdsgramCompletion);
          }
          syncVisitCountdown(status);
          statusPollErrorShown.current = false;
        })
        .catch((cause: unknown) => {
          if (statusPollErrorShown.current) return;
          statusPollErrorShown.current = true;
          showToast(
            "error",
            "Unable to refresh daily tasks",
            cause instanceof Error ? cause.message : "Please try again.",
          );
        });
    }, 60_000);
    return () => {
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
      window.clearInterval(interval);
    };
  }, [
    profile,
    refresh,
    request,
    syncVisitCountdown,
  ]);

  const prepareMonetagSession = useCallback(async () => {
    if (monetagPreparingRef.current) return;
    monetagPreparingRef.current = true;
    setMonetagPreparing(true);
    try {
      const outcome = await request("prepare_monetag");
      if (!outcome.success) {
        setMonetagTask((current) => ({
          ...current,
          success: false,
          status: outcome.code === "cooldown"
            ? "cooldown"
            : outcome.code === "daily_limit"
              ? "completed"
              : "unavailable",
          reason: outcome.error ?? "Unable to prepare a Monetag session.",
          completionCount: outcome.completionCount ?? current?.completionCount,
          dailyLimit: outcome.dailyLimit ?? current?.dailyLimit,
          cooldownSeconds: outcome.cooldownSeconds ?? current?.cooldownSeconds,
        }));
        return;
      }
      setMonetagTask((current) => ({
        ...current,
        ...normalizeMonetagTask({
          ...outcome,
          status: outcome.status === "PENDING" || outcome.status === "VERIFIED"
            ? outcome.status
            : "READY",
          enabled: true,
          reward: outcome.reward ?? current?.reward,
        } as MonetagTaskStatus),
      }));
    } finally {
      monetagPreparingRef.current = false;
      setMonetagPreparing(false);
    }
  }, [request]);

  useEffect(() => {
    if (monetagTask?.status !== "cooldown") {
      setMonetagCooldownUntil(null);
      return;
    }
    if (
      typeof monetagTask.cooldownSeconds === "number" &&
      monetagTask.cooldownSeconds > 0
    ) {
      setMonetagCooldownUntil(
        Date.now() + monetagTask.cooldownSeconds * 1000,
      );
    }
  }, [monetagTask?.cooldownSeconds, monetagTask?.status]);

  useEffect(() => {
    if (monetagTask?.status !== "cooldown" || monetagCooldownUntil === null) {
      return;
    }
    const timer = window.setInterval(() => setMonetagNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [monetagCooldownUntil, monetagTask?.status]);

  useEffect(() => {
    if (
      monetagTask?.status !== "cooldown" ||
      monetagCooldownUntil === null ||
      monetagCooldownRemaining > 0
    ) {
      return;
    }
    setMonetagCooldownUntil(null);
    void refresh(false);
  }, [
    monetagCooldownRemaining,
    monetagCooldownUntil,
    monetagTask?.status,
    refresh,
  ]);

  useEffect(() => {
    if (
      !profile ||
      (monetagTask?.status !== "available" &&
        monetagTask?.status !== "expired") ||
      monetagTask.sessionId
    ) {
      return;
    }
    void prepareMonetagSession().catch((cause: unknown) => {
      setMonetagTask((current) => ({
        ...current,
        status: "unavailable",
        reason: cause instanceof Error
          ? cause.message
          : "Unable to prepare a Monetag session.",
      }));
      showToast(
        "error",
        "Unable to prepare Monetag task",
        cause instanceof Error ? cause.message : "Please try again.",
      );
    });
  }, [monetagTask?.sessionId, monetagTask?.status, prepareMonetagSession, profile]);

  useEffect(() => {
    if (
      !profile ||
      (!monetagOpening &&
        monetagTask?.status !== "verification_pending")
    ) {
      return;
    }

    let active = true;
    let attempts = 0;
    let pollTimeout: number | null = null;
    const poll = () => {
      if (!active || attempts >= 75) return;
      attempts += 1;
      void request("status")
        .then((status) => {
          if (!active) return;
          setResult(status);
          setMonetagTask(normalizeMonetagTask(status.monetagTask));
        })
        .catch((cause: unknown) => {
          if (active && attempts === 1) {
            showToast(
              "error",
              "Unable to refresh Monetag verification",
              cause instanceof Error ? cause.message : "Try refreshing status.",
            );
          }
        })
        .finally(() => {
          if (active && attempts < 75) {
            pollTimeout = window.setTimeout(poll, 1000);
          }
        });
    };
    pollTimeout = window.setTimeout(poll, 1000);
    return () => {
      active = false;
      if (pollTimeout !== null) window.clearTimeout(pollTimeout);
    };
  }, [monetagOpening, monetagTask?.status, profile, request]);

  useEffect(() => {
    if (visitRemainingSeconds === null || visitRemainingSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setVisitRemainingSeconds((remaining) =>
        remaining === null ? null : Math.max(0, remaining - 1),
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [visitRemainingSeconds]);

  useEffect(() => {
    if (visitRemainingSeconds !== 0) return;
    setResult((current) =>
      current
        ? {
            ...current,
            missions: current.missions?.map((mission) =>
              mission.id === "channel_visit" &&
              mission.status === "in_progress"
                ? {
                    ...mission,
                    status: "claimable",
                    remainingSeconds: 0,
                    reason: null,
                  }
                : mission,
            ),
          }
        : current,
    );
  }, [visitRemainingSeconds]);

  useEffect(() => {
    if (!profile) return;
    const markVisitAsAway = () => {
      if (visitSessionActive.current) visitWasHidden.current = true;
    };
    const handleReturn = () => {
      if (document.visibilityState === "hidden") {
        markVisitAsAway();
        return;
      }
      if (
        !visitSessionActive.current ||
        !visitWasHidden.current ||
        visitReturnCheckInFlight.current
      ) {
        return;
      }
      visitWasHidden.current = false;
      visitReturnCheckInFlight.current = true;
      void (async () => {
        try {
          const status = await request("status");
          setResult(status);
          syncVisitCountdown(status);
          const visit = status.missions?.find(
            (mission) => mission.id === "channel_visit",
          );
          if (visit?.status === "in_progress") {
            await request("cancel_visit");
            const restarted = await request("status");
            setResult(restarted);
            syncVisitCountdown(restarted);
            visitSessionActive.current = false;
            showToast(
              "warning",
              "Visit canceled early",
              `Start the task again and remain in the channel for the full ${visit.durationSeconds ?? 15} seconds.`,
            );
          } else {
            visitSessionActive.current = false;
            if (visit?.status === "claimable") {
              showToast(
                "success",
                "Visit task complete",
                "Your reward is ready to claim.",
              );
            }
          }
        } catch (cause) {
          showToast(
            "error",
            "Unable to check visit task",
            cause instanceof Error ? cause.message : "Please try again.",
          );
        } finally {
          visitReturnCheckInFlight.current = false;
        }
      })();
    };
    document.addEventListener("visibilitychange", handleReturn);
    window.addEventListener("blur", markVisitAsAway);
    window.addEventListener("focus", handleReturn);
    return () => {
      document.removeEventListener("visibilitychange", handleReturn);
      window.removeEventListener("blur", markVisitAsAway);
      window.removeEventListener("focus", handleReturn);
    };
  }, [
    profile,
    request,
    syncVisitCountdown,
  ]);

  const missions = result?.missions ?? [];
  const findMission = (id: MissionId) =>
    missions.find((mission) => mission.id === id);
  async function verifyChannel() {
    setVerifying(true);
    setFollowFeedback(null);
    try {
      const verified = await request("verify_channel");
      if (!verified.success) {
        await refresh();
        const failures: Record<string, string> = {
          not_member:
            "Membership not found. Join the official channel, then verify again.",
          expired_eligibility:
            "Eligibility expired. This mission is only available during the configured signup window.",
          configuration_error:
            verified.error ||
            "Telegram verification is not configured correctly. Please try again later.",
          verification_error:
            verified.error ||
            "Telegram membership could not be checked. Please try again.",
        };
        const code = verified.code ?? "verification_error";
        setFollowFeedback({
          kind:
            code === "not_member" || code === "expired_eligibility"
              ? "info"
              : "error",
          message:
            failures[code] ??
            verified.error ??
            "Telegram membership could not be checked. Please try again.",
        });
        return;
      }

      const status = await request("status");
      setResult(status);
      syncVisitCountdown(status);
      const updatedFollow = status.missions?.find(
        (mission) => mission.id === "channel_follow",
      );
      if (updatedFollow?.status === "claimable") {
        setFollowFeedback({
          kind: "success",
          message: `Membership verified. +${updatedFollow.reward} FCX is ready to claim.`,
        });
      } else if (updatedFollow?.status === "claimed") {
        setFollowFeedback({
          kind: "info",
          message: "This one-time channel mission has already been claimed.",
        });
      } else {
        setFollowFeedback({
          kind: "info",
          message:
            "Membership verified. Refresh the mission status before claiming.",
        });
      }
      hapticNotify("success");
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Unable to verify channel membership.";
      setFollowFeedback({ kind: "error", message });
      showToast("error", "Channel verification failed", message);
      void refresh();
    } finally {
      setVerifying(false);
    }
  }

  async function claimRewards() {
    setClaiming(true);
    setFollowFeedback(null);
    try {
      const monetagClaimRequested =
        monetagTask?.status === "reward_available";
      const outcome = await request("claim", { monetagClaimRequested });
      const claims = outcome.claims ?? [];
      const isExpiredFollowEligibility = (item: { id: string; reason?: string }) =>
        item.id === "channel_follow" &&
        item.reason?.toLowerCase().includes("new-user eligibility window") === true;
      const unavailable = (outcome.unavailable ?? []).filter(
        (item) => !isExpiredFollowEligibility(item),
      );
      const verificationErrors = (outcome.verificationErrors ?? []).filter(
        (item) => !isExpiredFollowEligibility(item),
      );
      const reward = claims.reduce((sum, item) => sum + item.reward, 0);
      const skipped = unavailable.length + verificationErrors.length;
      const skippedReason = [...unavailable, ...verificationErrors].find(
        (item) => typeof item.reason === "string" && item.reason.length > 0,
      )?.reason;
      if (claims.length > 0) {
        setResult((current) =>
          current
            ? {
                ...current,
                missions: current.missions
                  ? markDailyMissionClaims(current.missions, claims)
                  : undefined,
              }
            : current,
        );
        hapticNotify("success");
        showToast(
          "success",
          "Daily rewards claimed",
          `+${reward.toLocaleString()} FCX from ${claims.length} ${claims.length === 1 ? "task" : "tasks"}${skipped ? ` · ${skipped} not claimed${skippedReason ? `: ${skippedReason}` : ""}` : ""}.`,
        );
        await refreshProfile().catch(() => {
          showToast(
            "warning",
            "Rewards claimed",
            "Your balance could not refresh. Reopen FaucetX to sync it.",
          );
        });
      } else {
        const issues = [...unavailable, ...verificationErrors];
        const firstIssue = (monetagClaimRequested
          ? issues.find((item) => item.id === "monetag_task")
          : undefined) ?? issues.find(
          (item) => typeof item.reason === "string" && item.reason.length > 0,
        );
        showToast(
          "warning",
          "No rewards ready to claim",
          firstIssue?.reason ?? "Complete an eligible task, then try claiming again.",
        );
      }
      await refresh();
    } catch (cause) {
      await refresh(false);
      showToast(
        "error",
        "Daily reward claim failed",
        cause instanceof Error
          ? cause.message
          : "Daily mission settlement failed. Please try again.",
      );
    } finally {
      setClaiming(false);
    }
  }

  function startMonetagPopup() {
    const sessionId = monetagTask?.sessionId;
    const ymid = monetagTask?.ymid;
    if (!sessionId || !ymid || monetagOpening) return;

    let popup: Promise<unknown>;
    try {
      popup = showMonetagDailyTaskPopup(ymid);
    } catch (cause) {
      showToast(
        "error",
        "Unable to open Monetag popup",
        cause instanceof Error ? cause.message : "Please try again.",
      );
      return;
    }

    setMonetagOpening(true);
    setMonetagTask((current) =>
      current ? { ...current, status: "opening" } : current,
    );
    const openingTimeout = window.setTimeout(
      () => setMonetagOpening(false),
      45_000,
    );

    void request("open_monetag", { sessionId })
      .then((outcome) => {
        if (!outcome.success) throw new Error(outcome.error ?? "Session expired.");
        const sessionStatus = outcome.status === "VERIFIED"
          ? "VERIFIED"
          : "PENDING";
        setMonetagTask((current) =>
          normalizeMonetagTask({
            ...current,
            status: sessionStatus,
          }),
        );
      })
      .catch((cause: unknown) => {
        showToast(
          "error",
          "Unable to update Monetag session",
          cause instanceof Error ? cause.message : "Refresh the task status.",
        );
        void refresh();
      });

    void popup
      .then(() => refresh())
      .catch((cause: unknown) => {
        showToast(
          "info",
          "Popup ended",
          "FaucetX is still waiting for Monetag's server verification.",
        );
        void refresh();
        if (cause instanceof Error) {
          console.info("Monetag popup callback completed without verification:", cause.message);
        }
      })
      .finally(() => {
        window.clearTimeout(openingTimeout);
        setMonetagOpening(false);
      });
  }

  async function retryMonetagSession() {
    try {
      await prepareMonetagSession();
    } catch (cause) {
      showToast(
        "error",
        "Unable to prepare retry",
        cause instanceof Error ? cause.message : "Please try again.",
      );
    }
  }

  async function startChannelVisit() {
    setStartingVisit(true);
    try {
      const started = await request("start_visit");
      if (
        typeof started.visitUrl !== "string" ||
        typeof started.startedAt !== "string" ||
        typeof started.durationSeconds !== "number"
      ) {
        throw new Error("Channel visit start response was incomplete.");
      }
      visitSessionActive.current = true;
      visitWasHidden.current = false;
      openExternalLink(started.visitUrl);
      const remaining = Math.max(
        0,
        Math.ceil(
          (new Date(started.startedAt).getTime() +
            started.durationSeconds * 1000 -
            Date.now()) /
            1000,
        ),
      );
      setVisitRemainingSeconds(remaining);
      setResult((current) =>
        current
          ? {
              ...current,
              missions: current.missions?.map((mission) =>
                mission.id === "channel_visit"
                  ? {
                      ...mission,
                      status: remaining === 0 ? "claimable" : "in_progress",
                      remainingSeconds: remaining,
                      reason:
                        remaining > 0
                          ? "Remain on the channel until the timer finishes."
                          : null,
                    }
                  : mission,
              ),
            }
          : current,
      );
    } catch (cause) {
      visitSessionActive.current = false;
      showToast(
        "error",
        "Unable to start visit task",
        cause instanceof Error ? cause.message : "Please try again.",
      );
    } finally {
      setStartingVisit(false);
    }
  }

  const officialChannelUrl =
    settings?.telegram_official_channel_url?.trim() ||
    "https://t.me/FaucetX_officials";
  const taskMissions = missions;
  const activeMissions = getActiveDailyMissions(taskMissions);
  const completedMissions = getCompletedDailyMissions(taskMissions);
  const adsgramMission = missions.find(
    (mission) => mission.id === "adsgram_task",
  );
  const adsgramProgress =
    adsgramCompletion ?? getAdsgramCompletionStatus(adsgramMission);
  const adsgramDailyLimit =
    adsgramProgress?.dailyLimit ??
    settings?.daily_adsgram_task_daily_limit ??
    5;
  const adsgramCompletionCount = adsgramProgress?.completionCount ?? 0;
  const providerVisibility = getDailyProviderVisibility(
    settings?.daily_adsgram_task_enabled === true,
    settings?.daily_monetag_task_enabled === true &&
      monetagTask?.enabled === true,
  );
  const showAdsgramCard = providerVisibility.adsgram;
  const adsgramTaskCompleted = hasAdsgramTaskCompleted(
    adsgramProgress?.completionCount,
    adsgramProgress?.dailyLimit,
    adsgramProgress?.rewardsClaimed,
  );
  const showAdsgramTask = showAdsgramCard && !adsgramTaskCompleted;
  const showMonetagTask = providerVisibility.monetag;
  const monetagCompletionCount = monetagTask?.completionCount ?? 0;
  const monetagDailyLimit = monetagTask?.dailyLimit ?? 0;
  const monetagTaskComplete =
    monetagTask?.status === "reward_available" ||
    monetagTask?.status === "completed" ||
    hasReachedDailyTaskLimit(
      monetagTask?.completionCount,
      monetagTask?.dailyLimit,
    );
  const showMonetagCompleted = showMonetagTask && monetagTaskComplete;
  const showMonetagActive = showMonetagTask && !monetagTaskComplete;
  const activeTaskCount = activeMissions.length + Number(showMonetagActive);
  const completedTaskCount =
    completedMissions.length + Number(showMonetagCompleted);
  const totalTaskCount =
    taskMissions.length + Number(showMonetagActive || showMonetagCompleted);
  const taskListMissions = activeMissions.filter(
    (mission) =>
      mission.id === "channel_follow" ||
      mission.id === "channel_visit" ||
      mission.id === "mining_boost" ||
      mission.id === "channel_reaction",
  ).sort((left, right) => {
    const order: MissionId[] = [
      "channel_follow",
      "channel_visit",
      "mining_boost",
      "channel_reaction",
    ];
    return order.indexOf(left.id) - order.indexOf(right.id);
  });
  const featureMissions = activeMissions.filter(
    (mission) => mission.id === "referral_milestone",
  );
  const totalAvailable = taskListMissions.reduce(
    (total, mission) => total + mission.reward,
    0,
  );
  const canClaim =
    monetagTask?.status === "reward_available" ||
    activeMissions.some((mission) => mission.status === "claimable");

  return (
    <section className="rounded-3xl border border-cardLine bg-card p-4">
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-2xl bg-brand-violet/15 text-brand-violet">
            <ListChecks className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[22px] font-bold tracking-tight text-white">
              Daily Tasks
            </h2>
            <p className="text-sm font-extrabold text-brand-violet">FCX</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-full border border-cardLine bg-cardRaised px-3 py-1 text-sm font-bold text-muted">
            <strong className="text-lg text-white">{completedTaskCount}</strong>/{totalTaskCount}
          </span>
          <p className="hidden max-w-md text-xs leading-5 text-muted sm:block">
            Complete daily and one-time tasks to earn FCX.
          </p>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading || claiming}
            aria-label="Refresh daily missions"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-cardLine bg-card text-muted transition hover:bg-cardRaised hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "motion-safe:animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      <SegmentedProgress total={totalTaskCount} filled={completedTaskCount} color="violet" />
      <p className="mt-3 text-xs leading-5 text-muted sm:hidden">
        Complete daily and one-time tasks to earn FCX.
      </p>

      <div
        role="tablist"
        aria-label="Daily task lists"
        className="mb-4 mt-4 grid grid-cols-2 rounded-xl border border-cardLine bg-card p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedTab === "tasks"}
          onClick={() => setSelectedTab("tasks")}
          className={`min-h-10 rounded-lg px-3 text-sm font-bold transition ${
            selectedTab === "tasks"
              ? "bg-cardRaised text-white"
              : "text-muted hover:text-white"
          }`}
        >
          Tasks
          <span className="ml-2 text-xs text-muted">
            {activeTaskCount}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={selectedTab === "completed"}
          onClick={() => setSelectedTab("completed")}
          className={`min-h-10 rounded-lg px-3 text-sm font-bold transition ${
            selectedTab === "completed"
              ? "bg-cardRaised text-white"
              : "text-muted hover:text-white"
          }`}
        >
          Completed
          <span className="ml-2 text-xs text-muted">
            {completedTaskCount}
          </span>
        </button>
      </div>

      {selectedTab === "tasks" ? (
        <div role="tabpanel" aria-label="Tasks" className="space-y-3 pb-28">
          {loading && missions.length === 0 ? (
            <div role="status" aria-label="Loading daily tasks" className="min-h-24 motion-safe:animate-pulse rounded-[22px] border border-cardLine bg-card p-4">
              <div className="h-5 w-1/2 rounded bg-white/10" />
              <div className="mt-4 h-12 rounded-[20px] bg-white/5" />
            </div>
          ) : activeMissions.length === 0 &&
            !showAdsgramTask &&
            !showMonetagActive ? (
            <div className="rounded-[20px] border border-cardLine bg-card px-4 py-10 text-center">
              <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-brand-violet/15 text-brand-violet">
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </span>
              <h3 className="mt-3 text-sm font-bold text-white">
                All caught up!
              </h3>
              <p className="mt-1 text-xs text-muted">
                There are no eligible tasks left right now.
              </p>
            </div>
          ) : null}

          {showAdsgramTask ? (
            <DailyTaskCard variant="partner">
              <header className="flex min-w-0 items-center gap-3">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-[15px] border border-tealLine bg-brand-cyan/15 text-brand-cyan">
                  <Handshake className="size-6" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="line-clamp-2 text-xl font-extrabold leading-tight text-white">
                    Partner Task
                  </h3>
                  <RewardText
                    amount={
                      adsgramMission?.reward ??
                      settings?.daily_adsgram_task_reward ??
                      0
                    }
                    size={18}
                    valueClassName="text-[13px] font-bold text-brand-cyan"
                  />
                </div>
                <span className="inline-flex shrink-0 items-baseline gap-0.5 rounded-2xl border border-cardLine bg-card/80 px-3 py-1.5">
                  <span className="text-xl font-extrabold leading-tight text-brand-cyan">
                    {adsgramCompletionCount}
                  </span>
                  <span className="text-sm font-bold text-muted">
                    /{adsgramDailyLimit}
                  </span>
                </span>
              </header>
              <ProviderTaskProgress
                count={adsgramCompletionCount}
                limit={adsgramDailyLimit}
                label="Adsgram"
              />
              <div className="mt-3">
                <AdsgramTelegramTasks
                  compact
                  onCompletionStatusChange={syncAdsgramCompletion}
                />
              </div>
            </DailyTaskCard>
          ) : null}

          {monetagTask && showMonetagActive ? (
            <div className="rounded-[25px] bg-gradient-to-br from-brand-cyan via-brand-blue to-brand-violet p-px">
              <section className="rounded-[24px] bg-gradient-to-br from-[#10224A] to-[#0C1030] p-3.5">
                <header className="flex min-w-0 items-center gap-3">
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-[15px] border border-tealLine bg-brand-cyan/15 text-brand-cyan">
                    <Link className="size-6" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 text-xl font-extrabold leading-tight text-white">
                      Visit Sponsored Task
                    </h3>
                    <RewardText
                      amount={
                        (monetagTask.reward ?? 0) *
                        (monetagTask.dailyLimit ?? 0)
                      }
                      label="at target"
                      size={18}
                      valueClassName="text-[13px] font-bold text-brand-cyan"
                    />
                  </div>
                  {monetagDailyLimit > 0 ? (
                    <span className="inline-flex shrink-0 items-baseline gap-0.5 rounded-2xl border border-cardLine bg-card/80 px-3 py-1.5">
                      <span className="text-xl font-extrabold leading-tight text-brand-cyan">
                        {Math.min(monetagCompletionCount, monetagDailyLimit)}
                      </span>
                      <span className="text-sm font-bold text-muted">
                        /{monetagDailyLimit}
                      </span>
                    </span>
                  ) : null}
                </header>
                {monetagDailyLimit > 0 ? (
                  <ProviderTaskProgress
                    count={monetagCompletionCount}
                    limit={monetagDailyLimit}
                    label="Monetag"
                  />
                ) : null}
                {monetagTask.status === "cooldown" &&
                monetagCooldownRemaining > 0 ? (
                  <p
                    role="status"
                    className="mt-3 text-center text-sm font-semibold text-brand-cyan"
                  >
                    Next task available in{" "}
                    {formatMonetagCooldown(monetagCooldownRemaining)}
                  </p>
                ) : null}
                <PrimaryButton
                  type="button"
                  onClick={startMonetagPopup}
                  busy={monetagOpening || monetagPreparing || loading}
                  disabled={
                    loading ||
                    monetagPreparing ||
                    monetagOpening ||
                    monetagTask.status !== "available" ||
                    !monetagTask.sessionId ||
                    !monetagTask.ymid
                  }
                  className="mt-3 !h-12 w-full !rounded-2xl px-4 text-base font-bold"
                >
                  <Link className="size-4" aria-hidden="true" />
                  {monetagTask.status === "cooldown" &&
                  monetagCooldownRemaining > 0
                    ? `Available in ${formatMonetagCooldown(monetagCooldownRemaining)}`
                    : "Start"}
                </PrimaryButton>
              </section>
            </div>
          ) : null}

          {taskListMissions.length > 0 && (
            <section>
              <header className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-violet/15 text-brand-violet">
                    <ListChecks className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="text-[26px] font-extrabold text-white">Tasks</h3>
                </div>
                <p className="shrink-0 text-sm font-bold text-muted">
                  <span className="text-brand-cyan">+{totalAvailable} FCX</span> available
                </p>
              </header>
              <div className="mt-2.5 space-y-2.5">
                {taskListMissions.map((mission) => (
                  <DailyTaskRow
                    key={mission.id}
                    mission={mission}
                    followFeedback={mission.id === "channel_follow" ? followFeedback : null}
                    checking={verifying || (mission.id === "channel_visit" && startingVisit)}
                    disabled={loading}
                    onJoin={() => openExternalLink(mission.visitUrl || officialChannelUrl)}
                    onCheck={() => {
                      if (mission.id === "channel_follow") {
                        void verifyChannel();
                      } else if (mission.id === "channel_visit") {
                        void startChannelVisit();
                      } else if (mission.id === "mining_boost") {
                        onNavigate("mining");
                      } else {
                        void refresh();
                      }
                    }}
                  />
                ))}
              </div>
            </section>
          )}

          {featureMissions.map((mission) => (
            <DailyTaskCard key={mission.id} variant="feature">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-violetLine bg-brand-violet/20 text-brand-violet">
                  <Users className="h-6 w-6" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-[23px] font-extrabold leading-tight text-white">
                    {mission.title}
                  </h3>
                  <RewardText amount={mission.reward} label="reward" />
                </div>
              </div>
              <p className="mt-3 text-[15px] leading-snug text-muted">
                {mission.progress ?? 0}/{mission.target ?? 2} eligible users
              </p>
              <SegmentedProgress
                total={mission.target ?? 2}
                filled={mission.progress ?? 0}
                color="violet"
              />
              <PrimaryButton
                type="button"
                onClick={() => onNavigate("referrals")}
                className="mt-4 w-full"
              >
                Invite
              </PrimaryButton>
            </DailyTaskCard>
          ))}

          {selectedTab === "tasks" && (
            <div className="border-t border-cardLine pt-3">
              <PrimaryButton
                type="button"
                onClick={() => void claimRewards()}
                disabled={claiming || loading || !canClaim}
                busy={claiming}
                className="w-full"
              >
                {!claiming && (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {claiming ? "Claiming verified rewards…" : "🎁 Claim Rewards"}
              </PrimaryButton>
              <p className="mt-2 text-center text-[10px] leading-4 text-muted">
                {canClaim
                  ? "Claim all verified daily task rewards."
                  : "Complete an eligible task to unlock your rewards."}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div role="tabpanel" aria-label="Completed tasks" className="space-y-2.5 pb-28">
          {loading && missions.length === 0 ? (
            <div role="status" aria-label="Loading completed tasks" className="space-y-2.5">
              {[0, 1].map((item) => (
                <div
                  key={item}
                  className="h-[76px] motion-safe:animate-pulse rounded-[20px] border border-cardLine bg-card"
                />
              ))}
            </div>
          ) : completedMissions.length === 0 && !showMonetagCompleted ? (
            <div className="rounded-[20px] border border-cardLine bg-card px-4 py-10 text-center">
              <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-muted">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              </span>
              <h3 className="mt-3 text-sm font-bold text-white">
                No completed tasks yet
              </h3>
              <p className="mt-1 text-xs text-muted">
                Completed tasks will appear here after rewards are confirmed.
              </p>
            </div>
          ) : (
            <>
              {showMonetagCompleted && monetagTask ? (
                <div className="flex items-center gap-3 rounded-[22px] border border-cardLine bg-card p-3.5">
                  <IconBubble variant="claimed">
                    <Link className="h-5 w-5" aria-hidden="true" />
                  </IconBubble>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-base font-bold leading-5 text-muted">
                      Visit Sponsored Task
                    </h3>
                    <p className="mt-1 text-[11px] text-muted">
                      {monetagTask.status === "reward_available"
                        ? "Daily target reached · reward available"
                        : "Daily target completed"}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <RewardText
                      amount={
                        (monetagTask.reward ?? 0) *
                        (monetagTask.dailyLimit ?? 0)
                      }
                    />
                    {monetagTask.status === "reward_available" ? (
                      <PrimaryButton
                        type="button"
                        onClick={() => void claimRewards()}
                        disabled={claiming || loading}
                        busy={claiming}
                        compact
                      >
                        Claim Rewards
                      </PrimaryButton>
                    ) : (
                      <StatusPill claimed>Completed</StatusPill>
                    )}
                  </div>
                </div>
              ) : null}
              {completedMissions.map((mission) => {
                const MissionIcon = missionIcons[mission.id] ?? CheckCircle2;
                const completedTime = mission.completedAt
                  ? new Date(mission.completedAt).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })
                  : null;
                return (
                  <div
                    key={`${mission.id}-${mission.period ?? "completed"}`}
                    className="flex items-center gap-3 rounded-[22px] border border-cardLine bg-card p-3.5"
                  >
                    <IconBubble variant="claimed">
                      <MissionIcon className="h-5 w-5" aria-hidden="true" />
                    </IconBubble>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-base font-bold leading-5 text-muted">
                        {mission.title}
                      </h3>
                      <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted">
                        {completedTime ?? "Reward confirmed"}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <RewardText amount={mission.completedReward ?? mission.reward} />
                      <StatusPill claimed>
                        {mission.id === "adsgram_task" ? "Credited" : "Claimed"}
                      </StatusPill>
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}
    </section>
  );
}
