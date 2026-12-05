export type TelegramBotStart = {
  updateId: number;
  telegramUserId: number;
  privateChatId: number;
  startedAt: number;
};

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseTelegramBotStartUpdate(value: unknown): TelegramBotStart | null {
  if (!isRecord(value) || !Number.isSafeInteger(value.update_id) || Number(value.update_id) < 0) {
    return null;
  }
  const message = value.message;
  if (!isRecord(message) || typeof message.text !== "string" ||
      !/^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(message.text.trim())) {
    return null;
  }
  const chat = message.chat;
  const from = message.from;
  if (!isRecord(chat) || !isRecord(from) || chat.type !== "private" ||
      from.is_bot === true ||
      !Number.isSafeInteger(chat.id) || !Number.isSafeInteger(from.id) ||
      Number(chat.id) <= 0 || Number(from.id) <= 0 || chat.id !== from.id ||
      !Number.isSafeInteger(message.date) || Number(message.date) <= 0) {
    return null;
  }
  return {
    updateId: Number(value.update_id),
    telegramUserId: Number(from.id),
    privateChatId: Number(chat.id),
    startedAt: Number(message.date),
  };
}
