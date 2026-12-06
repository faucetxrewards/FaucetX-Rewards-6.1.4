import assert from "node:assert/strict";
import test from "node:test";
import { hasValidCronAuthorization } from "../src/lib/cron-authorization.ts";

const secret = "test-only-cron-secret";

test("cron authorization accepts only the configured bearer secret", () => {
  assert.equal(hasValidCronAuthorization(`Bearer ${secret}`, secret), true);
  assert.equal(hasValidCronAuthorization(`Bearer ${secret}x`, secret), false);
  assert.equal(hasValidCronAuthorization("Bearer wrong-secret", secret), false);
  assert.equal(hasValidCronAuthorization(`Bearer ${secret}`, undefined), false);
  assert.equal(hasValidCronAuthorization(undefined, secret), false);
  assert.equal(hasValidCronAuthorization(secret, secret), false);
});
