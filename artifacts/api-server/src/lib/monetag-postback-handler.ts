import {
  isValidMonetagSecret,
  isValuedMonetagRewardEvent,
  parseMonetagPostback,
} from "./monetag-postback.ts";

export interface MonetagDailyTaskRpcArguments {
  p_ymid: string;
  p_zone_id: string;
  p_sub_zone_id: string;
  p_event_type: string;
  p_reward_event_type: string;
  p_telegram_id: string;
  p_request_var: string;
  p_estimated_price: number;
}

export interface MonetagPostbackHttpResult {
  status: number;
  body: Record<string, unknown>;
}

type MonetagRpc = (
  args: MonetagDailyTaskRpcArguments,
) => Promise<{ data: unknown; error: unknown }>;

function errorStatus(code: string): number {
  switch (code) {
    case "unknown_ymid":
      return 404;
    case "expired":
      return 410;
    case "telegram_user_mismatch":
    case "account_unavailable":
      return 403;
    case "not_valued":
      return 422;
    case "task_unavailable":
      return 503;
    default:
      return 400;
  }
}

export async function processMonetagDailyTaskPostback(
  params: Record<string, unknown>,
  expectedSecret: string | undefined,
  rpc: MonetagRpc,
): Promise<MonetagPostbackHttpResult> {
  const suppliedSecret =
    typeof params["secret"] === "string" ? params["secret"].trim() : undefined;
  if (!isValidMonetagSecret(suppliedSecret, expectedSecret)) {
    return {
      status: 401,
      body: { success: false, error: "Invalid postback secret" },
    };
  }

  const postback = parseMonetagPostback(params);
  if (!postback) {
    return {
      status: 400,
      body: { success: false, error: "Invalid postback parameters" },
    };
  }
  if (!isValuedMonetagRewardEvent(postback.rewardEventType)) {
    return {
      status: 422,
      body: {
        success: false,
        code: "not_valued",
        error: "Monetag event is not eligible for a reward.",
      },
    };
  }

  const { data, error } = await rpc({
    p_ymid: postback.ymid,
    p_zone_id: postback.zoneId,
    p_sub_zone_id: postback.subZoneId,
    p_event_type: postback.eventType,
    p_reward_event_type: postback.rewardEventType,
    p_telegram_id: postback.telegramId,
    p_request_var: postback.taskPlacement,
    p_estimated_price: postback.estimatedPrice,
  });
  if (error) throw error;

  const outcome = data as Record<string, unknown> | null;
  if (!outcome || typeof outcome !== "object") {
    throw new Error("Monetag postback settlement returned an invalid response.");
  }
  if (outcome.success !== true) {
    const code =
      typeof outcome.code === "string" ? outcome.code : "invalid_postback";
    return {
      status: errorStatus(code),
      body: {
        success: false,
        code,
        error: "Monetag postback was not eligible.",
      },
    };
  }

  return {
    status: 200,
    body: {
      success: true,
      duplicate: outcome.duplicate === true,
    },
  };
}
