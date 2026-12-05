import assert from "node:assert/strict";
import test from "node:test";
import { hasValidInternalServiceSecret } from "../../../supabase/functions/_shared/internal-service-auth.ts";
import { telegramInternalServiceOptions } from "../src/lib/telegram-internal-service.ts";

const secret = "test-only-internal-secret-value";

function request(headers: Record<string, string> = {}): Request {
  return new Request("https://example.test/functions/v1/telegram-channel-campaign", { headers });
}

test("valid internal secret header authenticates a request", async () => {
  assert.equal(
    await hasValidInternalServiceSecret(request({ "x-faucetx-internal-secret": secret }), secret),
    true,
  );
});

test("missing configured or supplied internal secret is rejected", async () => {
  assert.equal(await hasValidInternalServiceSecret(request(), secret), false);
  assert.equal(
    await hasValidInternalServiceSecret(request({ "x-faucetx-internal-secret": secret }), undefined),
    false,
  );
  assert.equal(await hasValidInternalServiceSecret(request(), undefined), false);
});

test("invalid internal secret is rejected", async () => {
  assert.equal(
    await hasValidInternalServiceSecret(
      request({ "x-faucetx-internal-secret": "incorrect-secret" }),
      secret,
    ),
    false,
  );
});

test("user or service-role JWT claims without the internal header do not authenticate", async () => {
  assert.equal(
    await hasValidInternalServiceSecret(
      request({ authorization: "Bearer eyJhbGciOiJub25lIn0.eyJyb2xlIjoic2VydmljZV9yb2xlIn0." }),
      secret,
    ),
    false,
  );
  assert.equal(
    await hasValidInternalServiceSecret(
      request({ authorization: "Bearer eyJhbGciOiJub25lIn0.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9." }),
      secret,
    ),
    false,
  );
});

test("API server sends bot identity requests with the dedicated internal header", () => {
  const requestId = "01234567-89ab-cdef-0123-456789abcdef";
  assert.deepEqual(telegramInternalServiceOptions({
    action: "telegram_wizard_bot_identity",
    telegram_user_id: 12345,
    wizard_id: "01234567-89ab-cdef-0123-456789abcdef",
  }, secret, requestId), {
    body: {
      action: "telegram_wizard_bot_identity",
      telegram_user_id: 12345,
      wizard_id: "01234567-89ab-cdef-0123-456789abcdef",
    },
    headers: {
      "x-faucetx-internal-secret": secret,
      "x-faucetx-request-id": requestId,
    },
  });
});

test("API server rejects a missing internal secret configuration", () => {
  assert.throws(() => telegramInternalServiceOptions({}, ""), /not configured/);
});

test("API server reads the internal secret from its environment", () => {
  const previous = process.env["FAUCETX_INTERNAL_SERVICE_SECRET"];
  process.env["FAUCETX_INTERNAL_SERVICE_SECRET"] = secret;
  try {
    const options = telegramInternalServiceOptions({ action: "telegram_wizard_bot_identity" });
    assert.deepEqual(options.body, { action: "telegram_wizard_bot_identity" });
    assert.equal(options.headers["x-faucetx-internal-secret"], secret);
    assert.match(options.headers["x-faucetx-request-id"] ?? "", /^[0-9a-f-]{36}$/i);
  } finally {
    if (previous === undefined) delete process.env["FAUCETX_INTERNAL_SERVICE_SECRET"];
    else process.env["FAUCETX_INTERNAL_SERVICE_SECRET"] = previous;
  }
});
