import { timingSafeEqual } from "node:crypto";

export function hasValidCronAuthorization(
  authorization: string | undefined,
  expectedSecret: string | undefined,
): boolean {
  if (
    !expectedSecret?.trim() ||
    expectedSecret.length > 4096 ||
    !authorization?.startsWith("Bearer ")
  ) {
    return false;
  }

  const provided = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(expectedSecret);
  return provided.length > 0 &&
    provided.length === expected.length &&
    timingSafeEqual(provided, expected);
}
