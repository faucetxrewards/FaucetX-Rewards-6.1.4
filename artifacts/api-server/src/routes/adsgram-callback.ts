import { timingSafeEqual } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { getAdminClient } from "../lib/supabaseAdmin.js";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();
const TELEGRAM_ID_PATTERN = /^[1-9]\d{0,18}$/;
const MAX_POSTGRES_BIGINT = 9_223_372_036_854_775_807n;

function isAuthorizedCallback(req: Request): boolean {
  const expectedSecret = process.env["ADSGRAM_SECRET_TOKEN"];
  const receivedSecret = req.query["secret"];
  if (
    !expectedSecret ||
    typeof receivedSecret !== "string" ||
    receivedSecret.length === 0
  ) {
    return false;
  }

  const expected = Buffer.from(expectedSecret, "utf8");
  const received = Buffer.from(receivedSecret, "utf8");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

router.get("/adsgram/callback", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  if (!isAuthorizedCallback(req)) {
    res.status(403).json({ error: "Unauthorized" });
    return;
  }

  const telegramId = req.query["userid"];
  if (
    typeof telegramId !== "string" ||
    !TELEGRAM_ID_PATTERN.test(telegramId) ||
    BigInt(telegramId) > MAX_POSTGRES_BIGINT
  ) {
    res.status(400).type("text/plain").send("Invalid userid");
    return;
  }

  try {
    const { data, error } = await getAdminClient().rpc(
      "credit_adsgram_s2s_reward",
      { p_telegram_id: telegramId },
    );
    if (error) {
      logger.error(
        { code: error.code },
        "Adsgram S2S reward settlement RPC failed",
      );
      res.status(500).type("text/plain").send("Settlement failed");
      return;
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      logger.error("Adsgram S2S reward settlement returned an invalid response");
      res.status(500).type("text/plain").send("Settlement failed");
      return;
    }
    const result = data as Record<string, unknown>;
    if (result.success !== true && result.code !== "already_credited") {
      logger.warn(
        { code: typeof result.code === "string" ? result.code : "unknown" },
        "Adsgram S2S callback was acknowledged without a reward",
      );
    }

    res.status(200).type("text/plain").send("OK");
  } catch {
    logger.error("Adsgram S2S callback processing failed");
    res.status(500).type("text/plain").send("Settlement failed");
  }
});

export default router;
