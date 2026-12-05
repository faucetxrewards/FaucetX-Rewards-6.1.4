export type ChannelVerificationCode =
  | "not_member"
  | "expired_eligibility"
  | "configuration_error"
  | "verification_error";

export class ChannelVerificationError extends Error {
  readonly code: ChannelVerificationCode;

  constructor(code: ChannelVerificationCode, message: string) {
    super(message);
    this.name = "ChannelVerificationError";
    this.code = code;
  }
}

export function isChannelMember(member: Record<string, unknown>): boolean {
  return (
    member.status === "member" ||
    member.status === "administrator" ||
    member.status === "creator" ||
    (member.status === "restricted" && member.is_member === true)
  );
}

export function isWithinSignupWindow(
  createdAt: string,
  windowDays: number,
  now = Date.now(),
): boolean {
  const createdAtMs = Date.parse(createdAt);
  return (
    Number.isFinite(createdAtMs) &&
    Number.isFinite(windowDays) &&
    windowDays > 0 &&
    createdAtMs >= now - windowDays * 24 * 60 * 60 * 1000
  );
}

export function isValidChannelChatId(chatId: string): boolean {
  return /^(?:-?\d+|@[A-Za-z0-9_]{5,})$/.test(chatId);
}
