import { Router } from "express";
import { sendTelegramMessage } from "../lib/telegram-bot.js";

const router = Router();

const SUPABASE_URL = process.env["VITE_SUPABASE_URL"];
const SUPABASE_ANON_KEY = process.env["VITE_SUPABASE_ANON_KEY"];
const replyKeyboard = {
  keyboard: [["💰 Balance", "👥 Referral"]],
  resize_keyboard: true as const,
  is_persistent: true as const,
};

/**
 * POST /api/telegram/send
 * Sends a Telegram bot message to the currently authenticated user.
 * Body: { chat_id: number, text: string }
 * Requires Authorization: Bearer <supabase_access_token>
 */
router.post("/telegram/send", async (req, res) => {
  const authHeader = req.headers["authorization"] ?? "";
  const accessToken = authHeader.replace(/^Bearer\s+/i, "").trim();

  if (!accessToken) {
    res.status(401).json({ error: "Missing Authorization header" });
    return;
  }

  // Verify the token is valid by fetching the user from Supabase
  let telegramId: number | null = null;
  try {
    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: SUPABASE_ANON_KEY!,
      },
    });
    if (!userRes.ok) {
      res.status(401).json({ error: "Invalid or expired session" });
      return;
    }
    const userData = (await userRes.json()) as {
      user_metadata?: { telegram_id?: number };
    };
    telegramId = userData.user_metadata?.telegram_id ?? null;
  } catch {
    res.status(500).json({ error: "Failed to verify session" });
    return;
  }

  if (!telegramId) {
    res.status(400).json({ error: "No telegram_id on user session" });
    return;
  }

  const { text } = req.body as { text?: string };
  if (!text) {
    res.status(400).json({ error: "Missing text in body" });
    return;
  }

  const ok = await sendTelegramMessage(telegramId, text, { replyMarkup: replyKeyboard });
  res.json({ ok });
});

export default router;
