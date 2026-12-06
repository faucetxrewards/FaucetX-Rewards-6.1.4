export type TelegramCampaignNotification = {
  notification_id: string;
  task_id: string;
  event_type: string;
  campaign_title: string;
  telegram_id: number | string | null;
  payload: Record<string, unknown>;
  attempts: number;
};

type WorkerDependencies = {
  claim: () => Promise<TelegramCampaignNotification[]>;
  deliver: (notification: TelegramCampaignNotification) => Promise<void>;
  complete: (
    notificationId: string,
    delivered: boolean,
    error?: string,
  ) => Promise<void>;
  logError: (message: string, context: Record<string, unknown>) => void;
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

export function telegramCampaignNotificationMessage(
  notification: TelegramCampaignNotification,
): { text: string; replyMarkup?: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } } {
  const title = escapeHtml(notification.campaign_title);
  if (notification.event_type === "budget_exhausted") {
    return {
      text: `<b>⏸️ Campaign paused — budget needed</b>\n\n<b>${title}</b>\n\n<i>Your campaign does not have enough reserved funds for another verified completion. Add funds to the campaign, then resume it manually.</i>`,
      replyMarkup: {
        inline_keyboard: [[{
          text: "💰 Add Funds",
          callback_data: `tcm:${notification.task_id}:fund`,
        }]],
      },
    };
  }
  if (notification.event_type === "daily_limit") {
    return {
      text: `<b>⏸️ Daily campaign limit reached</b>\n\n<b>${title}</b>\n\n<i>Delivery is paused for today and will resume after the next UTC daily reset unless you manually pause the campaign.</i>`,
    };
  }
  if (notification.event_type === "campaign_deleted") {
    const refunded = Number(notification.payload.refunded_usd ?? 0);
    if (!Number.isFinite(refunded) || refunded < 0) {
      throw new Error("Campaign refund notification amount is invalid.");
    }
    return {
      text: `<b>✅ Campaign deleted</b>\n\n<b>${title}</b>\n\n<b>Refunded to Advertising Balance:</b> $${refunded.toFixed(8)} USD`,
    };
  }
  throw new Error("Campaign notification type is unsupported.");
}

export async function processTelegramCampaignNotifications(
  dependencies: WorkerDependencies,
): Promise<{ claimed: number; delivered: number; retrying: number }> {
  const notifications = await dependencies.claim();
  let delivered = 0;
  let retrying = 0;

  for (const notification of notifications) {
    try {
      if (notification.telegram_id === null) {
        throw new Error("Advertiser Telegram destination is unavailable.");
      }
      await dependencies.deliver(notification);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown notification delivery error";
      dependencies.logError("Telegram campaign notification delivery failed", {
        notification_id: notification.notification_id,
        event_type: notification.event_type,
        attempts: notification.attempts,
        error: message.slice(0, 1000),
      });
      try {
        await dependencies.complete(notification.notification_id, false, message);
        retrying += 1;
      } catch (completionError) {
        dependencies.logError("Telegram campaign notification retry state could not be saved", {
          notification_id: notification.notification_id,
          error: completionError instanceof Error
            ? completionError.message.slice(0, 1000)
            : "Unknown completion error",
        });
      }
      continue;
    }

    try {
      await dependencies.complete(notification.notification_id, true);
      delivered += 1;
    } catch (error) {
      dependencies.logError("Delivered campaign notification could not be acknowledged", {
        notification_id: notification.notification_id,
        error: error instanceof Error ? error.message.slice(0, 1000) : "Unknown completion error",
      });
    }
  }
  return { claimed: notifications.length, delivered, retrying };
}
