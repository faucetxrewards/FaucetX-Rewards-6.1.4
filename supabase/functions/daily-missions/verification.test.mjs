import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  isChannelMember,
  isValidChannelChatId,
  isWithinSignupWindow,
} from "./verification.ts";
import { attachSettledMissionHistory } from "./mission-history.ts";
import { dailyMissionSettlementFailure } from "./settlement-errors.ts";

test("settlement RPC failures point to migration, permission, or runtime causes safely", () => {
  const missingFunction = dailyMissionSettlementFailure("PGRST202");
  assert.equal(missingFunction.httpStatus, 503);
  assert.equal(missingFunction.code, "settlement_schema_not_ready");
  assert.match(missingFunction.message, /Apply the current Daily Missions migrations/);

  const missingTable = dailyMissionSettlementFailure("42P01");
  assert.equal(missingTable.code, "settlement_schema_not_ready");

  const missingGrant = dailyMissionSettlementFailure("42501");
  assert.equal(missingGrant.code, "settlement_permission_denied");

  const databaseFailure = dailyMissionSettlementFailure("23514");
  assert.equal(databaseFailure.httpStatus, 500);
  assert.equal(databaseFailure.code, "settlement_database_error");
  assert.doesNotMatch(databaseFailure.message, /23514/);
});

test("member classification accepts Telegram membership statuses only", () => {
  assert.equal(isChannelMember({ status: "member" }), true);
  assert.equal(isChannelMember({ status: "administrator" }), true);
  assert.equal(isChannelMember({ status: "creator" }), true);
  assert.equal(
    isChannelMember({ status: "restricted", is_member: true }),
    true,
  );
  assert.equal(
    isChannelMember({ status: "restricted", is_member: false }),
    false,
  );
  assert.equal(isChannelMember({ status: "left" }), false);
  assert.equal(isChannelMember({ status: "kicked" }), false);
});

test("missing and malformed channel configuration is rejected", () => {
  assert.equal(isValidChannelChatId(""), false);
  assert.equal(isValidChannelChatId("@"), false);
  assert.equal(isValidChannelChatId("@FaucetX_officials"), true);
  assert.equal(isValidChannelChatId("-1001234567890"), true);
});

test("verification uses the server token and authenticated profile identity", async () => {
  const source = await readFile(new URL("./index.ts", import.meta.url), "utf8");

  assert.match(source, /Deno\.env\.get\("TELEGRAM_BOT_TOKEN"\)/);
  assert.match(
    source,
    /if \(!telegramBotToken\) \{\s*throw new ChannelVerificationError\(\s*"configuration_error"/,
  );
  assert.match(source, /supabase\.auth\.getUser\(\s*match\[1\],?\s*\)/);
  assert.match(
    source,
    /\.select\("id, telegram_id, is_banned, risk_level, risk_score, created_at"\)/,
  );
  assert.match(
    source,
    /botMember\.status !== "administrator" && botMember\.status !== "creator"/,
  );
  assert.match(
    source,
    /telegramRequest\("getChatMember", \{\s*chat_id: chatId,\s*user_id: botId\s*\}\)/,
  );
  assert.match(
    source,
    /telegramRequest\("getChatMember", \{\s*chat_id: chatId,\s*user_id: telegramId,?\s*\}\s*\)/,
  );
});

test("Monetag task blocks rewards pending the existing risk review", async () => {
  const source = await readFile(new URL("./index.ts", import.meta.url), "utf8");

  assert.match(source, /Number\(profile\.risk_score\) >= 60/);
  assert.match(source, /error\.message === "Reward is pending risk review"/);
  assert.match(source, /code: "risk_review"/);
});

test("Monetag progress counts valued sessions and requires the configured target before claim", async () => {
  const migration = await readFile(
    new URL(
      "../../migrations/20261107110000_monetag_progress_shared_claim.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const claimFunction = migration.slice(
    migration.indexOf("CREATE OR REPLACE FUNCTION public.claim_monetag_daily_task_rewards"),
    migration.indexOf("CREATE OR REPLACE FUNCTION public.claim_monetag_daily_task("),
  );

  assert.match(
    migration,
    /CREATE UNIQUE INDEX daily_monetag_task_one_active_user_idx[\s\S]*?WHERE status IN \('READY', 'PENDING'\)/,
  );
  assert.match(
    migration,
    /status IN \('VERIFIED', 'CLAIMED'\)[\s\S]*?verified_at >= v_day_start[\s\S]*?verified_at < v_day_end/,
  );
  assert.match(
    claimFunction,
    /IF v_count < v_settings\.daily_monetag_task_daily_limit THEN[\s\S]*?'code', 'not_ready'/,
  );
  assert.match(claimFunction, /ON CONFLICT DO NOTHING/);
  assert.match(claimFunction, /'balance_type'|balance_type/);
  assert.match(claimFunction, /'earned'/);
});

test("the shared Daily Tasks claim includes eligible Monetag rewards", async () => {
  const source = await readFile(new URL("./index.ts", import.meta.url), "utf8");
  const claimHandler = source.slice(
    source.indexOf("const reactionWebhookReady = (await reactionWebhookIssue()) === null;"),
    source.lastIndexOf("return json(result);"),
  );

  assert.match(claimHandler, /claim_monetag_daily_task_rewards/);
  assert.match(claimHandler, /status === "reward_available"/);
  assert.match(claimHandler, /\{ id: "monetag_task", reward: monetagReward \}/);
  assert.match(claimHandler, /result\.totalReward[\s\S]*?monetagReward/);
});

test("signup eligibility expires at the configured window boundary", () => {
  const now = Date.UTC(2026, 9, 26);
  const insideWindow = new Date(
    now - 7 * 24 * 60 * 60 * 1000 + 1,
  ).toISOString();
  const atBoundary = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const invalidDate = "not-a-date";

  assert.equal(isWithinSignupWindow(insideWindow, 7, now), true);
  assert.equal(isWithinSignupWindow(atBoundary, 7, now), true);
  assert.equal(isWithinSignupWindow(atBoundary, 7, now + 1), false);
  assert.equal(isWithinSignupWindow(invalidDate, 7, now), false);
});

test("lifetime channel claims are unique and only a newly inserted claim settles", async () => {
  const migrationUrl = new URL(
    "../../migrations/20261025100000_daily_missions.sql",
    import.meta.url,
  );
  const migration = await readFile(fileURLToPath(migrationUrl), "utf8");
  const followSettlement = migration.slice(
    migration.indexOf("IF v_settings.daily_follow_enabled"),
    migration.indexOf("IF NOT v_settings.daily_reaction_enabled"),
  );

  assert.match(migration, /UNIQUE \(user_id, task_key, period_key\)/);
  assert.match(
    followSettlement,
    /task_key = 'channel_follow' AND period_key = 'lifetime'/,
  );
  assert.match(
    followSettlement,
    /ON CONFLICT \(user_id, task_key, period_key\) DO NOTHING/,
  );
  assert.match(
    followSettlement,
    /IF v_claim_id IS NOT NULL THEN[\s\S]*?UPDATE public\.profiles[\s\S]*?INSERT INTO public\.transactions/,
  );
  assert.match(followSettlement, /Lifetime mission already claimed\./);
});

test("verification evidence requires exact channel ID and matches settlement freshness", async () => {
  const migrationUrl = new URL(
    "../../migrations/20261025100000_daily_missions.sql",
    import.meta.url,
  );
  const migration = await readFile(fileURLToPath(migrationUrl), "utf8");

  assert.match(
    migration,
    /p_evidence->>'chat_id' IS DISTINCT FROM v_settings\.daily_follow_chat_id/,
  );
  assert.equal(
    (migration.match(/verified_at >= now\(\) - interval '10 minutes'/g) ?? [])
      .length,
    2,
  );
});

test("completed mission history requires a matching confirmed ledger transaction", () => {
  const missions = [
    { id: "channel_visit", status: "claimed", period: "2026-10-28" },
    { id: "channel_follow", status: "claimed", period: "lifetime" },
    { id: "adsgram_task", status: "not_started", period: "2026-10-28" },
  ];
  const claims = [
    {
      id: "visit-claim",
      task_key: "channel_visit",
      period_key: "2026-10-28",
      reward_amount: "5",
      created_at: "2026-10-28T22:00:00.000Z",
    },
    {
      id: "follow-claim",
      task_key: "channel_follow",
      period_key: "lifetime",
      reward_amount: 5,
      created_at: "2026-08-01T10:00:00.000Z",
    },
  ];
  const transactions = [
    {
      reference_id: "visit-claim",
      amount: 5,
      created_at: "2026-10-28T22:00:01.000Z",
      ledger_status: "confirmed",
    },
    {
      reference_id: "follow-claim",
      amount: 5,
      created_at: "2026-08-01T10:00:01.000Z",
      ledger_status: "pending",
    },
  ];

  const history = attachSettledMissionHistory(missions, claims, transactions);
  assert.equal(history[0].status, "claimed");
  assert.equal(history[0].completedAt, "2026-10-28T22:00:01.000Z");
  assert.equal(history[0].completedReward, 5);
  assert.equal(history[1].status, "verification_pending");
  assert.equal("completedAt" in history[1], false);
  assert.equal(history[2].status, "not_started");
});

test("daily mission period and reward amount must match the claim record", () => {
  const [mismatched] = attachSettledMissionHistory(
    [{ id: "referral_milestone", status: "claimed", period: "2026-10-29" }],
    [{
      id: "old-claim",
      task_key: "referral_milestone",
      period_key: "2026-10-28",
      reward_amount: 15,
      created_at: "2026-10-28T23:00:00.000Z",
    }],
    [{
      reference_id: "old-claim",
      amount: 15,
      created_at: "2026-10-28T23:00:01.000Z",
      ledger_status: "confirmed",
    }],
  );
  assert.equal(mismatched.status, "verification_pending");
  assert.equal("completedAt" in mismatched, false);

  const [wrongAmount] = attachSettledMissionHistory(
    [{ id: "channel_follow", status: "claimed", period: "lifetime" }],
    [{
      id: "follow-claim",
      task_key: "channel_follow",
      period_key: "lifetime",
      reward_amount: 5,
      created_at: "2026-10-29T00:00:00.000Z",
    }],
    [{
      reference_id: "follow-claim",
      amount: 6,
      created_at: "2026-10-29T00:00:01.000Z",
      ledger_status: "confirmed",
    }],
  );
  assert.equal(wrongAmount.status, "verification_pending");
});

test("Adsgram completion history aggregates only the current day's confirmed claims", () => {
  const [mission] = attachSettledMissionHistory(
    [{
      id: "adsgram_task",
      status: "claimed",
      period: "2026-10-29",
      completionCount: 2,
    }],
    [
      {
        id: "adsgram-claim-1",
        task_key: "adsgram_task",
        period_key: "2026-10-29:adsgram:1",
        reward_amount: 5,
        created_at: "2026-10-29T10:00:00.000Z",
      },
      {
        id: "adsgram-claim-2",
        task_key: "adsgram_task",
        period_key: "2026-10-29:adsgram:2",
        reward_amount: 5,
        created_at: "2026-10-29T10:04:00.000Z",
      },
      {
        id: "adsgram-old",
        task_key: "adsgram_task",
        period_key: "2026-10-28:adsgram:1",
        reward_amount: 5,
        created_at: "2026-10-28T10:00:00.000Z",
      },
    ],
    [
      {
        reference_id: "adsgram-claim-1",
        amount: 5,
        created_at: "2026-10-29T10:00:01.000Z",
        ledger_status: "confirmed",
      },
      {
        reference_id: "adsgram-claim-2",
        amount: 5,
        created_at: "2026-10-29T10:04:01.000Z",
        ledger_status: "confirmed",
      },
      {
        reference_id: "adsgram-old",
        amount: 5,
        created_at: "2026-10-28T10:00:01.000Z",
        ledger_status: "confirmed",
      },
    ],
  );
  assert.equal(mission.status, "claimed");
  assert.equal(mission.completedReward, 10);
  assert.equal(mission.completedAt, "2026-10-29T10:04:01.000Z");
});

test("Adsgram history stays verification-pending unless every daily claim has a confirmed ledger entry", () => {
  const [mission] = attachSettledMissionHistory(
    [{ id: "adsgram_task", status: "claimed", period: "2026-10-29" }],
    [
      {
        id: "adsgram-claim-1",
        task_key: "adsgram_task",
        period_key: "2026-10-29:adsgram:1",
        reward_amount: 5,
        created_at: "2026-10-29T10:00:00.000Z",
      },
      {
        id: "adsgram-claim-2",
        task_key: "adsgram_task",
        period_key: "2026-10-29:adsgram:2",
        reward_amount: 5,
        created_at: "2026-10-29T10:04:00.000Z",
      },
    ],
    [{
      reference_id: "adsgram-claim-1",
      amount: 5,
      created_at: "2026-10-29T10:00:01.000Z",
      ledger_status: "confirmed",
    }],
  );
  assert.equal(mission.status, "verification_pending");
  assert.equal("completedReward" in mission, false);
});

test("daily Adsgram RPC serializes settlement and derives amount from settings", async () => {
  const migration = await readFile(
    new URL("../../migrations/20261029170000_adsgram_task_limited_settlement.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.complete_adsgram_task_reward/);
  assert.match(migration, /FROM public\.profiles[\s\S]*?FOR UPDATE/);
  assert.match(migration, /v_reward := v_settings\.daily_adsgram_task_reward/);
  assert.match(migration, /v_today \|\| ':adsgram:'/);
  assert.match(migration, /interval '3 minutes'/);
  assert.match(migration, /INSERT INTO public\.transactions/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.complete_adsgram_task_reward\(uuid\) FROM PUBLIC, anon, authenticated/);
});

test("timed Adsgram sessions enforce UTC limits, early cancellation, and atomic claims", async () => {
  const migration = await readFile(
    new URL("../../migrations/20261102090000_adsgram_task_timed_sessions.sql", import.meta.url),
    "utf8",
  );
  const claimBranch = migration.slice(
    migration.indexOf("v_adsgram_branch := $old$"),
    migration.indexOf("v_fixed_definition := replace("),
  );

  assert.match(migration, /period_date date NOT NULL/);
  assert.match(migration, /period_date < v_today/);
  assert.match(migration, /daily_adsgram_task_daily_limit/);
  assert.match(migration, /timezone\('UTC', now\(\)\)::date/);
  assert.match(migration, /started_at \+ interval '1 minute'/);
  assert.match(migration, /started_at <= now\(\) - interval '1 minute'/);
  assert.match(migration, /started_at > now\(\) - interval '1 minute'/);
  assert.match(migration, /SET status = 'cancelled'/);
  assert.match(migration, /SET status = 'claimed', claimed_at = now\(\), claim_id = v_claim_id/);
  assert.match(migration, /ON CONFLICT \(user_id, task_key, period_key\) DO NOTHING/);
  assert.match(migration, /INSERT INTO public\.transactions/);
  assert.match(migration, /IF v_attempt_count >= v_settings\.daily_adsgram_task_daily_limit THEN/);
  assert.match(claimBranch, /No documented server-verifiable, idempotent Adsgram Task completion callback is configured/);
  assert.doesNotMatch(migration, /interval '3 minutes'/);
});

test("timed Adsgram transaction references use UUID values for mission claims", async () => {
  const migration = await readFile(
    new URL("../../migrations/20261102090000_adsgram_task_timed_sessions.sql", import.meta.url),
    "utf8",
  );
  const fixMigration = await readFile(
    new URL("../../migrations/20261102130000_fix_adsgram_timed_claim_reference_uuid.sql", import.meta.url),
    "utf8",
  );

  assert.match(
    migration,
    /'Daily mission: Adsgram sponsored task', v_claim_id,/,
  );
  assert.doesNotMatch(
    migration,
    /'Daily mission: Adsgram sponsored task', v_claim_id::text,/,
  );
  assert.match(
    fixMigration,
    /claim_daily_missions\(uuid,boolean\)'::regprocedure/,
  );
  assert.match(fixMigration, /v_claim_id::text/);
  assert.match(fixMigration, /EXECUTE replace\(v_definition, v_old_expression, v_new_expression\)/);
});

test("Adsgram browser reward waits for each automatic server settlement", async () => {
  const migration = await readFile(
    new URL("../../migrations/20261103100000_adsgram_task_pending_until_verification.sql", import.meta.url),
    "utf8",
  );
  const instantSettlement = await readFile(
    new URL("../../migrations/20261112070000_adsgram_task_instant_settlement.sql", import.meta.url),
    "utf8",
  );
  const edgeFunction = await readFile(new URL("./index.ts", import.meta.url), "utf8");
  const widget = await readFile(
    new URL("../../../artifacts/faucetx/src/components/tasks/AdsgramTelegramTasks.tsx", import.meta.url),
    "utf8",
  );
  const missions = await readFile(
    new URL("../../../artifacts/faucetx/src/components/DailyMissionsSection.tsx", import.meta.url),
    "utf8",
  );
  const testClaimMigration = await readFile(
    new URL("../../migrations/20261105100000_development_test_task_claims.sql", import.meta.url),
    "utf8",
  );

  assert.match(migration, /Adsgram completion is not yet verifiable by the server; rewards remain pending/);
  assert.match(migration, /'status', CASE WHEN v_available THEN 'verification_pending' ELSE 'unavailable' END/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.start_adsgram_task_session\(uuid\)[\s\S]*FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.cancel_adsgram_task_session\(uuid, uuid\)[\s\S]*FROM PUBLIC, anon, authenticated, service_role/);
  assert.doesNotMatch(migration, /minimum_duration_seconds|started_at <= now\(\) - interval '1 minute'/);
  assert.match(edgeFunction, /const alreadyClaimed = completionCount >= dailyLimit && pendingReward <= 0/);
  assert.match(edgeFunction, /adsgramMission\.status = alreadyClaimed[\s\S]*?"in_progress"[\s\S]*?"not_started"[\s\S]*?"unavailable"/);
  assert.doesNotMatch(edgeFunction, /claim_adsgram_task_rewards|action === "claim_adsgram"/);
  assert.match(edgeFunction, /from\("adsgram_task_completions"\)[\s\S]*?\.eq\("period_date", period\)/);
  assert.match(edgeFunction, /adsgramMission\.completionCount = completionCount/);
  assert.match(edgeFunction, /adsgramMission\.dailyLimit = dailyLimit/);
  assert.doesNotMatch(edgeFunction, /rpc\(\s*"adsgram_task_status"/);
  assert.doesNotMatch(edgeFunction, /start_adsgram_task_session|cancel_adsgram_task_session|start_adsgram_task"|cancel_adsgram_task"/);
  assert.match(instantSettlement, /INSERT INTO public\.daily_mission_claims[\s\S]*?UPDATE public\.profiles[\s\S]*?INSERT INTO public\.transactions[\s\S]*?INSERT INTO public\.adsgram_task_completions/);
  assert.match(instantSettlement, /'source', 'adsgram_s2s_instant_callback'/);
  assert.match(instantSettlement, /'credited', true/);
  assert.match(instantSettlement, /SET reward_claim_id = v_claim_id[\s\S]*WHERE user_id = v_pending\.user_id/);
  assert.match(widget, /taskElement\.addEventListener\('reward', onAdsgramReward\)/);
  assert.match(widget, /const \{ settings, refreshProfile \} = useAuth\(\)/);
  assert.match(widget, /readCompletionStatus/);
  assert.match(widget, /void trackSuccessfulRewards\(\)/);
  assert.match(widget, /showToast\(\s*'success',\s*'Adsgram task completed'/);
  assert.match(widget, /Your session reward was credited/);
  assert.match(widget, /refreshProfileRef\.current\(\)/);
  assert.match(widget, /onCompletionStatusChange/);
  assert.doesNotMatch(widget, /PrimaryButton|claimAdsgramRewards|action: 'claim_adsgram'|🎁 Claim Rewards/);
  assert.match(missions, /completionCount\?: number/);
  assert.match(missions, /onCompletionStatusChange=\{syncAdsgramCompletion\}/);
  assert.match(missions, /mission\.id === "mining_boost"/);
  assert.match(missions, /"channel_visit",\s*"mining_boost"/);
  assert.match(missions, /🎁 Claim Rewards/);
  assert.doesNotMatch(missions, /<span className="truncate text-xs text-muted">\{channelUrl\}<\/span>/);
  assert.doesNotMatch(widget, /complete-task|reportTaskActivity|Task activity already reported|This browser event is recorded for testing|testClaimAvailable|testClaiming|Test wallet credit/);
  assert.doesNotMatch(widget, /setInterval\([^,]*,\s*1000\)|visibilitychange|onTaskStart|sessionEndsAt/);
  assert.match(missions, /mission\.status === "claimable"/);
  assert.match(missions, /const adsgramProgress =/);
  assert.match(missions, /\{adsgramCompletionCount\}[\s\S]*?\/\{adsgramDailyLimit\}/);
  assert.doesNotMatch(missions, /adsgramReadyToClaim/);
  assert.match(missions, /const canClaim =[\s\S]*monetagTask\?\.status === "reward_available"/);
  assert.match(widget, /aria-label="Adsgram task sessions completed"/);
  assert.match(missions, /selectedTab === "tasks" && \(\s*<div className="border-t border-cardLine pt-3">/);
  assert.match(missions, /disabled=\{claiming \|\| loading \|\| !canClaim\}/);
  assert.ok(missions.indexOf(">Invite<") < missions.indexOf("🎁 Claim Rewards"));
  assert.match(widget, /completionStatus && !compact/);
  assert.doesNotMatch(missions, /claimableCount|onTaskStart|onEarlyReturn|onTimerComplete/);
  assert.match(testClaimMigration, /UNIQUE \(user_id, task_key, period_date\)/);
  assert.match(testClaimMigration, /timezone\('UTC', now\(\)\)::date/);
  assert.match(testClaimMigration, /ON CONFLICT \(user_id, task_key, period_date\) DO NOTHING/);
  assert.match(testClaimMigration, /UPDATE public\.profiles[\s\S]*?INSERT INTO public\.transactions/);
  assert.match(testClaimMigration, /'test_only', true/);
  assert.match(testClaimMigration, /REVOKE ALL ON FUNCTION public\.claim_test_task_reward\(uuid, text\)[\s\S]*TO service_role/);
  assert.doesNotMatch(widget, /testClaimAvailable|testClaiming|\/api\/test\/claim-task|Test wallet credit/);
});

test("Adsgram S2S callback authenticates and credits each session immediately", async () => {
  const route = await readFile(
    new URL("../../../artifacts/api-server/src/routes/adsgram-callback.ts", import.meta.url),
    "utf8",
  );
  const routes = await readFile(
    new URL("../../../artifacts/api-server/src/routes/index.ts", import.meta.url),
    "utf8",
  );
  const migration = await readFile(
    new URL("../../migrations/20261112070000_adsgram_task_instant_settlement.sql", import.meta.url),
    "utf8",
  );
  assert.match(route, /router\.get\("\/adsgram\/callback"/);
  assert.match(route, /process\.env\["ADSGRAM_SECRET_TOKEN"\]/);
  assert.match(route, /timingSafeEqual\(expected, received\)/);
  assert.match(route, /res\.status\(403\)\.json\(\{ error: "Unauthorized" \}\)/);
  assert.match(route, /req\.query\["userid"\]/);
  assert.match(route, /rpc\(\s*"credit_adsgram_s2s_reward"/);
  assert.match(route, /res\.status\(200\)\.type\("text\/plain"\)\.send\("OK"\)/);
  assert.match(routes, /router\.use\(adsgramCallbackRouter\)/);
  assert.match(migration, /WHERE telegram_id = p_telegram_id\s+FOR UPDATE/);
  assert.match(migration, /daily_missions_enabled[\s\S]*daily_adsgram_task_enabled/);
  assert.match(migration, /timezone\('UTC', now\(\)\)::date/);
  assert.match(migration, /v_completion_count >= v_settings\.daily_adsgram_task_daily_limit/);
  assert.match(migration, /INSERT INTO public\.adsgram_task_completions/);
  assert.match(migration, /reward_claim_id,\s+source_claim_id/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.claim_adsgram_task_rewards/);
  assert.match(migration, /INSERT INTO public\.daily_mission_claims/);
  assert.match(migration, /UPDATE public\.profiles[\s\S]*?INSERT INTO public\.transactions/);
  assert.match(migration, /'source', 'adsgram_s2s_instant_callback'/);
  assert.match(migration, /'credited', true/);
  assert.match(migration, /'source', 'adsgram_instant_settlement_backfill'/);
  assert.match(migration, /FOR v_pending IN[\s\S]*WHERE reward_claim_id IS NULL/);
  assert.match(migration, /SET reward_claim_id = v_claim_id/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.claim_adsgram_task_rewards\(uuid\)\s+TO service_role/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.credit_adsgram_s2s_reward\(bigint\)\s+TO service_role/);
});

test("Mining Boost settlement writes the claim UUID to transaction reference_id", async () => {
  const migrationUrl = new URL(
    "../../migrations/20261028220000_daily_mining_boost_ad_view_evidence.sql",
    import.meta.url,
  );
  const fixMigrationUrl = new URL(
    "../../migrations/20261028230000_fix_daily_mining_boost_claim_reference.sql",
    import.meta.url,
  );
  const [migration, fixMigration] = await Promise.all([
    readFile(fileURLToPath(migrationUrl), "utf8"),
    readFile(fileURLToPath(fixMigrationUrl), "utf8"),
  ]);
  const miningClaim = migration.slice(
    migration.indexOf("v_claim_boost_branch_new text"),
    migration.indexOf("BEGIN\n  SELECT pg_get_functiondef"),
  );

  assert.match(miningClaim, /'Daily mission: Mining Boost',\s*v_claim_id,/);
  assert.doesNotMatch(
    miningClaim,
    /'Daily mission: Mining Boost',\s*v_claim_id::text,/,
  );
  assert.match(
    fixMigration,
    /v_claim_id::text, jsonb_build_object\(''daily_mission'', ''mining_boost''/,
  );
  assert.match(fixMigration, /EXECUTE v_fixed_definition/);
});

test("referral mission counts only qualified referrals created on the current UTC day", async () => {
  const migrationUrl = new URL(
    "../../migrations/20261028233000_daily_referral_milestone_today_only.sql",
    import.meta.url,
  );
  const migration = await readFile(fileURLToPath(migrationUrl), "utf8");

  assert.match(
    migration,
    /daily_mission_status\(uuid\)'::regprocedure\)[\s\S]*v_fixed_status := replace/,
  );
  assert.match(
    migration,
    /claim_daily_missions\(uuid, boolean\)'::regprocedure\)[\s\S]*v_fixed_claim := replace/,
  );
  assert.equal(
    (migration.match(/\(r\.created_at AT TIME ZONE 'UTC'\)::date = v_today::date/g) ?? [])
      .length,
    2,
  );
  assert.match(migration, /Two qualified, active referrals invited today are required\./);
  assert.match(migration, /referral-count query changed; migration aborted/);
});
