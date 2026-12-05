export type TelegramReaction = Record<string, unknown> & {
  type: string;
  emoji?: string;
  custom_emoji_id?: string;
};

export type TelegramMessageReactionUpdate = {
  update_id: number;
  message_reaction: {
    chat: { id: number; type: string };
    message_id: number;
    user: { id: number } | null;
    date: number;
    old_reaction: TelegramReaction[];
    new_reaction: TelegramReaction[];
  };
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function parseReactions(value: unknown): TelegramReaction[] | null {
  if (!Array.isArray(value)) return null;
  const reactions: TelegramReaction[] = [];
  for (const reaction of value) {
    if (!isObject(reaction) || typeof reaction.type !== "string") return null;
    if (
      reaction.type === "emoji" &&
      typeof reaction.emoji !== "string"
    ) return null;
    if (
      reaction.type === "custom_emoji" &&
      typeof reaction.custom_emoji_id !== "string"
    ) return null;
    reactions.push(reaction as TelegramReaction);
  }
  return reactions;
}

export function parseTelegramMessageReactionUpdate(
  value: unknown,
): TelegramMessageReactionUpdate | null {
  if (!isObject(value) || !isSafeInteger(value.update_id) || value.update_id < 0) {
    return null;
  }
  const reactionUpdate = value.message_reaction;
  if (!isObject(reactionUpdate)) return null;
  const chat = reactionUpdate.chat;
  const user = reactionUpdate.user;
  if (
    !isObject(chat) ||
    !isSafeInteger(chat.id) ||
    typeof chat.type !== "string" ||
    !isSafeInteger(reactionUpdate.message_id) ||
    reactionUpdate.message_id <= 0 ||
    !isSafeInteger(reactionUpdate.date) ||
    reactionUpdate.date <= 0
  ) {
    return null;
  }
  const oldReaction = parseReactions(reactionUpdate.old_reaction);
  const newReaction = parseReactions(reactionUpdate.new_reaction);
  if (!oldReaction || !newReaction) return null;
  let parsedUser: { id: number } | null = null;
  if (user !== undefined) {
    if (!isObject(user) || !isSafeInteger(user.id) || user.id <= 0) {
      return null;
    }
    parsedUser = { id: user.id };
  }

  return {
    update_id: value.update_id,
    message_reaction: {
      chat: { id: chat.id, type: chat.type },
      message_id: reactionUpdate.message_id,
      user: parsedUser,
      date: reactionUpdate.date,
      old_reaction: oldReaction,
      new_reaction: newReaction,
    },
  };
}

export function hasRequiredTelegramReaction(
  reactions: TelegramReaction[],
  requiredEmoji: string,
): boolean {
  return reactions.some(
    (reaction) =>
      reaction.type === "emoji" && reaction.emoji === requiredEmoji,
  );
}

export function reactionUpdateMatchesTarget(
  update: TelegramMessageReactionUpdate,
  chatId: number,
  messageId: number,
): boolean {
  return update.message_reaction.chat.id === chatId &&
    update.message_reaction.message_id === messageId;
}

export type TelegramReactionDiagnostics = {
  event_type: "message_reaction";
  update_id: number | null;
  chat_id: number | null;
  message_id: number | null;
  target_match: boolean | null;
  profile_match: boolean | null;
  reaction_present: boolean | null;
  required_emoji: string | null;
  rpc_success: boolean | null;
  rpc_ignored: boolean | null;
  evidence_write_success: boolean | null;
  evidence_verified: boolean | null;
  failure_stage:
    | "malformed_update"
    | "anonymous_reaction"
    | "settings_lookup"
    | "profile_lookup"
    | "timestamp_validation"
    | "reaction_rpc"
    | "unexpected_processing"
    | null;
  database_error_code: string | null;
};

export function buildTelegramReactionDiagnostics(input: {
  eventType?: "message_reaction";
  updateId?: number | null;
  chatId?: number | null;
  messageId?: number | null;
  targetMatch?: boolean | null;
  profileMatch?: boolean | null;
  reactionPresent?: boolean | null;
  requiredEmoji?: string | null;
  rpcSuccess?: boolean | null;
  rpcIgnored?: boolean | null;
  evidenceWriteSuccess?: boolean | null;
  evidenceVerified?: boolean | null;
  failureStage?: TelegramReactionDiagnostics["failure_stage"];
  databaseErrorCode?: string | null;
}): TelegramReactionDiagnostics {
  return {
    event_type: input.eventType ?? "message_reaction",
    update_id: input.updateId ?? null,
    chat_id: input.chatId ?? null,
    message_id: input.messageId ?? null,
    target_match: input.targetMatch ?? null,
    profile_match: input.profileMatch ?? null,
    reaction_present: input.reactionPresent ?? null,
    required_emoji: input.requiredEmoji ?? null,
    rpc_success: input.rpcSuccess ?? null,
    rpc_ignored: input.rpcIgnored ?? null,
    evidence_write_success: input.evidenceWriteSuccess ?? null,
    evidence_verified: input.evidenceVerified ?? null,
    failure_stage: input.failureStage ?? null,
    database_error_code:
      input.databaseErrorCode &&
      /^[0-9A-Z]{5}$/.test(input.databaseErrorCode)
        ? input.databaseErrorCode
        : null,
  };
}
