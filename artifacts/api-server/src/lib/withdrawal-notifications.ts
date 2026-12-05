import { getAdminClient } from "./supabaseAdmin.js";
import { logger } from "./logger.js";
import { sendTelegramMessage } from "./telegram-bot.js";

type RecordType = "fcx" | "crypto";

type WithdrawalRow = {
  id: string;
  amount_fcx?: number | string | null;
  amount_usd?: number | string | null;
  amount?: number | string | null;
  currency?: string | null;
  network?: string | null;
  wallet_address?: string | null;
  tx_hash?: string | null;
  profiles?: {
    first_name?: string | null;
    username?: string | null;
    telegram_id?: number | string | null;
  } | null;
};

function clean(value: unknown, fallback: string): string {
  const result = String(value ?? "").trim();
  return result || fallback;
}

function formatAmount(value: unknown): string {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toLocaleString("en-US", { maximumFractionDigits: 8 }) : "0";
}

function formatUsd(value: unknown): string {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : "0.00";
}

function transactionUrl(_network: string, value: string): string {
  const transactionUrl = value.trim();
  return /^https?:\/\//i.test(transactionUrl) ? transactionUrl : "";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export async function notifyWithdrawalApproved(
  recordType: RecordType,
  withdrawalId: string,
): Promise<{ channelSent: boolean; telegramSent: boolean }> {
  const admin = getAdminClient();
  const table = recordType === "crypto" ? "crypto_withdrawal_requests" : "withdrawal_requests";
  const profileRelation = recordType === "crypto"
    ? "profiles!crypto_withdrawal_requests_user_id_fkey(first_name, username, telegram_id)"
    : "profiles!withdrawal_requests_user_id_fkey(first_name, username, telegram_id)";
  const { data: row, error: fetchError } = await admin
    .from(table)
    .select(`*, ${profileRelation}`)
    .eq("id", withdrawalId)
    .maybeSingle();

  if (fetchError || !row) {
    logger.error({ recordType, withdrawalId, error: fetchError?.message }, "Approved withdrawal notification data unavailable");
    return { channelSent: false, telegramSent: false };
  }

  const withdrawal = row as WithdrawalRow;
  const profile = withdrawal.profiles;
  const username = profile?.username ? `@${profile.username.replace(/^@/, "")}` : clean(profile?.first_name, "Not provided");
  const coin = recordType === "crypto"
    ? clean(withdrawal.currency, "CRYPTO").toUpperCase()
    : clean(withdrawal.currency, "USDT").toUpperCase();
  const network = recordType === "crypto"
    ? clean(withdrawal.network, "Not provided").toUpperCase()
    : "TRC20";
  const amount = recordType === "crypto" ? withdrawal.amount : withdrawal.amount_fcx;
  const transactionHash = clean(withdrawal.tx_hash, "Not provided");
  const payload = {
    record_type: recordType,
    withdrawal_id: withdrawal.id,
    transaction_type: recordType === "crypto" ? "Crypto withdrawal" : "FCX withdrawal",
    username,
    amount: formatAmount(amount),
    value_usd: formatUsd(recordType === "crypto" ? (coin === "USDT" || coin === "USDC" ? amount : null) : withdrawal.amount_usd),
    coin,
    network,
    address: clean(withdrawal.wallet_address, "Not provided"),
    transaction_hash: transactionHash,
    transaction_url: transactionUrl(network, transactionHash),
  };
  const amountUnit = recordType === "crypto" ? coin : "USDT";
  const transactionLine = payload.transaction_url
    ? `<a href="${escapeHtml(payload.transaction_url)}">🔗 View Transaction</a>`
    : "🔗 Transaction URL: Not provided";
  const message = [
    "<b>💸 WITHDRAWAL PAID</b>",
    "",
    `🎉 Congratulations ${escapeHtml(username)}!`,
    "",
    "You have successfully received your withdrawal.",
    "",
    `💰 Amount: ${escapeHtml(payload.amount)} ${escapeHtml(amountUnit)}`,
    `💵 Value: $${escapeHtml(payload.value_usd)}`,
    `💳 Payment: ${escapeHtml(payload.coin)}`,
    `🌐 Network: ${escapeHtml(payload.network)}`,
    "",
    "✅ Status: PAID",
    "",
    transactionLine,
    "",
    "━━━━━━━━━━━━━━",
    "🚀 FaucetX Rewards",
  ].join("\n");

  let channelSent = false;
  try {
    const { data: existing, error: stateError } = await admin
      .from("withdrawal_review_notifications")
      .select("status")
      .eq("record_type", recordType)
      .eq("withdrawal_id", withdrawalId)
      .maybeSingle();
    if (stateError) {
      logger.error({ recordType, withdrawalId, error: stateError.message }, "Withdrawal notification state lookup failed");
    } else if (existing?.status === "sent") {
      channelSent = true;
    } else {
      const { data, error } = await admin.functions.invoke("notify-withdrawal-approved", {
        body: payload,
      });
      if (error || (data as { ok?: boolean } | null)?.ok !== true) {
        logger.error({
          recordType,
          withdrawalId,
          error: error?.message ?? (data as { error?: string } | null)?.error ?? "channel delivery failed",
        }, "Withdrawal channel notification failed");
      } else {
        channelSent = true;
      }
    }
  } catch (error) {
    logger.error({ recordType, withdrawalId, error }, "Withdrawal channel notification failed");
  }

  let telegramSent = false;
  if (profile?.telegram_id != null) {
    telegramSent = await sendTelegramMessage(profile.telegram_id, message);
    if (!telegramSent) {
      logger.warn({ recordType, withdrawalId }, "Approved withdrawal Telegram message was not delivered");
    }
  } else {
    logger.warn({ recordType, withdrawalId }, "Approved withdrawal recipient has no Telegram ID");
  }

  return { channelSent, telegramSent };
}