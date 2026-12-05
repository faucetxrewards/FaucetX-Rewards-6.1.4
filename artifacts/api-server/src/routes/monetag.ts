import { Router, type IRouter, type Request, type Response } from "express";
import { processMonetagDailyTaskPostback } from "../lib/monetag-postback-handler.js";
import { getAdminClient } from "../lib/supabaseAdmin.js";
import { logger } from "../lib/logger.js";

const router: IRouter = Router();

async function dailyTaskPostback(req: Request, res: Response): Promise<void> {
  try {
    const result = await processMonetagDailyTaskPostback(
      req.query,
      process.env["MONETAG_POSTBACK_SECRET"],
      async (args) => {
        const { data, error } = await getAdminClient().rpc(
          "record_monetag_daily_task_postback",
          args,
        );
        return { data, error };
      },
    );
    if (result.status >= 400) {
      logger.warn(
        { status: result.status, code: result.body["code"] },
        "Rejected Monetag daily task postback",
      );
    }
    res.status(result.status).json(result.body);
  } catch (error) {
    logger.error({ err: error }, "Monetag daily task postback failed");
    res
      .status(500)
      .json({ success: false, error: "Postback processing failed" });
  }
}

router.get("/monetag/postback", async (req: Request, res: Response) => {
  await dailyTaskPostback(req, res);
});

export default router;
