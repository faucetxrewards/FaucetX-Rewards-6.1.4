import assert from "node:assert/strict";
import test from "node:test";

process.env["TELEGRAM_BOT_TOKEN"] = "test-only-telegram-token";
const { sendTelegramCampaignMessage } = await import("../src/lib/telegram-bot.ts");

test("campaign message delivery preserves Telegram API status and description", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    ok: false,
    description: "Forbidden: bot was blocked by the user",
  }), { status: 403 });

  try {
    await assert.rejects(
      sendTelegramCampaignMessage(12345, "Campaign setup prompt"),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, "Forbidden: bot was blocked by the user");
        assert.equal("status" in error ? error.status : undefined, 403);
        assert.equal("stage" in error ? error.stage : undefined, "telegram_message_delivery");
        assert.equal("action" in error ? error.action : undefined, "sendMessage");
        assert.equal(
          "telegram_description" in error ? error.telegram_description : undefined,
          "Forbidden: bot was blocked by the user",
        );
        assert.ok(!error.message.includes("test-only-telegram-token"));
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
