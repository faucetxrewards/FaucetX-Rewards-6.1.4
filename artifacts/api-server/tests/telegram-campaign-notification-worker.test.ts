import assert from "node:assert/strict";
import test from "node:test";
import {
  processTelegramCampaignNotifications,
  telegramCampaignNotificationMessage,
  type TelegramCampaignNotification,
} from "../src/lib/telegram-campaign-notification-worker.ts";

const notification: TelegramCampaignNotification = {
  notification_id: "notification-1",
  task_id: "01234567-89ab-cdef-0123-456789abcdef",
  event_type: "budget_exhausted",
  campaign_title: "<Campaign & title>",
  telegram_id: 12345,
  payload: {},
  attempts: 1,
};

test("budget exhaustion notification escapes text and binds Add Funds to its campaign", () => {
  const message = telegramCampaignNotificationMessage(notification);
  assert.match(message.text, /&lt;Campaign &amp; title&gt;/);
  assert.deepEqual(message.replyMarkup?.inline_keyboard[0]?.[0], {
    text: "💰 Add Funds",
    callback_data: `tcm:${notification.task_id}:fund`,
  });
});

test("notification delivery records success and retries failed sends", async () => {
  const completed: Array<[string, boolean, string?]> = [];
  const errors: string[] = [];
  const outcomes = [true, false];
  const result = await processTelegramCampaignNotifications({
    claim: async () => [
      notification,
      { ...notification, notification_id: "notification-2", event_type: "daily_limit" },
    ],
    deliver: async () => {
      if (!outcomes.shift()) throw new Error("Telegram is temporarily unavailable");
    },
    complete: async (id, delivered, error) => {
      completed.push([id, delivered, error]);
    },
    logError: (message) => errors.push(message),
  });

  assert.deepEqual(result, { claimed: 2, delivered: 1, retrying: 1 });
  assert.deepEqual(completed, [
    ["notification-1", true, undefined],
    ["notification-2", false, "Telegram is temporarily unavailable"],
  ]);
  assert.deepEqual(errors, ["Telegram campaign notification delivery failed"]);
});

test("missing Telegram destination is recorded as a retryable delivery failure", async () => {
  let failure: string | undefined;
  const result = await processTelegramCampaignNotifications({
    claim: async () => [{ ...notification, telegram_id: null }],
    deliver: async () => assert.fail("Delivery must not run without an advertiser destination"),
    complete: async (_id, delivered, error) => {
      assert.equal(delivered, false);
      failure = error;
    },
    logError: () => {},
  });

  assert.equal(result.retrying, 1);
  assert.equal(failure, "Advertiser Telegram destination is unavailable.");
});
