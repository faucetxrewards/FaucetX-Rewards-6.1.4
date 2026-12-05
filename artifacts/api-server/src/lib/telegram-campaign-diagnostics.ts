import { randomUUID } from "node:crypto";

export type TelegramCampaignDiagnostic = {
  stage: string;
  action: string;
  functionName?: string;
  requestId: string;
  httpStatus?: number;
  error: string;
  functionErrorCode?: string;
  databaseErrorCode?: string;
  databaseErrorMessage?: string;
  telegramDescription?: string;
  responseBody?: string;
};

export class TelegramCampaignDiagnosticError extends Error {
  readonly diagnostic: TelegramCampaignDiagnostic;

  constructor(diagnostic: TelegramCampaignDiagnostic, options?: ErrorOptions) {
    super(diagnostic.error, options);
    this.name = "TelegramCampaignDiagnosticError";
    this.diagnostic = diagnostic;
  }
}

export function newTelegramCampaignRequestId(): string {
  return randomUUID();
}

export async function makeTelegramCampaignDiagnosticError(
  error: unknown,
  context: Omit<TelegramCampaignDiagnostic, "error" | "httpStatus" | "functionErrorCode" |
    "databaseErrorCode" | "databaseErrorMessage" | "telegramDescription" | "responseBody">,
): Promise<TelegramCampaignDiagnosticError> {
  const diagnostic = await telegramCampaignDiagnostic(error, context);
  return new TelegramCampaignDiagnosticError(diagnostic, {
    cause: error instanceof Error ? error : undefined,
  });
}

export async function telegramCampaignDiagnostic(
  error: unknown,
  context: Omit<TelegramCampaignDiagnostic, "error" | "httpStatus" | "functionErrorCode" |
    "databaseErrorCode" | "databaseErrorMessage" | "telegramDescription" | "responseBody">,
): Promise<TelegramCampaignDiagnostic> {
  if (error instanceof TelegramCampaignDiagnosticError) {
    return {
      ...error.diagnostic,
      requestId: context.requestId,
    };
  }

  const record = asRecord(error);
  const functionContext = record?.["context"];
  const response = functionContext instanceof Response ? functionContext : null;
  const status = numeric(record?.["status"]) ?? (response ? response.status : undefined);
  const directMessage = safeText(
    error instanceof Error ? error.message : record?.["message"],
  ) ?? "Unknown error";
  const directCode = safeText(record?.["code"]);
  const isDatabaseErrorCode = directCode !== undefined && /^[0-9A-Z]{5}$/.test(directCode);
  const databaseMessage = safeText(record?.["database_message"] ?? record?.["databaseMessage"]);
  const telegramDescription = safeText(record?.["telegram_description"] ?? record?.["telegramDescription"]);
  let responseBody: string | undefined;
  let responseError: string | undefined;
  let responseCode: string | undefined;
  let databaseCode: string | undefined;
  let responseDatabaseMessage: string | undefined;
  let responseTelegramDescription: string | undefined;

  if (response) {
    const body = await response.clone().json().catch(() => null);
    if (isRecord(body)) {
      responseError = safeText(body["error"]);
      responseCode = safeText(body["code"]);
      databaseCode = safeText(body["database_code"]);
      responseDatabaseMessage = safeText(body["database_message"]);
      responseTelegramDescription = safeText(body["telegram_description"]);
      responseBody = safeText(JSON.stringify({
        ...(body["error"] !== undefined ? { error: body["error"] } : {}),
        ...(body["code"] !== undefined ? { code: body["code"] } : {}),
        ...(body["database_code"] !== undefined ? { database_code: body["database_code"] } : {}),
        ...(body["database_message"] !== undefined ? { database_message: body["database_message"] } : {}),
        ...(body["telegram_description"] !== undefined ? { telegram_description: body["telegram_description"] } : {}),
        ...(body["stage"] !== undefined ? { stage: body["stage"] } : {}),
        ...(body["action"] !== undefined ? { action: body["action"] } : {}),
      }));
    }
  }

  const functionErrorCode = responseCode ?? (isDatabaseErrorCode ? undefined : directCode);
  const databaseErrorCode = databaseCode ?? (isDatabaseErrorCode ? directCode : undefined);
  const databaseErrorMessage = responseDatabaseMessage ?? databaseMessage ??
    (isDatabaseErrorCode ? directMessage : undefined);

  return {
    ...context,
    ...(status !== undefined ? { httpStatus: status } : {}),
    error: responseError ?? directMessage ?? "Unknown error",
    ...(functionErrorCode ? { functionErrorCode } : {}),
    ...(databaseErrorCode ? { databaseErrorCode } : {}),
    ...(databaseErrorMessage ? { databaseErrorMessage } : {}),
    ...(responseTelegramDescription ?? telegramDescription
      ? { telegramDescription: responseTelegramDescription ?? telegramDescription }
      : {}),
    ...(responseBody ? { responseBody } : {}),
  };
}

export function formatTelegramCampaignDiagnostic(
  diagnostic: TelegramCampaignDiagnostic,
): string {
  const lines = [
    "⚠️ <b>CHANNEL CAMPAIGN DEBUG ERROR</b>",
    "",
    `<b>Stage:</b> ${escapeHtml(diagnostic.stage)}`,
    `<b>Action:</b> <code>${escapeHtml(diagnostic.action)}</code>`,
    ...(diagnostic.functionName ? [`<b>Function:</b> <code>${escapeHtml(diagnostic.functionName)}</code>`] : []),
    `<b>HTTP Status:</b> ${diagnostic.httpStatus ?? "Unavailable"}`,
    `<b>Error:</b> ${escapeHtml(diagnostic.error)}`,
    ...(diagnostic.functionErrorCode ? [`<b>Function Error Code:</b> <code>${escapeHtml(diagnostic.functionErrorCode)}</code>`] : []),
    ...(diagnostic.databaseErrorCode ? [`<b>Database Error Code:</b> <code>${escapeHtml(diagnostic.databaseErrorCode)}</code>`] : []),
    ...(diagnostic.databaseErrorMessage ? [`<b>Database Error:</b> ${escapeHtml(diagnostic.databaseErrorMessage)}`] : []),
    ...(diagnostic.telegramDescription ? [`<b>Telegram API:</b> ${escapeHtml(diagnostic.telegramDescription)}`] : []),
    ...(diagnostic.responseBody ? [`<b>Response Body:</b> <code>${escapeHtml(diagnostic.responseBody)}</code>`] : []),
    `<b>Request ID:</b> <code>${escapeHtml(diagnostic.requestId)}</code>`,
  ];
  return lines.join("\n").slice(0, 3900);
}

export function telegramCampaignFailureMessage(
  diagnostic: TelegramCampaignDiagnostic,
  verifiedAdministrator: boolean,
): string {
  return verifiedAdministrator
    ? formatTelegramCampaignDiagnostic(diagnostic)
    : "<b>⚠️ Campaign setup unavailable</b>\n\n<i>Your campaign was not confirmed. Your saved progress may still be available; please try again.</i>";
}

export function safeTelegramCampaignDiagnosticLog(
  diagnostic: TelegramCampaignDiagnostic,
): Record<string, string | number> {
  return {
    request_id: diagnostic.requestId,
    stage: diagnostic.stage,
    action: diagnostic.action,
    function_name: diagnostic.functionName ?? "not_invoked",
    http_status: diagnostic.httpStatus ?? 0,
    error: safeText(diagnostic.error) ?? "Unknown error",
    ...(diagnostic.functionErrorCode ? { function_error_code: diagnostic.functionErrorCode } : {}),
    ...(diagnostic.databaseErrorCode ? { database_error_code: diagnostic.databaseErrorCode } : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function numeric(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function safeText(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  let result = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim();
  for (const secret of [
    process.env["FAUCETX_INTERNAL_SERVICE_SECRET"],
    process.env["SUPABASE_SERVICE_ROLE_KEY"],
    process.env["TELEGRAM_BOT_TOKEN"],
  ]) {
    if (secret) result = result.split(secret).join("[REDACTED]");
  }
  result = result
    .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED TOKEN]")
    .replace(/((?:secret|token|password|api[_-]?key)\s*[=:]\s*)[^,\s;]+/gi, "$1[REDACTED]");
  return result.slice(0, 600);
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
