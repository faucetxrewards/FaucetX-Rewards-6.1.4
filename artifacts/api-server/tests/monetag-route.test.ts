import assert from "node:assert/strict";
import test from "node:test";
import {
  processMonetagDailyTaskPostback,
  type MonetagDailyTaskRpcArguments,
} from "../src/lib/monetag-postback-handler.ts";

const SECRET = "monetag-route-test-secret";
const VALID_CALLBACK = {
  secret: SECRET,
  ymid: "3af9d15e-a50f-4d58-8edc-74bf1e5c25ec",
  zone_id: "9876543",
  sub_zone_id: "9876543",
  event_type: "impression",
  reward_event_type: "valued",
  telegram_id: "123456789",
  request_var: "9876543_visit_sponsored_task",
  estimated_price: "0.12",
};

test("Monetag Daily Task postback validates and maps Monetag callbacks", async (t) => {
  const rpcCalls: MonetagDailyTaskRpcArguments[] = [];
  let rpcOutcome: Record<string, unknown> = {
    success: true,
    duplicate: false,
    status: "VERIFIED",
  };
  const rpc = async (args: MonetagDailyTaskRpcArguments) => {
    rpcCalls.push(args);
    return { data: rpcOutcome, error: null };
  };

  await t.test("rejects an incorrect secret without exposing it", async () => {
    const invalidSecret = "incorrect-secret";
    const result = await processMonetagDailyTaskPostback(
      { ...VALID_CALLBACK, secret: invalidSecret },
      SECRET,
      rpc,
    );
    assert.equal(result.status, 401);
    assert.equal(JSON.stringify(result.body).includes(invalidSecret), false);
    assert.equal(rpcCalls.length, 0);
  });

  await t.test("rejects missing Monetag macros with HTTP 400", async () => {
    const result = await processMonetagDailyTaskPostback(
      { secret: SECRET, ymid: VALID_CALLBACK.ymid },
      SECRET,
      rpc,
    );
    assert.equal(result.status, 400);
    assert.equal(rpcCalls.length, 0);
  });

  await t.test("rejects non-valued callbacks without calling settlement", async () => {
    const result = await processMonetagDailyTaskPostback(
      { ...VALID_CALLBACK, reward_event_type: "non_valued" },
      SECRET,
      rpc,
    );
    assert.equal(result.status, 422);
    assert.equal(rpcCalls.length, 0);
  });

  await t.test("maps a valued callback to the dedicated RPC", async () => {
    const result = await processMonetagDailyTaskPostback(
      VALID_CALLBACK,
      SECRET,
      rpc,
    );
    assert.equal(result.status, 200);
    assert.deepEqual(rpcCalls[0], {
      p_ymid: VALID_CALLBACK.ymid,
      p_zone_id: VALID_CALLBACK.zone_id,
      p_sub_zone_id: VALID_CALLBACK.sub_zone_id,
      p_event_type: VALID_CALLBACK.event_type,
      p_reward_event_type: VALID_CALLBACK.reward_event_type,
      p_telegram_id: VALID_CALLBACK.telegram_id,
      p_request_var: "visit_sponsored_task",
      p_estimated_price: 0.12,
    });
  });

  await t.test("returns safe database rejections", async () => {
    const cases = [
      ["unknown_ymid", 404],
      ["telegram_user_mismatch", 403],
      ["invalid_postback", 400],
    ] as const;
    for (const [code, status] of cases) {
      rpcOutcome = { success: false, code };
      const result = await processMonetagDailyTaskPostback(
        VALID_CALLBACK,
        SECRET,
        rpc,
      );
      assert.equal(result.status, status);
      assert.equal(result.body["code"], code);
    }
  });

  await t.test("validates Monetag's zone prefix before RPC placement mapping", async () => {
    rpcOutcome = { success: false, code: "invalid_postback" };
    const callback = {
      ...VALID_CALLBACK,
      zone_id: "7654321",
      request_var: "7654321_visit_sponsored_task",
    };
    const result = await processMonetagDailyTaskPostback(
      callback,
      SECRET,
      rpc,
    );
    assert.equal(result.status, 400);
    assert.equal(rpcCalls.at(-1)?.["p_zone_id"], "7654321");
    assert.equal(
      rpcCalls.at(-1)?.["p_request_var"],
      "visit_sponsored_task",
    );
  });

  await t.test("acknowledges duplicate Monetag retries idempotently", async () => {
    rpcOutcome = { success: true, duplicate: true, status: "VERIFIED" };
    const first = await processMonetagDailyTaskPostback(
      VALID_CALLBACK,
      SECRET,
      rpc,
    );
    const retry = await processMonetagDailyTaskPostback(
      VALID_CALLBACK,
      SECRET,
      rpc,
    );
    assert.equal(first.status, 200);
    assert.equal(retry.status, 200);
    assert.equal(retry.body["duplicate"], true);
  });
});
