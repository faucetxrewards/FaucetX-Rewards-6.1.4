type JsonRecord = Record<string, unknown>;

type Callback = {
  id: string;
  from: { id: number };
  data?: string;
  message?: { chat: { id: number; type: string } };
};

type CallbackDependencies<TLink> = {
  identity: (telegramId: number) => Promise<TLink | null>;
  manage: (
    linked: TLink,
    telegramId: number,
    taskId: string,
    action: string,
    requestKey: string,
    amountUsd?: number | null,
    changes?: JsonRecord,
  ) => Promise<JsonRecord>;
  sendMessage: (
    chatId: number | string,
    text: string,
    options?: { replyMarkup?: { inline_keyboard: Array<Array<JsonRecord>> } },
  ) => Promise<unknown>;
  refresh: (
    chatId: number,
    telegramId: number,
    taskId: string,
    linked: TLink,
  ) => Promise<void>;
  cancelAction: (
    linked: TLink,
    telegramId: number,
    requestId: string,
  ) => Promise<void>;
};

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

export async function handleTelegramAdvertiserCampaignCallback<TLink>(
  callback: Callback,
  dependencies: CallbackDependencies<TLink>,
): Promise<boolean> {
  const data = callback.data ?? "";
  if (!data.startsWith("tcm:")) return false;
  const chat = callback.message?.chat;
  if (!chat || chat.type !== "private" || chat.id !== callback.from.id) return true;
  const [, encodedTaskId, action, fieldOrRequestId] = data.split(":");
  let taskId = "";
  try {
    taskId = decodeURIComponent(encodedTaskId ?? "");
  } catch {
    taskId = "";
  }
  if (!/^[0-9a-f-]{36}$/i.test(taskId)) {
    await dependencies.sendMessage(chat.id, "<b>⚠️ Campaign action unavailable</b>\n\n<i>This campaign button is invalid or has expired.</i>");
    return true;
  }
  const linked = await dependencies.identity(callback.from.id);
  if (!linked) {
    await dependencies.sendMessage(chat.id, "<b>🔗 Link your account</b>\n\n<i>Connect your Telegram account to an active FaucetX advertiser account before managing campaigns.</i>");
    return true;
  }

  if (action === "toggle") {
    const result = await dependencies.manage(
      linked, callback.from.id, taskId, "toggle", callback.id,
    );
    if (result.success !== true && result.add_funds === true) {
      await dependencies.sendMessage(
        chat.id,
        "<b>💸 More campaign funds are needed</b>\n\n<i>This campaign cannot resume until its Advertising Balance has been transferred to the campaign.</i>",
        { replyMarkup: { inline_keyboard: [[{ text: "💰 Add Funds", callback_data: `tcm:${taskId}:fund` }]] } },
      );
      return true;
    }
    const status = result.status === "active" ? "resumed" : result.status === "paused" ? "paused" : "unchanged";
    await dependencies.sendMessage(chat.id, `<b>⏯ Campaign ${status}</b>\n\n<i>${escapeHtml(String(result.reason ?? result.pause_reason ?? ""))}</i>`);
    await dependencies.refresh(chat.id, callback.from.id, taskId, linked);
    return true;
  }

  if (action === "fund") {
    const result = await dependencies.manage(
      linked, callback.from.id, taskId, "fund_prompt", callback.id,
    );
    if (result.success !== true || result.status !== "awaiting_amount") {
      await dependencies.sendMessage(chat.id, "<b>⚠️ Funding unavailable</b>\n\n<i>This campaign cannot be funded in its current state.</i>");
      return true;
    }
    await dependencies.sendMessage(
      chat.id,
      `<b>💰 Add campaign funds</b>\n\n<b>Campaign balance:</b> $${escapeHtml(result.campaign_balance_usd)} USD\n<b>Available Advertising Balance:</b> $${escapeHtml(result.advertising_balance_usd)} USD\n\n<i>Enter the amount to transfer, with up to eight decimal places. This transfer is taken only from your Advertising Balance.</i>`,
      { replyMarkup: { inline_keyboard: [[{ text: "Cancel", callback_data: `tcm:${taskId}:cancel:${result.request_id}` }]] } },
    );
    return true;
  }

  if (action === "edit" && !fieldOrRequestId) {
    const fields = [
      ["CPC", "cpc"], ["Daily limit", "daily_budget"],
      ["Title", "title"], ["Description", "description"],
      ["Instructions", "instructions"], ["End date", "end_date"],
    ];
    await dependencies.sendMessage(chat.id, "<b>✏️ Edit live campaign</b>\n\n<i>Choose a setting to update. Valid changes apply immediately to future eligible completions.</i>", {
      replyMarkup: {
        inline_keyboard: [
          fields.slice(0, 2).map(([label, value]) => ({ text: label!, callback_data: `tcm:${taskId}:edit:${value}` })),
          fields.slice(2, 4).map(([label, value]) => ({ text: label!, callback_data: `tcm:${taskId}:edit:${value}` })),
          fields.slice(4, 6).map(([label, value]) => ({ text: label!, callback_data: `tcm:${taskId}:edit:${value}` })),
        ],
      },
    });
    return true;
  }

  if (action === "edit" && fieldOrRequestId) {
    const promptsByField: Record<string, string> = {
      cpc: "Enter the new advertiser CPC in USD (up to five decimal places).",
      daily_budget: "Enter a new daily spending limit in USD, or “none” for no daily limit.",
      title: "Enter a new campaign title (3–80 characters).",
      description: "Enter a new campaign description (10–300 characters).",
      instructions: "Enter new participant instructions (3–1,000 characters).",
      end_date: "Enter a new end date as YYYY-MM-DD, or “none” for no end date.",
    };
    if (!Object.hasOwn(promptsByField, fieldOrRequestId)) {
      await dependencies.sendMessage(chat.id, "<b>⚠️ Unsupported edit</b>\n\n<i>Choose a setting from the latest campaign edit menu.</i>");
      return true;
    }
    const result = await dependencies.manage(
      linked, callback.from.id, taskId, "edit_prompt", callback.id, null,
      { field: fieldOrRequestId },
    );
    if (result.success !== true || result.status !== "awaiting_value" ||
        typeof result.request_id !== "string") {
      await dependencies.sendMessage(chat.id, "<b>⚠️ Edit unavailable</b>\n\n<i>This campaign cannot be edited in its current state.</i>");
      return true;
    }
    await dependencies.sendMessage(
      chat.id,
      `<b>✏️ Edit campaign</b>\n\n<i>${escapeHtml(promptsByField[fieldOrRequestId]!)}</i>\n\nSend /cancel to abandon this edit.`,
    );
    return true;
  }

  if (action === "delete") {
    await dependencies.sendMessage(chat.id, "<b>🗑 Delete campaign?</b>\n\n<i>Delivery will stop. Unused funds are refunded after pending verifications finish. Campaign history is preserved, and a deleted campaign cannot be resumed.</i>", {
      replyMarkup: {
        inline_keyboard: [[
          { text: "🗑 Confirm Delete", callback_data: `tcm:${taskId}:delete_confirm` },
          { text: "Cancel", callback_data: `tcm:${taskId}:delete_cancel` },
        ]],
      },
    });
    return true;
  }

  if (action === "delete_confirm") {
    const result = await dependencies.manage(
      linked, callback.from.id, taskId, "delete_confirm", callback.id,
    );
    const message = result.status === "deletion_pending"
      ? "<b>⏳ Deletion pending</b>\n\n<i>Delivery is stopped. Pending verifications will finish before unused funds are refunded.</i>"
      : `<b>✅ Campaign deleted</b>\n\n<b>Refunded to Advertising Balance:</b> $${escapeHtml(result.refunded_usd ?? 0)} USD`;
    await dependencies.sendMessage(chat.id, message);
    await dependencies.refresh(chat.id, callback.from.id, taskId, linked);
    return true;
  }

  if (action === "delete_cancel") {
    await dependencies.sendMessage(chat.id, "<b>✅ Campaign kept</b>\n\n<i>No changes were made.</i>");
    return true;
  }

  if (action === "cancel" && fieldOrRequestId && /^[0-9a-f-]{36}$/i.test(fieldOrRequestId)) {
    await dependencies.cancelAction(linked, callback.from.id, fieldOrRequestId);
    await dependencies.sendMessage(chat.id, "<b>↩️ Action cancelled</b>\n\n<i>No campaign funds or settings were changed.</i>");
    return true;
  }

  return true;
}
