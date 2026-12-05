import { Router, type IRouter, type Request, type Response } from "express";
import { getAdminClient, verifyToken } from "../lib/supabaseAdmin.js";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();
const ADSGRAM_TASK_ID = "adsgram_task";

function getErrorStatus(error: unknown): number {
  if (
    error &&
    typeof error === "object" &&
    "statusCode" in error &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  ) {
    return error.statusCode;
  }
  return 500;
}

router.post("/complete-task", async (req: Request, res: Response) => {
  try {
    const user = await verifyToken(req.headers.authorization);
    if (req.body?.taskId !== ADSGRAM_TASK_ID) {
      res.status(400).json({ error: "Unsupported task ID" });
      return;
    }

    const admin = getAdminClient();
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("id,telegram_id,is_banned,risk_level")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (
      !profile ||
      profile.telegram_id === null ||
      profile.telegram_id === undefined ||
      profile.is_banned ||
      profile.risk_level === "restricted" ||
      profile.risk_level === "manual_review"
    ) {
      res.status(403).json({ error: "This account cannot report task activity" });
      return;
    }

    const periodDate = new Date().toISOString().slice(0, 10);
    const { data: inserted, error: insertError } = await admin
      .from("adsgram_task_completion_reports")
      .upsert(
        {
          user_id: user.id,
          task_key: ADSGRAM_TASK_ID,
          period_date: periodDate,
          source: "adsgram_browser_event",
        },
        {
          onConflict: "user_id,task_key,period_date",
          ignoreDuplicates: true,
        },
      )
      .select("id")
      .maybeSingle();
    if (insertError) throw insertError;

    res.setHeader("Cache-Control", "private, no-store");
    res.status(200).json({
      success: true,
      alreadyReported: !inserted,
      periodDate,
      status: "verification_pending",
      message: "Client-reported activity was recorded; no FCX reward was credited.",
    });
  } catch (error) {
    const statusCode = getErrorStatus(error);
    if (statusCode < 500) {
      res.status(statusCode).json({
        error: error instanceof Error ? error.message : "Unauthorized",
      });
      return;
    }
    logger.error("Adsgram task activity report failed");
    res.status(500).json({ error: "Unable to record task activity right now" });
  }
});

export default router;
