import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  calculateOfferwallMeFcxReward,
  createOfferwallMePostbackSignature,
  createOfferwallMeSignedUrl,
  OfferwallMeError,
  parseOfferwallMePostback,
  settleVerifiedOfferwallMePostback,
} from "../src/lib/offerwallme.ts";

const secret = "test-placement-secret";
const userId = "8cb4e885-b47e-4cbb-9000-09d0903fdc2a";
const transactionId = "offerwall-test-transaction";

function postback(overrides: Record<string, unknown> = {}) {
  const reward = "0.50";
  return {
    subId: userId,
    transId: transactionId,
    reward,
    reward_value: "1",
    payout: "10.00",
    status: "1",
    offer_name: "Sample task",
    offer_type: "task",
    reward_name: "FCX",
    country: "US",
    signature: createOfferwallMePostbackSignature(userId, transactionId, reward, secret),
    ...overrides,
  };
}

test("parses a valid signed reward postback without using publisher payout", () => {
  const parsed = parseOfferwallMePostback(postback(), secret);
  assert.equal(parsed.userId, userId);
  assert.equal(parsed.transactionId, transactionId);
  assert.equal(parsed.providerReward, 0.5);
  assert.equal(parsed.rewardValue, 1);
  assert.equal(parsed.status, "credit");
  assert.equal(parsed.metadata.country, "US");
  assert.equal(calculateOfferwallMeFcxReward(parsed.providerReward, parsed.rewardValue, 0.6, 0.001), 300);
});

test("rejects an invalid signature before settlement", () => {
  assert.throws(
    () => parseOfferwallMePostback(postback({ signature: "0".repeat(32) }), secret),
    (error: unknown) => error instanceof OfferwallMeError && error.statusCode === 403,
  );
});

test("does not invoke settlement for an invalid signature", async () => {
  let settlementCalls = 0;
  await assert.rejects(async () => {
    const parsed = parseOfferwallMePostback(postback({ signature: "0".repeat(32) }), secret);
    await settleVerifiedOfferwallMePostback(parsed, async () => {
      settlementCalls += 1;
      return { success: true, rewarded: true };
    });
  });
  assert.equal(settlementCalls, 0);
});

test("rejects missing and malformed required fields", () => {
  assert.throws(() => parseOfferwallMePostback({ ...postback(), subId: undefined }, secret));
  assert.throws(() => parseOfferwallMePostback(postback({ reward: 0.5 }), secret));
  assert.throws(() => parseOfferwallMePostback(postback({ reward_value: "0" }), secret));
  assert.throws(() => parseOfferwallMePostback(postback({ status: "3" }), secret));
  assert.throws(() => parseOfferwallMePostback(postback({ subId: "unknown-user" }), secret));
});

test("does not trust a client-supplied malformed reward or currency", () => {
  assert.throws(() => parseOfferwallMePostback(postback({ reward: "-0.50" }), secret));
  assert.throws(() => parseOfferwallMePostback(postback({ reward_name: "USD" }), secret));
  assert.throws(() => parseOfferwallMePostback(postback({ offer_type: "invented" }), secret));
  assert.throws(() => calculateOfferwallMeFcxReward(0.5, 0, 0.6, 0.001), RangeError);
});

test("maps chargeback status and accepts a signed negative provider reward", () => {
  const reward = "-0.50";
  const parsed = parseOfferwallMePostback(postback({
    reward,
    status: "2",
    signature: createOfferwallMePostbackSignature(userId, transactionId, reward, secret),
  }), secret);
  assert.equal(parsed.status, "reversal");
  assert.equal(parsed.providerReward, 0.5);
});

test("provider retries are acknowledged as duplicates by the atomic settlement boundary", async () => {
  const parsed = parseOfferwallMePostback(postback(), secret);
  const credited = new Set<string>();
  let creditCount = 0;
  const settle = async (event: typeof parsed) => {
    if (credited.has(event.transactionId)) return { success: true, duplicate: true };
    credited.add(event.transactionId);
    creditCount += 1;
    return { success: true, rewarded: true };
  };

  assert.deepEqual(await settleVerifiedOfferwallMePostback(parsed, settle), {
    duplicate: false,
    reversalPending: false,
  });
  assert.deepEqual(await settleVerifiedOfferwallMePostback(parsed, settle), {
    duplicate: true,
    reversalPending: false,
  });
  assert.equal(creditCount, 1);
});

test("acknowledges successful credits and chargeback settlement outcomes", async () => {
  const parsed = parseOfferwallMePostback(postback(), secret);
  assert.deepEqual(
    await settleVerifiedOfferwallMePostback(parsed, async () => ({ success: true, rewarded: true })),
    { duplicate: false, reversalPending: false },
  );
  assert.deepEqual(
    await settleVerifiedOfferwallMePostback(
      { ...parsed, status: "reversal" },
      async () => ({ success: true, reversal_pending: true }),
    ),
    { duplicate: false, reversalPending: true },
  );
});

test("reports unknown users without crediting them", async () => {
  const parsed = parseOfferwallMePostback(postback(), secret);
  await assert.rejects(
    settleVerifiedOfferwallMePostback(parsed, async () => ({ success: false, error: "User not found" })),
    (error: unknown) => error instanceof OfferwallMeError && error.statusCode === 404,
  );
});

test("reports disabled integration and mismatched provider reward configuration", async () => {
  const parsed = parseOfferwallMePostback(postback(), secret);
  await assert.rejects(
    settleVerifiedOfferwallMePostback(parsed, async () => ({ success: false, error: "Offerwall.me disabled" })),
    (error: unknown) => error instanceof OfferwallMeError && error.statusCode === 503,
  );
  await assert.rejects(
    settleVerifiedOfferwallMePostback(parsed, async () => ({ success: false, error: "Provider reward value mismatch" })),
    (error: unknown) => error instanceof OfferwallMeError && error.statusCode === 400,
  );
});

test("surfaces database failures so the provider can retry", async () => {
  const parsed = parseOfferwallMePostback(postback(), secret);
  await assert.rejects(
    settleVerifiedOfferwallMePostback(parsed, async () => { throw new Error("database unavailable"); }),
    (error: unknown) => error instanceof OfferwallMeError && error.statusCode === 500,
  );
});

test("generates the documented short-lived HMAC identity URL", () => {
  const now = 1_800_000_000;
  const expiry = now + 3600;
  const url = new URL(createOfferwallMeSignedUrl("public-key", secret, userId, expiry, now));
  const message = `offerwall-user-v1\npublic-key\n${userId}\n${expiry}`;
  const expected = createHmac("sha256", secret).update(message, "utf8").digest("hex");
  assert.equal(url.origin, "https://offerwall.me");
  assert.equal(url.pathname, `/offerwall/public-key/${userId}`);
  assert.equal(url.searchParams.get("identityExpires"), String(expiry));
  assert.equal(url.searchParams.get("identitySignature"), expected);
  assert.throws(() => createOfferwallMeSignedUrl("public-key", secret, userId, now + 25 * 3600, now));
});

test("rounds FCX at the established four-decimal wallet precision", () => {
  assert.equal(calculateOfferwallMeFcxReward(0.123456, 1, 0.6, 0.001), 74.0736);
});
