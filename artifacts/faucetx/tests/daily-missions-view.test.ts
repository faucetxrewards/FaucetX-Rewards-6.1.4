import assert from "node:assert/strict";
import test from "node:test";
import {
  getDailyProviderVisibility,
  getActiveDailyMissions,
  getCompletedDailyMissions,
  hasAdsgramTaskCompleted,
  hasReachedDailyTaskLimit,
  markDailyMissionClaims,
} from "../src/lib/daily-missions-view.ts";

test("Adsgram and Monetag provider visibility is independent", () => {
  assert.deepEqual(getDailyProviderVisibility(true, true), {
    adsgram: true,
    monetag: true,
  });
  assert.deepEqual(getDailyProviderVisibility(true, false), {
    adsgram: true,
    monetag: false,
  });
  assert.deepEqual(getDailyProviderVisibility(false, true), {
    adsgram: false,
    monetag: true,
  });
  assert.deepEqual(getDailyProviderVisibility(false, false), {
    adsgram: false,
    monetag: false,
  });
});

test("daily provider task is complete only after reaching a valid configured limit", () => {
  assert.equal(hasReachedDailyTaskLimit(2, 2), true);
  assert.equal(hasReachedDailyTaskLimit(3, 2), true);
  assert.equal(hasReachedDailyTaskLimit(1, 2), false);
  assert.equal(hasReachedDailyTaskLimit(2, 0), false);
  assert.equal(hasReachedDailyTaskLimit(undefined, 2), false);
});

test("Adsgram leaves the active task list only after all session rewards are credited", () => {
  assert.equal(hasAdsgramTaskCompleted(2, 2, true), true);
  assert.equal(hasAdsgramTaskCompleted(1, 2, true), false);
  assert.equal(hasAdsgramTaskCompleted(2, 2, false), false);
  assert.equal(hasAdsgramTaskCompleted(undefined, 2, true), false);
});

const sampleMissions = [
  { id: "follow", status: "claimable", reward: 5 },
  { id: "visit", status: "in_progress", reward: 5 },
  { id: "referral", status: "not_started", reward: 15 },
  {
    id: "boost",
    status: "claimed",
    reward: 5,
    completedAt: "2026-10-28T22:00:00.000Z",
    completedReward: 5,
  },
  { id: "just-claimed", status: "claimed", reward: 5, completedReward: 5 },
  { id: "pending-ledger", status: "verification_pending", reward: 5 },
  { id: "disabled", status: "unavailable", reward: 5 },
  { id: "untrusted-completion", status: "claimed", reward: 5 },
] as const;

test("active tasks retain eligible, in-progress, and verification-pending states only", () => {
  const active = getActiveDailyMissions([...sampleMissions]);
  assert.deepEqual(
    active.map((mission) => mission.id),
    ["follow", "visit", "referral", "pending-ledger"],
  );
});

test("completed list requires server-confirmed completion metadata", () => {
  const completed = getCompletedDailyMissions([...sampleMissions]);
  assert.deepEqual(
    completed.map((mission) => mission.id),
    ["boost", "just-claimed"],
  );
});

test("successful server claims move tasks immediately from active to completed", () => {
  const updated = markDailyMissionClaims(
    [
      { id: "channel_follow", status: "claimable", reward: 5 },
      { id: "channel_visit", status: "not_started", reward: 5 },
    ],
    [{ id: "channel_follow", reward: 5 }],
  );
  assert.deepEqual(
    getActiveDailyMissions(updated).map((mission) => mission.id),
    ["channel_visit"],
  );
  assert.deepEqual(
    getCompletedDailyMissions(updated).map((mission) => mission.id),
    ["channel_follow"],
  );
});

test("daily and lifetime completion periods are represented only by server status data", () => {
  const priorDay = {
    id: "daily",
    status: "claimed",
    period: "2026-10-27",
    completedAt: "2026-10-27T23:59:59.000Z",
    completedReward: 5,
  };
  const lifetime = {
    id: "follow",
    status: "claimed",
    period: "lifetime",
    completedAt: "2026-08-01T10:00:00.000Z",
    completedReward: 5,
  };

  assert.deepEqual(
    getCompletedDailyMissions([priorDay, lifetime]).map((mission) => mission.id),
    ["daily", "follow"],
  );
});
