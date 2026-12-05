import { Router, type IRouter, type Request, type Response } from "express";
import { getAdminClient, verifyToken } from "../lib/supabaseAdmin.js";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TARGETING_CONTEXT_SOURCE = "server_task_start";

function deviceType(userAgent: string): string | null {
  if (!userAgent.trim()) return null;
  if (/iPad|Tablet/i.test(userAgent)) return "tablet";
  if (/Mobi|Android|iPhone|iPod|Opera Mini|IEMobile/i.test(userAgent)) return "mobile";
  return "desktop";
}

router.post("/tasks/start", async (req: Request, res: Response) => {
  try {
    const user = await verifyToken(req.headers.authorization);
    const taskId = typeof req.body?.taskId === "string" ? req.body.taskId : "";
    if (!UUID_PATTERN.test(taskId)) {
      res.status(400).json({ error: "Invalid task ID" });
      return;
    }

    const rawCountry = req.get("x-vercel-ip-country")?.toUpperCase();
    const countryCode = rawCountry && /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : null;
    const userAgent = req.get("user-agent") ?? "";
    const detectedDeviceType = deviceType(userAgent);
    const admin = getAdminClient();
    const { data, error } = await admin.rpc("start_task_session_for_user", {
      p_user_id: user.id,
      p_task_id: taskId,
      p_country_code: countryCode,
      p_device_type: detectedDeviceType,
    });
    if (error) throw error;
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Task start returned an invalid response");
    }

    const result = data as Record<string, unknown>;
    const succeeded = result.success === true;
    let targetingContextRecorded = false;
    if (succeeded) {
      const sessionValue = result.session;
      if (!sessionValue || typeof sessionValue !== "object" || Array.isArray(sessionValue)) {
        throw new Error("Task start returned no session record");
      }
      const sessionId = (sessionValue as Record<string, unknown>).id;
      if (typeof sessionId !== "string" || !UUID_PATTERN.test(sessionId)) {
        throw new Error("Task start returned an invalid session ID");
      }
      const { data: session, error: sessionError } = await admin
        .from("task_sessions")
        .select("country_code,device_type,verification_data")
        .eq("id", sessionId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (sessionError || !session) {
        logger.error("Task targeting context could not be confirmed");
      } else if (
        session.country_code === countryCode &&
        session.device_type === detectedDeviceType
      ) {
        const verificationData =
          session.verification_data &&
          typeof session.verification_data === "object" &&
          !Array.isArray(session.verification_data)
            ? session.verification_data
            : {};
        const targetingContextRecordedAt = new Date().toISOString();
        const { data: markedSession, error: markerError } = await admin
          .from("task_sessions")
          .update({
            verification_data: {
              ...verificationData,
              targeting_context_source: TARGETING_CONTEXT_SOURCE,
              targeting_context_recorded_at: targetingContextRecordedAt,
            },
            updated_at: targetingContextRecordedAt,
          })
          .eq("id", sessionId)
          .eq("user_id", user.id)
          .select("id")
          .maybeSingle();
        if (markerError || !markedSession) {
          logger.error("Task targeting context could not be recorded");
        } else {
          targetingContextRecorded = true;
        }
      }
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.status(succeeded ? 200 : result.error_code === "unauthorized" ? 401 : 409).json({
      ...result,
      ...(succeeded ? { targetingContextRecorded } : {}),
      serverNow: new Date().toISOString(),
    });
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error
      && typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500) {
      res.status(error.statusCode).json({ error: error instanceof Error ? error.message : "Invalid request" });
      return;
    }
    logger.error("Task session start failed");
    res.status(500).json({ error: "Unable to start this task right now" });
  }
});

export default router;
