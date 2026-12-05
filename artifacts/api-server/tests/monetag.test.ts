import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidMonetagSecret,
  isValuedMonetagRewardEvent,
  parseMonetagPostback,
} from "../src/lib/monetag-postback.ts";

function validParams(overrides: Record<string, string> = {}) {
  return {
    ymid: "3af9d15e-a50f-4d58-8edc-74bf1e5c25ec",
    zone_id: "9876543",
    sub_zone_id: "9876543",
    event_type: "impression",
    reward_event_type: "valued",
    telegram_id: "123456789",
    request_var: "9876543_visit_sponsored_task",
    estimated_price: "0.12",
    ...overrides,
  };
}

test("parses Monetag's valued Rewarded Popup GET postback fields", () => {
  const parsed = parseMonetagPostback(validParams());
  assert.deepEqual(parsed, {
    ymid: "3af9d15e-a50f-4d58-8edc-74bf1e5c25ec",
    zoneId: "9876543",
    subZoneId: "9876543",
    eventType: "impression",
    rewardEventType: "valued",
    telegramId: "123456789",
    requestVar: "9876543_visit_sponsored_task",
    taskPlacement: "visit_sponsored_task",
    estimatedPrice: 0.12,
  });
  assert.equal(isValuedMonetagRewardEvent(parsed?.rewardEventType ?? ""), true);
});

test("rejects incomplete or mismatched task placement parameters", () => {
  assert.equal(
    parseMonetagPostback(validParams({ request_var: "other" })),
    null,
  );
  assert.equal(parseMonetagPostback(validParams({ telegram_id: "0" })), null);
  assert.equal(parseMonetagPostback(validParams({ event_type: "unknown" })), null);
  assert.equal(
    parseMonetagPostback(validParams({ estimated_price: "-1" })),
    null,
  );
  assert.equal(parseMonetagPostback(validParams({ zone_id: "" })), null);
});

test("only valued Monetag reward events qualify", () => {
  assert.equal(isValuedMonetagRewardEvent("valued"), true);
  assert.equal(isValuedMonetagRewardEvent("non_valued"), false);
  assert.equal(isValuedMonetagRewardEvent(""), false);
});

test("validates Monetag Rewarded Popup request_var zone prefix", () => {
  assert.equal(
    parseMonetagPostback(validParams({ request_var: "visit_sponsored_task" })),
    null,
  );
  assert.equal(
    parseMonetagPostback(validParams({ request_var: "123_visit_sponsored_task" })),
    null,
  );
});

test("rejects invalid postback secrets", () => {
  assert.equal(
    isValidMonetagSecret("configured-test-secret", "configured-test-secret"),
    true,
  );
  assert.equal(
    isValidMonetagSecret("wrong-test-secret", "configured-test-secret"),
    false,
  );
  assert.equal(
    isValidMonetagSecret(undefined, "configured-test-secret"),
    false,
  );
});
