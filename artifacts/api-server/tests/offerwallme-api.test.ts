import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateEstimatedOfferwallMeReward,
  checkOfferwallMeCountryEligibility,
  createOfferwallMeTaskSessionAfterEligibility,
  createOfferwallMeLaunchTicket,
  evaluateOfferwallMeTaskStart,
  isOfferwallMeDeviceEligible,
  offerwallMeProviderFailureCode,
  OFFERWALLME_API_ENDPOINTS,
  parseOfferwallMeApiList,
  readOfferwallMeLaunchTicket,
} from "../src/lib/offerwallme-api.ts";

const userId = "8cb4e885-b47e-4cbb-9000-09d0903fdc2a";

test("routes each provider category to its documented API endpoint", () => {
  assert.deepEqual(OFFERWALLME_API_ENDPOINTS, {
    offers: "offerapi.php",
    ptc: "api.php",
    shortlinks: "slapi.php",
    tasks: "taskapi.php",
  });
});

test("normalizes documented Offerwall.me offer and shortlink list shapes", () => {
  const offers = parseOfferwallMeApiList({
    status: 200,
    data: [{
      id: "offer-1",
      title: "Install and register",
      name: "Offer name",
      description: "Complete advertiser requirements.",
      provider: "offerwall",
      image: "https://cdn.example.com/offer.png",
      reward: "120.0000",
      devices: ["Android"],
      countries: ["US"],
      url: "https://offerwall.me/offerstart.php?token=private",
      payout: "0.120000",
    }],
  }, "offers");
  assert.equal(offers.length, 1);
  assert.equal(offers[0].title, "Install and register");
  assert.equal(offers[0].provider, "offerwall");
  assert.equal(offers[0].image, "https://cdn.example.com/offer.png");
  assert.equal(offers[0].rewardUnits, 120);
  assert.equal(offers[0].rewardAmount, "120.0000");
  assert.equal(offers[0].startUrl, "https://offerwall.me/offerstart.php?token=private");

  const shortlinks = parseOfferwallMeApiList({
    status: 200,
    data: [{
      id: "shortlink-1",
      name: "Shortlink campaign",
      shortlink: "short.example",
      remaining_views: 3,
      reward: 5,
      countries: ["US", "GB"],
      url: "https://offerwall.me/start.php?token=private",
    }],
  }, "shortlinks");
  assert.equal(shortlinks[0].title, "Shortlink campaign");
  assert.equal(shortlinks[0].rewardUnits, 5);
  assert.equal(shortlinks[0].rewardAmount, "5");
});

test("rejects malformed list envelopes and item IDs", () => {
  assert.throws(() => parseOfferwallMeApiList({ status: 500, data: [] }, "ptc"));
  assert.throws(() => parseOfferwallMeApiList({ status: 200, data: {} }, "tasks"));
  assert.throws(() => parseOfferwallMeApiList({ status: 200, data: [{ name: "No ID" }] }, "offers"));
});

test("validates empty PTC and task feeds without inventing offers", () => {
  assert.deepEqual(parseOfferwallMeApiList({ status: 200, data: [] }, "ptc"), []);
  assert.deepEqual(parseOfferwallMeApiList({ status: 200, data: [] }, "tasks"), []);

  const [task] = parseOfferwallMeApiList({
    status: 200,
    data: [{
      id: "task-1",
      name: "Follow the instructions",
      instructions: "Submit the requested confirmation.",
      reward: "25",
      status: "pending",
    }],
  }, "tasks");
  assert.equal(task.title, "Follow the instructions");
  assert.equal(task.description, "Submit the requested confirmation.");
  assert.equal(task.rewardUnits, 25);
  assert.equal(task.rewardAmount, "25");
  assert.equal(task.status, "pending");
  assert.equal(task.countriesProvided, false);
});

test("allows explicit NG and ALL country targets and normalizes provider values", () => {
  const [task] = parseOfferwallMeApiList({
    status: 200,
    data: [{ id: "task-ng", title: "Nigeria task", countries: [" ng "], devices: ["Android"] }],
  }, "tasks");
  assert.deepEqual(task.countries, ["NG"]);
  assert.equal(checkOfferwallMeCountryEligibility(task.countries, "NG", false, true), "explicitly_eligible");
  assert.equal(checkOfferwallMeCountryEligibility(["ALL"], "NG", false, true), "explicitly_eligible");
  assert.equal(evaluateOfferwallMeTaskStart(task, "NG", "Mozilla/5.0 (Linux; Android 14)", false), "eligible");
  assert.equal(isOfferwallMeDeviceEligible(task.devices, "Mozilla/5.0 (Linux; Android 14)"), true);
});

test("rejects explicit unsupported countries and devices", () => {
  assert.equal(checkOfferwallMeCountryEligibility(["US", "GB"], "NG", true, true), "unsupported");
  assert.equal(
    evaluateOfferwallMeTaskStart(
      { countries: ["US"], countriesProvided: true, devices: ["Android"] },
      "NG",
      "Mozilla/5.0 (Linux; Android 14)",
      true,
    ),
    "country_not_supported",
  );
  assert.equal(
    evaluateOfferwallMeTaskStart(
      { countries: ["NG"], countriesProvided: true, devices: ["Android"] },
      "NG",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      true,
    ),
    "device_not_supported",
  );
  assert.equal(isOfferwallMeDeviceEligible(["iOS"], "Mozilla/5.0 (Linux; Android 14)"), false);
});

test("does not interpret missing country metadata as an unrestricted campaign", () => {
  assert.equal(checkOfferwallMeCountryEligibility([], "NG", false, true), "unknown");
  assert.equal(checkOfferwallMeCountryEligibility([], "NG", true, true), "provider_filtered");
  assert.equal(checkOfferwallMeCountryEligibility([], "NG", true, false), "unknown");
  const [emptyTargeting] = parseOfferwallMeApiList({
    status: 200,
    data: [{ id: "empty-targeting", countries: [] }],
  }, "tasks");
  assert.equal(emptyTargeting.countriesProvided, true);
  assert.equal(evaluateOfferwallMeTaskStart(null, "NG", "Android", true), "task_unavailable");
  assert.equal(
    evaluateOfferwallMeTaskStart(
      { countries: [], countriesProvided: false, devices: [] },
      "NG",
      "Android",
      true,
    ),
    "invalid_task_configuration",
  );
});

test("distinguishes provider timeouts from other provider API failures", () => {
  assert.equal(offerwallMeProviderFailureCode(504), "provider_timeout");
  assert.equal(offerwallMeProviderFailureCode(408), "provider_timeout");
  assert.equal(offerwallMeProviderFailureCode(500), "provider_api_failure");
  assert.equal(offerwallMeProviderFailureCode(403), "provider_api_failure");
});

test("creates a task session only after country and device authorization", async () => {
  let insertedSessions = 0;
  const insertSession = async () => {
    insertedSessions += 1;
    return { id: "session-1" };
  };
  const rejected = await createOfferwallMeTaskSessionAfterEligibility(
    { countries: ["US"], countriesProvided: true, devices: ["Android"] },
    "NG",
    "Mozilla/5.0 (Linux; Android 14)",
    true,
    insertSession,
  );
  assert.deepEqual(rejected, { eligible: false, reason: "country_not_supported" });
  assert.equal(insertedSessions, 0);

  const started = await createOfferwallMeTaskSessionAfterEligibility(
    { countries: ["ALL"], countriesProvided: true, devices: ["Android"] },
    "NG",
    "Mozilla/5.0 (Linux; Android 14)",
    false,
    insertSession,
  );
  assert.deepEqual(started, { eligible: true, value: { id: "session-1" } });
  assert.equal(insertedSessions, 1);
});

test("does not turn unsafe or unsupported provider links into start links", () => {
  const [item] = parseOfferwallMeApiList({
    status: 200,
    data: [{
      id: "ad-1",
      name: "PTC ad",
      reward: 2,
      url: "https://attacker.example/steal",
    }],
  }, "ptc");
  assert.equal(item.startUrl, null);
});

test("accepts only HTTPS offer images and uses available provider timestamps", () => {
  const [item] = parseOfferwallMeApiList({
    status: 200,
    data: [{
      id: "offer-image-1",
      name: "Offer",
      image: "javascript:alert(1)",
      created_at: "2026-10-16T10:00:00Z",
      url: "https://offerwall.me/start.php?token=private",
    }],
  }, "offers");
  assert.equal(item.image, null);
  assert.equal(item.createdAt, "2026-10-16T10:00:00.000Z");
});

test("seals provider launch URLs into short-lived opaque tickets", () => {
  const secret = "test-private-secret";
  const url = "https://offerwall.me/start.php?token=private-api-token";
  const ticket = createOfferwallMeLaunchTicket(userId, url, secret, 1_800_000_000);
  assert.equal(ticket.includes("private-api-token"), false);
  assert.deepEqual(readOfferwallMeLaunchTicket(ticket, secret, 1_800_000_001), {
    userId,
    url,
    expiresAt: 1_800_000_300,
  });
  assert.throws(() => readOfferwallMeLaunchTicket(ticket, secret, 1_800_000_301));
  const tampered = `${ticket.slice(0, 30)}${ticket[30] === 'A' ? 'B' : 'A'}${ticket.slice(31)}`;
  assert.throws(() => readOfferwallMeLaunchTicket(tampered, secret, 1_800_000_001));
});

test("calculates a display-only reward estimate from provider settings", () => {
  assert.equal(calculateEstimatedOfferwallMeReward(0.5, 1, 0.6, 0.001), 300);
  assert.equal(calculateEstimatedOfferwallMeReward(null, 1, 0.6, 0.001), null);
  assert.equal(calculateEstimatedOfferwallMeReward(0.5, 1, 0.6, 0), null);
});
