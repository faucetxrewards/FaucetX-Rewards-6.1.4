import assert from "node:assert/strict";
import test from "node:test";
import { parseTelegramBotStartUpdate } from "../src/lib/telegram-bot-start.ts";

const validStart = {
  update_id: 12345,
  message: {
    message_id: 1,
    date: 1_790_000_000,
    text: "/start referral_code",
    from: { id: 987654321 },
    chat: { id: 987654321, type: "private" },
  },
};

test("extracts a verified private /start update and its Telegram event timestamp", () => {
  assert.deepEqual(parseTelegramBotStartUpdate(validStart), {
    updateId: 12345,
    telegramUserId: 987654321,
    privateChatId: 987654321,
    startedAt: 1_790_000_000,
  });
  assert.deepEqual(parseTelegramBotStartUpdate({
    ...validStart,
    message: { ...validStart.message, text: "/start@FaucetXbot" },
  }), {
    updateId: 12345,
    telegramUserId: 987654321,
    privateChatId: 987654321,
    startedAt: 1_790_000_000,
  });
});

test("rejects non-start, non-private, mismatched, and malformed Telegram updates", () => {
  assert.equal(parseTelegramBotStartUpdate(null), null);
  assert.equal(parseTelegramBotStartUpdate({ ...validStart, message: { ...validStart.message, text: "/startled" } }), null);
  assert.equal(parseTelegramBotStartUpdate({
    ...validStart,
    message: { ...validStart.message, chat: { ...validStart.message.chat, type: "group" } },
  }), null);
  assert.equal(parseTelegramBotStartUpdate({
    ...validStart,
    message: { ...validStart.message, chat: { ...validStart.message.chat, id: 42 } },
  }), null);
  assert.equal(parseTelegramBotStartUpdate({
    ...validStart,
    message: { ...validStart.message, from: { ...validStart.message.from, is_bot: true } },
  }), null);
  assert.equal(parseTelegramBotStartUpdate({
    ...validStart,
    message: { ...validStart.message, date: Number.NaN },
  }), null);
  assert.equal(parseTelegramBotStartUpdate({ ...validStart, update_id: Number.MAX_SAFE_INTEGER + 1 }), null);
});
