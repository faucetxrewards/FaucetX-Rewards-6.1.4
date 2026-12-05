export type DailyMissionViewStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "claimable"
  | "claimed"
  | "unavailable"
  | "verification_pending";

export interface DailyMissionViewItem {
  id: string;
  status: DailyMissionViewStatus;
  reward?: number;
  completedAt?: string;
  completedReward?: number;
}

export function getDailyProviderVisibility(
  adsgramEnabled: boolean,
  monetagEnabled: boolean,
): { adsgram: boolean; monetag: boolean } {
  return { adsgram: adsgramEnabled, monetag: monetagEnabled };
}

export function hasReachedDailyTaskLimit(
  completionCount: number | undefined,
  dailyLimit: number | undefined,
): boolean {
  if (
    typeof completionCount !== "number" ||
    typeof dailyLimit !== "number" ||
    !Number.isInteger(completionCount) ||
    !Number.isInteger(dailyLimit) ||
    dailyLimit < 1
  ) {
    return false;
  }
  return completionCount >= dailyLimit;
}

export function hasAdsgramTaskCompleted(
  completionCount: number | undefined,
  dailyLimit: number | undefined,
  rewardsClaimed: boolean | undefined,
): boolean {
  return rewardsClaimed === true &&
    hasReachedDailyTaskLimit(completionCount, dailyLimit);
}

export function markDailyMissionClaims<T extends DailyMissionViewItem>(
  missions: T[],
  claims: Array<{ id: string; reward: number }>,
): T[] {
  return missions.map((mission) => {
    const claim = claims.find((item) => item.id === mission.id);
    if (!claim || !Number.isFinite(claim.reward) || claim.reward <= 0) {
      return mission;
    }
    return {
      ...mission,
      status: "claimed",
      completedReward: claim.reward,
    };
  });
}

export function getActiveDailyMissions<T extends DailyMissionViewItem>(
  missions: T[],
): T[] {
  return missions.filter(
    (mission) =>
      mission.status !== "claimed" &&
      mission.status !== "completed" &&
      mission.status !== "unavailable",
  );
}

export function getCompletedDailyMissions<T extends DailyMissionViewItem>(
  missions: T[],
): T[] {
  return missions.filter(
    (mission) =>
      (mission.status === "claimed" || mission.status === "completed") &&
      typeof mission.completedReward === "number" &&
      Number.isFinite(mission.completedReward) &&
      mission.completedReward > 0 &&
      (mission.completedAt === undefined ||
        (typeof mission.completedAt === "string" &&
          Number.isFinite(Date.parse(mission.completedAt)))),
  );
}
