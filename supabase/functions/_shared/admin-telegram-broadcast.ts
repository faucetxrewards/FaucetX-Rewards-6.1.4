export type TelegramBroadcastButton = {
  text: string;
  url: string;
};

export type TelegramBroadcastDraft = {
  telegramHtml: string;
  textLength: number;
  inlineKeyboard: TelegramBroadcastButton[][];
};

export type TelegramSendResult =
  | { outcome: "sent" }
  | { outcome: "retry"; retryAfterSeconds: number; errorCode: string }
  | { outcome: "blocked"; errorCode: string }
  | { outcome: "failed"; errorCode: string; pauseBroadcast?: true };

export type AdminTelegramTestProfile = {
  telegram_id: number | null;
  telegram_bot_started_at: string | null;
  is_banned: boolean;
  wallet_status: string;
};

export type AdminTelegramTestEligibilityError = {
  status: number;
  code: string;
  message: string;
};

type JsonRecord = Record<string, unknown>;

export function getAdminTelegramTestEligibilityError(
  profile: AdminTelegramTestProfile | null,
  botTokenConfigured: boolean,
): AdminTelegramTestEligibilityError | null {
  if (!botTokenConfigured) {
    return {
      status: 503,
      code: "MISSING_BOT_TOKEN",
      message: "Telegram test delivery is not configured.",
    };
  }
  if (!profile) {
    return {
      status: 409,
      code: "TELEGRAM_PROFILE_NOT_FOUND",
      message: "Your administrator profile could not be found.",
    };
  }
  if (profile.telegram_id === null) {
    return {
      status: 409,
      code: "TELEGRAM_ACCOUNT_NOT_LINKED",
      message: "Link a Telegram account to this administrator profile before sending a test.",
    };
  }
  if (!Number.isSafeInteger(profile.telegram_id) || profile.telegram_id <= 0) {
    return {
      status: 409,
      code: "INVALID_CHAT_ID",
      message: "The linked Telegram account has an invalid chat ID.",
    };
  }
  if (profile.is_banned) {
    return {
      status: 403,
      code: "ADMIN_ACCOUNT_BANNED",
      message: "Banned accounts cannot receive administrator test messages.",
    };
  }
  if (profile.wallet_status !== "active") {
    return {
      status: 409,
      code: "ADMIN_WALLET_INACTIVE",
      message: "An active FaucetX wallet is required to receive an administrator test message.",
    };
  }
  if (!profile.telegram_bot_started_at) {
    return {
      status: 409,
      code: "BOT_NOT_STARTED",
      message: "Start the FaucetX Telegram bot before sending an administrator test message.",
    };
  }
  return null;
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function normalizeTelegramHttpUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function renderTextNode(node: unknown): { html: string; textLength: number } {
  if (!isRecord(node) || node.type !== "text" || typeof node.text !== "string") {
    throw new Error("Unsupported message content.");
  }
  if (node.text.includes("\u0000")) throw new Error("Message contains unsupported characters.");

  const content = escapeHtml(node.text);
  if (node.marks !== undefined && !Array.isArray(node.marks)) {
    throw new Error("Message formatting is invalid.");
  }
  const marks = Array.isArray(node.marks) ? node.marks : [];
  let html = content;
  let supported = new Set<string>();
  for (const mark of marks) {
    if (!isRecord(mark) || typeof mark.type !== "string") {
      throw new Error("Message formatting is invalid.");
    }
    if (!["bold", "italic", "underline", "link"].includes(mark.type)) {
      throw new Error("Message contains unsupported formatting.");
    }
    if (supported.has(mark.type)) continue;
    supported.add(mark.type);
    if (mark.type === "link") {
      const attrs = isRecord(mark.attrs) ? mark.attrs : {};
      const href = normalizeTelegramHttpUrl(attrs.href);
      if (!href) throw new Error("Links must use a valid HTTP or HTTPS address.");
      html = `<a href="${escapeHtml(href)}">${html}</a>`;
    } else {
      const tag = mark.type === "bold" ? "b" : mark.type === "italic" ? "i" : "u";
      html = `<${tag}>${html}</${tag}>`;
    }
  }
  return { html, textLength: node.text.length };
}

function renderInline(nodes: unknown[]): { html: string; textLength: number } {
  let html = "";
  let textLength = 0;
  for (const node of nodes) {
    if (!isRecord(node)) throw new Error("Message content is invalid.");
    if (node.type === "text") {
      const rendered = renderTextNode(node);
      html += rendered.html;
      textLength += rendered.textLength;
    } else if (node.type === "hardBreak") {
      html += "\n";
      textLength += 1;
    } else {
      throw new Error("Message contains unsupported content.");
    }
  }
  return { html, textLength };
}

export function renderTelegramMessage(document: unknown): { telegramHtml: string; textLength: number } {
  if (!isRecord(document) || document.type !== "doc" || !Array.isArray(document.content)) {
    throw new Error("Message document is invalid.");
  }
  if (JSON.stringify(document).length > 64_000) throw new Error("Message content is too large.");

  const paragraphs: string[] = [];
  let textLength = 0;
  for (const block of document.content) {
    if (!isRecord(block) || block.type !== "paragraph") {
      throw new Error("Only paragraphs and line breaks are supported.");
    }
    if (block.content !== undefined && !Array.isArray(block.content)) {
      throw new Error("Message paragraph content is invalid.");
    }
    const content = Array.isArray(block.content) ? block.content : [];
    const rendered = renderInline(content);
    paragraphs.push(rendered.html);
    textLength += rendered.textLength;
  }
  if (paragraphs.length > 1) textLength += (paragraphs.length - 1) * 2;
  const telegramHtml = paragraphs.join("\n\n").trim();
  const trimmedTextLength = telegramHtml ? textLength : 0;
  if (!telegramHtml) throw new Error("Enter a message before continuing.");
  if (trimmedTextLength > 4096) throw new Error("Telegram messages must be 4,096 characters or fewer.");
  return { telegramHtml, textLength: trimmedTextLength };
}

export function normalizeTelegramInlineKeyboard(value: unknown): TelegramBroadcastButton[][] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 8) {
    throw new Error("Inline keyboards may have at most 8 rows.");
  }
  const rows: TelegramBroadcastButton[][] = [];
  let totalButtons = 0;
  for (const row of value) {
    if (!Array.isArray(row) || row.length < 1 || row.length > 8) {
      throw new Error("Each inline keyboard row must contain 1–8 buttons.");
    }
    const normalized = row.map((button): TelegramBroadcastButton => {
      if (!isRecord(button) || typeof button.text !== "string") {
        throw new Error("Button configuration is invalid.");
      }
      const text = button.text.trim();
      const url = normalizeTelegramHttpUrl(button.url);
      if (!text || text.length > 64 || !url) {
        throw new Error("Button labels must be 1–64 characters and destinations must use HTTP or HTTPS.");
      }
      return { text, url };
    });
    totalButtons += normalized.length;
    rows.push(normalized);
  }
  if (totalButtons > 100) throw new Error("Inline keyboards may have at most 100 buttons.");
  return rows;
}

export function validateTelegramBroadcastDraft(
  editorContent: unknown,
  inlineKeyboard: unknown,
): TelegramBroadcastDraft {
  const rendered = renderTelegramMessage(editorContent);
  return {
    ...rendered,
    inlineKeyboard: normalizeTelegramInlineKeyboard(inlineKeyboard),
  };
}

export function classifyTelegramApiResult(status: number, value: unknown): TelegramSendResult {
  const payload = isRecord(value) ? value : null;
  if (status >= 200 && status < 300 && payload?.ok === true) return { outcome: "sent" };
  if (status >= 200 && status < 300 && payload?.ok !== false) {
    return { outcome: "failed", errorCode: "TELEGRAM_OUTCOME_UNKNOWN", pauseBroadcast: true };
  }

  const code = typeof payload?.error_code === "number" ? payload.error_code : status;
  const parameters = isRecord(payload?.parameters) ? payload.parameters : {};
  const description = typeof payload?.description === "string" ? payload.description.toLowerCase() : "";
  if (code === 429) {
    const retryAfter = Number(parameters.retry_after);
    return {
      outcome: "retry",
      retryAfterSeconds: Number.isFinite(retryAfter)
        ? Math.min(2_147_483_647, Math.max(1, Math.ceil(retryAfter)))
        : 1,
      errorCode: "TELEGRAM_RATE_LIMIT",
    };
  }
  if (status === 400 || code === 400) {
    if (/chat not found|chat_id is invalid|peer_id_invalid/.test(description)) {
      return { outcome: "blocked", errorCode: "TELEGRAM_CHAT_INACCESSIBLE" };
    }
    return {
      outcome: "failed",
      errorCode: "TELEGRAM_HTTP_400",
    };
  }
  if (status === 401 || code === 401) {
    return { outcome: "failed", errorCode: "TELEGRAM_HTTP_401", pauseBroadcast: true };
  }
  if (status === 404 || code === 404) {
    return { outcome: "failed", errorCode: "TELEGRAM_HTTP_404", pauseBroadcast: true };
  }
  if (status === 403 || code === 403) {
    return { outcome: "blocked", errorCode: "TELEGRAM_HTTP_403" };
  }
  if (status >= 500 || code >= 500) {
    return { outcome: "failed", errorCode: "TELEGRAM_SERVER_FAILURE", pauseBroadcast: true };
  }
  return { outcome: "failed", errorCode: "TELEGRAM_OUTCOME_UNKNOWN", pauseBroadcast: true };
}

export function classifyTelegramNetworkFailure(error?: unknown): TelegramSendResult {
  const name = isRecord(error) && typeof error.name === "string" ? error.name : "";
  return {
    outcome: "failed",
    errorCode: name === "TimeoutError" || name === "AbortError"
      ? "TELEGRAM_NETWORK_TIMEOUT"
      : "TELEGRAM_NETWORK_ERROR",
    pauseBroadcast: true,
  };
}
