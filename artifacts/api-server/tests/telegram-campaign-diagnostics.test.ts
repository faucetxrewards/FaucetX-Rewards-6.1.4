import assert from "node:assert/strict";
import test from "node:test";
import {
  telegramCampaignDiagnostic,
  telegramCampaignFailureMessage,
} from "../src/lib/telegram-campaign-diagnostics.ts";

test("Edge Function response details retain status, action, request ID, and safe structured errors", async () => {
  const internalSecret = process.env["FAUCETX_INTERNAL_SERVICE_SECRET"];
  process.env["FAUCETX_INTERNAL_SERVICE_SECRET"] = "test-diagnostic-secret";
  try {
    const error = Object.assign(new Error("Edge Function returned a non-2xx status code"), {
      context: new Response(JSON.stringify({
        error: "Internal service authentication required.",
        code: "AUTH_DENIED",
        database_code: "42501",
        database_message: "secret=test-diagnostic-secret",
        telegram_description: "Bot API unavailable",
        stage: "internal_authentication",
        action: "telegram_wizard_bot_identity",
        request_id: "supabase-request-id",
      }), { status: 401 }),
    });

    const diagnostic = await telegramCampaignDiagnostic(error, {
      stage: "bot_identity_retrieval",
      action: "telegram_wizard_bot_identity",
      functionName: "telegram-channel-campaign",
      requestId: "api-request-id",
    });

    assert.equal(diagnostic.httpStatus, 401);
    assert.equal(diagnostic.error, "Internal service authentication required.");
    assert.equal(diagnostic.functionErrorCode, "AUTH_DENIED");
    assert.equal(diagnostic.databaseErrorCode, "42501");
    assert.equal(diagnostic.databaseErrorMessage, "secret=[REDACTED]");
    assert.equal(diagnostic.telegramDescription, "Bot API unavailable");
    assert.equal(diagnostic.requestId, "api-request-id");
    assert.ok(!JSON.stringify(diagnostic).includes("test-diagnostic-secret"));
  } finally {
    if (internalSecret === undefined) delete process.env["FAUCETX_INTERNAL_SERVICE_SECRET"];
    else process.env["FAUCETX_INTERNAL_SERVICE_SECRET"] = internalSecret;
  }
});

test("ordinary users continue receiving the generic setup failure message", async () => {
  const diagnostic = await telegramCampaignDiagnostic(new Error("Detailed failure"), {
    stage: "bot_identity_retrieval",
    action: "telegram_wizard_bot_identity",
    requestId: "request-id",
  });

  const ordinaryUserMessage = telegramCampaignFailureMessage(diagnostic, false);
  assert.match(ordinaryUserMessage, /Campaign setup unavailable/);
  assert.ok(!ordinaryUserMessage.includes("Detailed failure"));
  assert.ok(!ordinaryUserMessage.includes("request-id"));
});

test("verified administrators receive diagnostic details", async () => {
  const diagnostic = await telegramCampaignDiagnostic(
    Object.assign(new Error("Bot identity unavailable"), { status: 502 }),
    {
      stage: "bot_identity_retrieval",
      action: "telegram_wizard_bot_identity",
      functionName: "telegram-channel-campaign",
      requestId: "request-id",
    },
  );

  const adminMessage = telegramCampaignFailureMessage(diagnostic, true);
  assert.match(adminMessage, /Bot identity unavailable/);
  assert.match(adminMessage, /502/);
  assert.match(adminMessage, /request-id/);
});

test("direct database errors are reported as database diagnostics", async () => {
  const diagnostic = await telegramCampaignDiagnostic(
    { message: "relation does not exist", code: "42P01" },
    {
      stage: "draft_recovery",
      action: "telegram_wizard_resume",
      requestId: "request-id",
    },
  );

  assert.equal(diagnostic.databaseErrorCode, "42P01");
  assert.equal(diagnostic.databaseErrorMessage, "relation does not exist");
  assert.equal(diagnostic.functionErrorCode, undefined);
});
