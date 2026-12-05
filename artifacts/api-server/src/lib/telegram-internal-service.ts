import { randomUUID } from "node:crypto";

const INTERNAL_SECRET_HEADER = "x-faucetx-internal-secret";
const REQUEST_ID_HEADER = "x-faucetx-request-id";

export function telegramInternalServiceOptions(
  body: Record<string, unknown>,
  secret = process.env["FAUCETX_INTERNAL_SERVICE_SECRET"],
  requestId: string = randomUUID(),
): { body: Record<string, unknown>; headers: Record<string, string> } {
  if (!secret?.trim()) {
    throw new Error("FaucetX internal service authentication is not configured.");
  }
  return {
    body,
    headers: {
      [INTERNAL_SECRET_HEADER]: secret,
      [REQUEST_ID_HEADER]: requestId,
    },
  };
}
