export interface MissionClaimRecord {
  id: string;
  task_key: string;
  period_key: string;
  reward_amount: number | string;
  created_at: string;
}

export interface MissionLedgerRecord {
  reference_id: string;
  amount: number | string;
  created_at: string;
  ledger_status: string;
}

export function attachSettledMissionHistory(
  missions: Array<Record<string, unknown>>,
  claims: MissionClaimRecord[],
  transactions: MissionLedgerRecord[],
): Array<Record<string, unknown>> {
  const transactionByClaimId = new Map(
    transactions
      .filter((transaction) => transaction.ledger_status === "confirmed")
      .map((transaction) => [transaction.reference_id, transaction]),
  );

  return missions.map((mission) => {
    if (typeof mission.id !== "string") return mission;
    if (
      mission.id === "adsgram_task" &&
      typeof mission.period === "string"
    ) {
      const adsgramClaims = claims.filter(
        (claim) =>
          claim.task_key === "adsgram_task" &&
          claim.period_key.startsWith(`${mission.period}:adsgram:`),
      );
      const settled = adsgramClaims.flatMap((claim) => {
        const transaction = transactionByClaimId.get(claim.id);
        if (
          !transaction ||
          !Number.isFinite(Number(transaction.amount)) ||
          Number(transaction.amount) <= 0 ||
          Number(transaction.amount) !== Number(claim.reward_amount) ||
          !Number.isFinite(Date.parse(transaction.created_at))
        ) {
          return [];
        }
        return [{ claim, transaction }];
      });
      const latestSettled = [...settled].sort(
        (a, b) =>
          Date.parse(b.transaction.created_at) -
          Date.parse(a.transaction.created_at),
      )[0];
      if (
        mission.status === "claimed" &&
        latestSettled &&
        settled.length === adsgramClaims.length
      ) {
        return {
          ...mission,
          completedAt: latestSettled.transaction.created_at,
          completedReward: settled.reduce(
            (total, item) => total + Number(item.transaction.amount),
            0,
          ),
          reason: null,
        };
      }
      if (mission.status === "claimed") {
        return {
          ...mission,
          status: "verification_pending",
          reason: "Reward settlement is awaiting ledger confirmation.",
        };
      }
      return mission;
    }

    const missionClaim = claims.find(
      (claim) =>
        claim.task_key === mission.id &&
        claim.period_key === mission.period,
    );
    if (!missionClaim) {
      if (mission.status === "claimed" || mission.status === "completed") {
        return {
          ...mission,
          status: "verification_pending",
          reason: "Reward settlement is awaiting ledger confirmation.",
        };
      }
      return mission;
    }

    const transaction = transactionByClaimId.get(missionClaim.id);
    if (
      !transaction ||
      !Number.isFinite(Number(transaction.amount)) ||
      Number(transaction.amount) <= 0 ||
      Number(transaction.amount) !== Number(missionClaim.reward_amount) ||
      !Number.isFinite(Date.parse(transaction.created_at))
    ) {
      if (mission.status === "claimed" || mission.status === "completed") {
        return {
          ...mission,
          status: "verification_pending",
          reason: "Reward settlement is awaiting ledger confirmation.",
        };
      }
      return mission;
    }

    return {
      ...mission,
      status: "claimed",
      completedAt: transaction.created_at,
      completedReward: Number(transaction.amount),
      reason: null,
    };
  });
}
