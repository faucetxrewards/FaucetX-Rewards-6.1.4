import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTelegramReactionDiagnostics,
  hasRequiredTelegramReaction,
  parseTelegramMessageReactionUpdate,
  reactionUpdateMatchesTarget,
} from "../src/lib/telegram-reaction.ts";

const validUpdate = {
  update_id: 123,
  message_reaction: {
    chat: { id: -1001234567890, type: "channel" },
    message_id: 77,
    user: { id: 42 },
    date: 1_790_000_000,
    old_reaction: [],
    new_reaction: [{ type: "emoji", emoji: "👍" }],
  },
};

test("parses a user reaction update for the configured target", () => {
  const update = parseTelegramMessageReactionUpdate(validUpdate);
  assert.ok(update);
  assert.equal(update.update_id, 123);
  assert.equal(reactionUpdateMatchesTarget(update, -1001234567890, 77), true);
  assert.equal(hasRequiredTelegramReaction(update.message_reaction.new_reaction, "👍"), true);
});

test("reports a removed required reaction as absent", () => {
  const update = parseTelegramMessageReactionUpdate({
    ...validUpdate,
    message_reaction: {
      ...validUpdate.message_reaction,
      old_reaction: [{ type: "emoji", emoji: "👍" }],
      new_reaction: [],
    },
  });
  assert.ok(update);
  assert.equal(hasRequiredTelegramReaction(update.message_reaction.new_reaction, "👍"), false);
});

test("does not match a different channel or post", () => {
  const update = parseTelegramMessageReactionUpdate(validUpdate);
  assert.ok(update);
  assert.equal(reactionUpdateMatchesTarget(update, -1009876543210, 77), false);
  assert.equal(reactionUpdateMatchesTarget(update, -1001234567890, 78), false);
});

test("rejects malformed updates and safely ignores anonymous reactions", () => {
  assert.equal(parseTelegramMessageReactionUpdate(null), null);
  const anonymous = parseTelegramMessageReactionUpdate({
    ...validUpdate,
    message_reaction: { ...validUpdate.message_reaction, user: undefined },
  });
  assert.ok(anonymous);
  assert.equal(anonymous.message_reaction.user, null);
  assert.equal(
    parseTelegramMessageReactionUpdate({
      ...validUpdate,
      message_reaction: {
        ...validUpdate.message_reaction,
        new_reaction: "not-an-array",
      },
    }),
    null,
  );
});

test("builds sanitized reaction diagnostics without logging private information", () => {
  const log = buildTelegramReactionDiagnostics({
    eventType: "message_reaction",
    updateId: 123,
    chatId: -1001234567890,
    messageId: 77,
    targetMatch: false,
    profileMatch: true,
    reactionPresent: false,
    requiredEmoji: "👍",
    rpcSuccess: false,
    rpcIgnored: false,
    evidenceWriteSuccess: false,
    failureStage: "reaction_rpc",
    databaseErrorCode: "P0001",
  });

  assert.deepEqual(log, {
    event_type: "message_reaction",
    update_id: 123,
    chat_id: -1001234567890,
    message_id: 77,
    target_match: false,
    profile_match: true,
    reaction_present: false,
    required_emoji: "👍",
    rpc_success: false,
    rpc_ignored: false,
    evidence_write_success: false,
    evidence_verified: null,
    failure_stage: "reaction_rpc",
    database_error_code: "P0001",
  });
  assert.equal("telegram_update" in log, false);
  assert.equal("bot_token" in log, false);
  assert.equal("private_user_data" in log, false);
  assert.equal("telegram_user_id" in log, false);
  assert.equal(
    buildTelegramReactionDiagnostics({
      databaseErrorCode: "private database details",
    }).database_error_code,
    null,
  );
});
