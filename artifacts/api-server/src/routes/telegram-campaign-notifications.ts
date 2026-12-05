import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { getAdminClient } from "../lib/supabaseAdmin.js";
import { logger } from "../lib/logger.js";
import { sendTelegramCampaignMessage } from "../lib/telegram-bot.js";
import {
  processTelegramCampaignNotifications,
  telegramCampaignNotificationMessage,
  type TelegramCampaignNotification,
} from "../lib/telegram-campaign-notification-worker.js";

const router = Router();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseNotification(value: unknown): TelegramCampaignNotification {
  if (!isRecord(value)) {
    throw new Error("Claimed campaign notification has an invalid shape.");
  }
  const row = value;
  if (
    typeof row.notification_id !== "string" ||
    typeof row.task_id !== "string" ||
    typeof row.event_type !== "string" ||
    typeof row.campaign_title !== "string" ||
    (typeof row.telegram_id !== "number" && typeof row.telegram_id !== "string" &&
      row.telegram_id !== null) ||
    !isRecord(row.payload) ||
    typeof row.attempts !== "number" || !Number.isInteger(row.attempts) ||
    row.attempts < 1
  ) {
    throw new Error("Claimed campaign notification has invalid fields.");
  }
  return {
    notification_id: row.notification_id,
    task_id: row.task_id,
    event_type: row.event_type,
    campaign_title: row.campaign_title,
    telegram_id: row.telegram_id,
    payload: row.payload,
    attempts: row.attempts,
  };
}

function hasValidCronAuthorization(authorization: string | undefined): boolean {
  const expected = process.env["CRON_SECRET"];
  if (!expected || !authorization?.startsWith("Bearer ")) return false;
  const provided = Buffer.from(authorization.slice(7));
  const expectedBytes = Buffer.from(expected);
  return provided.length === expectedBytes.length &&
    timingSafeEqual(provided, expectedBytes);
}

router.get("/internal/telegram-campaign-notifications", async (req, res) => {
  if (!process.env["CRON_SECRET"]) {
    logger.error("Campaign notification worker is not configured: CRON_SECRET is missing");
    res.status(503).json({ error: "Notification worker is not configured" });
    return;
  }
  if (!hasValidCronAuthorization(req.headers.authorization)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const admin = getAdminClient();
    const result = await processTelegramCampaignNotifications({
      claim: async () => {
        const { data, error } = await admin.rpc("claim_telegram_campaign_notifications", {
          p_limit: 5,
        });
        if (error || !Array.isArray(data)) {
          throw new Error(error?.message ?? "Unable to claim campaign notifications.");
        }
        return data.map(parseNotification);
      },
      deliver: async (notification) => {
        if (notification.telegram_id === null) {
          throw new Error("Advertiser Telegram destination is unavailable.");
        }
        const message = telegramCampaignNotificationMessage(notification);
        await sendTelegramCampaignMessage(
          notification.telegram_id,
          message.text,
          message.replyMarkup ? { replyMarkup: message.replyMarkup } : {},
        );
      },
      complete: async (notificationId, delivered, errorMessage) => {
        const { error } = await admin.rpc("complete_telegram_campaign_notification", {
          p_notification_id: notificationId,
          p_delivered: delivered,
          p_error: errorMessage ?? null,
        });
        if (error) throw new Error(error.message);
      },
      logError: (message, context) => logger.error(context, message),
    });
    res.json(result);
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : "Unknown worker error" },
      "Telegram campaign notification worker failed",
    );
    res.status(500).json({ error: "Unable to process campaign notifications" });
  }
});

export default router;
