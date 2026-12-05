import assert from "node:assert/strict";
import test from "node:test";
import {
  configureAds,
  showMonetagDailyTaskPopup,
} from "../src/lib/ads.ts";

test("daily Monetag task invokes the main-zone Rewarded Popup directly", async () => {
  let received: unknown;
  const fakeWindow = {
    show_9876543(options: unknown) {
      received = options;
      return Promise.resolve({ reward_event_type: "valued" });
    },
  };
  const fakeDocument = {
    getElementById() {
      return { remove() {} };
    },
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: fakeWindow,
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: fakeDocument,
  });

  try {
    configureAds({
      daily_monetag_task_enabled: true,
      monetag_zone_id: "9876543",
      monetag_sdk_url: "",
    });

    const result = showMonetagDailyTaskPopup("popup-session-id");

    assert.deepEqual(received, {
      type: "pop",
      ymid: "popup-session-id",
      requestVar: "visit_sponsored_task",
    });
    assert.deepEqual(await result, { reward_event_type: "valued" });
  } finally {
    configureAds({
      daily_monetag_task_enabled: false,
      monetag_zone_id: "",
      monetag_sdk_url: "",
    });
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  }
});
