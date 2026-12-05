type JsonRecord = Record<string, unknown>;

type SummaryWizard = {
  campaign_type: "channel" | "group" | "bot";
};

export function escapeTelegramHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!,
  );
}

export function campaignStatusLabel(value: unknown): string {
  const labels: Record<string, string> = {
    draft: "Draft",
    pending_approval: "Pending approval",
    active: "Active",
    paused: "Paused",
    completed: "Completed",
    rejected: "Rejected",
    cancelled: "Cancelled",
  };
  return typeof value === "string"
    ? (labels[value] ?? "Status unavailable")
    : "Status unavailable";
}

export function formatCampaignDate(value: unknown): string {
  if (typeof value !== "string") return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : `${date.toISOString().slice(0, 10)} UTC`;
}

export function telegramAdvertiserSummary(
  wizard: SummaryWizard,
  draft: JsonRecord,
): string {
  const escapeHtml = escapeTelegramHtml;
  const type =
    wizard.campaign_type[0]!.toUpperCase() + wizard.campaign_type.slice(1);
  const countries =
    Array.isArray(draft.countries) && draft.countries.length
      ? draft.countries.map(escapeHtml).join(", ")
      : "Worldwide";
  const devices =
    Array.isArray(draft.devices) && draft.devices.length
      ? draft.devices.map(escapeHtml).join(", ")
      : "All supported devices";
  const destination = escapeHtml(draft.destination_url ?? "Not specified");
  const retention =
    draft.retention_required === false
      ? "No retention requirement — reward after successful membership verification"
      : `${escapeHtml(draft.retention_hours ?? "Not specified")} hours`;
  const expiry = draft.expires_at
    ? escapeHtml(formatCampaignDate(draft.expires_at))
    : "No scheduled end date";
  const common = [
    `<b>Campaign type:</b> ${escapeHtml(type)}`,
    `<b>Campaign title:</b> ${escapeHtml(draft.title ?? "Not specified")}`,
    `<b>Description:</b> ${escapeHtml(draft.description ?? "Not specified")}`,
    `<b>Destination:</b> <code>${destination}</code>`,
    ...(wizard.campaign_type === "group"
      ? [
          `<b>Group ID:</b> <code>${escapeHtml(draft.group_chat_id ?? "Not specified")}</code>`,
        ]
      : []),
    `<b>Campaign instructions:</b> ${escapeHtml(draft.instructions ?? "Not specified")}`,
    ...(wizard.campaign_type === "bot"
      ? [
          `<b>Objective:</b> ${escapeHtml(draft.objective ?? "Not specified")}`,
          ...(draft.action_description
            ? [
                `<b>Bot instructions:</b> ${escapeHtml(draft.action_description)}`,
              ]
            : []),
          `<b>Integration:</b> @${escapeHtml(draft.integration_username ?? "Not selected")}`,
        ]
      : [`<b>Retention:</b> ${retention}`]),
    `<b>Geography:</b> ${countries}`,
    `<b>Devices:</b> ${devices}`,
    `<b>Budget:</b> $${escapeHtml(draft.budget_usd ?? "Not specified")} USD`,
    `<b>Expiry:</b> ${expiry}`,
  ];
  return (
    `<b>🔎 ${escapeHtml(type)} campaign review</b>\n\n${common.join("\n")}\n\n` +
    "<i>Submitting sends this campaign through FaucetX's existing approval and payment process. It will not become active until those requirements are met.</i>\n\nUse <code>/back</code> to edit or <code>/cancel</code> to close setup."
  );
}

export function telegramAdvertiserAdminVerificationMessage(botUsername: string): string {
  return (
    "<b>🤖 Add FaucetX Bot as an Administrator</b>\n\n" +
    `To allow FaucetX to verify whether users have joined your advertised channel or group, please add the official FaucetX Rewards bot <code>@${escapeTelegramHtml(botUsername)}</code> as an administrator.\n\n` +
    "<b>Why is this required?</b>\n\n" +
    "FaucetX needs administrator access to check users' membership status and process campaign verification correctly.\n\n" +
    "<b>What to do:</b>\n\n" +
    "1. Open your Telegram channel or group.\n" +
    "2. Open its administrator settings.\n" +
    "3. Add the official FaucetX Rewards bot as an administrator.\n" +
    "4. Enable administrator status for membership verification. The bot does not need permission to post, delete messages, or restrict users.\n" +
    "5. Return here and tap Verify.\n\n" +
    "<b>Important:</b> Your campaign cannot proceed until the bot's administrator status has been verified."
  );
}

export function telegramAdvertiserReviewKeyboard(wizardId: string, version: number) {
  return {
    inline_keyboard: [
      [
        { text: "🚀 Submit Campaign", callback_data: `adw:${wizardId}:${version}:submit` },
        { text: "💾 Save as Draft", callback_data: `adw:${wizardId}:${version}:draft` },
      ],
    ],
  };
}

export function telegramAdvertiserDraftLabel(campaignType: string, title: unknown): string {
  const type = campaignType === "group" ? "Group" : campaignType === "bot" ? "Bot" : "Channel";
  return `<b>${escapeTelegramHtml(title || `${type} draft`)}</b>\n<b>Type:</b> ${type} · <b>Status:</b> Draft`;
}

export type TelegramAdvertiserCampaignView = {
  task_id: string;
  campaign_type: "channel" | "group" | "bot" | null;
  budget_usd: unknown;
  retention_hours: unknown;
  retention_required?: boolean;
  channel_url: unknown;
  bot_objective?: unknown;
};

export type TelegramAdvertiserTaskView = {
  id: string;
  title: string;
  status: string;
  created_at: string;
};

export function telegramAdvertiserCampaignList(
  campaigns: TelegramAdvertiserCampaignView[],
  tasks: TelegramAdvertiserTaskView[],
  title = "📁 My Ads",
): string {
  if (!campaigns.length) {
    return `<b>${escapeTelegramHtml(title)}</b>\n\n<i>Your campaigns in this category will appear here after you submit them.</i>\n\nYou have no campaigns in this category yet.`;
  }
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const lines = campaigns.map((campaign) => {
    const task = taskById.get(campaign.task_id);
    const details =
      campaign.campaign_type === "bot"
        ? `<b>Objective:</b> ${escapeTelegramHtml(campaign.bot_objective ?? "Not specified")}`
        : campaign.retention_required === false
          ? "<b>Retention:</b> No retention requirement"
          : `<b>Retention:</b> ${escapeTelegramHtml(campaign.retention_hours ?? "Not specified")} hours`;
    const campaignType = campaign.campaign_type
      ? campaign.campaign_type[0]!.toUpperCase() +
        campaign.campaign_type.slice(1)
      : "Telegram";
    return (
      `<b>${escapeTelegramHtml(task?.title ?? "Telegram campaign")}</b>\n` +
      `<b>Type:</b> ${escapeTelegramHtml(campaignType)}\n` +
      `<b>Status:</b> ${escapeTelegramHtml(campaignStatusLabel(task?.status))}\n` +
      `<b>Budget:</b> $${escapeTelegramHtml(campaign.budget_usd)} USD\n` +
      `<b>Destination:</b> <code>${escapeTelegramHtml(String(campaign.channel_url ?? "Not specified").slice(0, 100))}</code>\n` +
      `${details}\n<b>Submitted:</b> ${escapeTelegramHtml(formatCampaignDate(task?.created_at))}`
    );
  });
  return `<b>${escapeTelegramHtml(title)}</b>\n\n<i>Your submitted campaigns:</i>\n\n${lines.join("\n\n")}`;
}
