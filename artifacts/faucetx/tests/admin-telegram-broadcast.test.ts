import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  classifyTelegramApiResult,
  classifyTelegramNetworkFailure,
  getAdminTelegramTestEligibilityError,
  normalizeTelegramHttpUrl,
  normalizeTelegramInlineKeyboard,
  renderTelegramMessage,
  validateTelegramBroadcastDraft,
} from '../../../supabase/functions/_shared/admin-telegram-broadcast.ts';

test('reports the precise safe reason an administrator cannot receive a test message', () => {
  assert.equal(getAdminTelegramTestEligibilityError(null, true)?.code, 'TELEGRAM_PROFILE_NOT_FOUND');
  assert.equal(getAdminTelegramTestEligibilityError({
    telegram_id: null, telegram_bot_started_at: null, is_banned: false, wallet_status: 'active',
  }, true)?.code, 'TELEGRAM_ACCOUNT_NOT_LINKED');
  assert.equal(getAdminTelegramTestEligibilityError({
    telegram_id: 42, telegram_bot_started_at: null, is_banned: false, wallet_status: 'active',
  }, true)?.code, 'BOT_NOT_STARTED');
  assert.equal(getAdminTelegramTestEligibilityError({
    telegram_id: 42, telegram_bot_started_at: '2026-11-19T00:00:00Z', is_banned: true, wallet_status: 'active',
  }, true)?.code, 'ADMIN_ACCOUNT_BANNED');
  assert.equal(getAdminTelegramTestEligibilityError({
    telegram_id: 42, telegram_bot_started_at: '2026-11-19T00:00:00Z', is_banned: false, wallet_status: 'locked',
  }, true)?.code, 'ADMIN_WALLET_INACTIVE');
  assert.equal(getAdminTelegramTestEligibilityError(null, false)?.code, 'MISSING_BOT_TOKEN');
});

test('requires a valid numeric Telegram private chat identity for test delivery', () => {
  assert.equal(getAdminTelegramTestEligibilityError({
    telegram_id: 0, telegram_bot_started_at: '2026-11-19T00:00:00Z', is_banned: false, wallet_status: 'active',
  }, true)?.status, 409);
  assert.equal(getAdminTelegramTestEligibilityError({
    telegram_id: 42, telegram_bot_started_at: '2026-11-19T00:00:00Z', is_banned: false, wallet_status: 'active',
  }, true), null);
});

test('broadcast queue eligibility includes registered profiles without a bot-start timestamp', async () => {
  const migration = await readFile(new URL(
    '../../../supabase/migrations/20261119100000_broadcast_potential_recipients.sql',
    import.meta.url,
  ), 'utf8');
  const edgeFunction = await readFile(new URL(
    '../../../supabase/functions/admin-telegram-broadcast/index.ts',
    import.meta.url,
  ), 'utf8');
  const estimateStart = edgeFunction.indexOf('async function getEligibleCount');
  const estimateBody = edgeFunction.slice(estimateStart, edgeFunction.indexOf('\n}', estimateStart));
  assert.notEqual(estimateStart, -1, 'audience estimate should exist');
  assert.doesNotMatch(estimateBody, /telegram_bot_started_at/);
  assert.match(estimateBody, /\.gt\("telegram_id", 0\)/);
  assert.match(estimateBody, /\.eq\("is_banned", false\)/);
  assert.match(estimateBody, /\.eq\("wallet_status", "active"\)/);
  for (const functionName of [
    'create_admin_telegram_broadcast',
    'queue_admin_telegram_broadcast_draft',
  ]) {
    const functionStart = migration.indexOf(`FUNCTION public.${functionName}(`);
    assert.notEqual(functionStart, -1, `${functionName} definition should exist`);
    const functionBody = migration.slice(functionStart, migration.indexOf('$$;', functionStart));
    assert.doesNotMatch(functionBody, /telegram_bot_started_at/);
    assert.match(functionBody, /p\.telegram_id > 0/);
    assert.match(functionBody, /p\.is_banned = false/);
    assert.match(functionBody, /p\.wallet_status = 'active'/);
  }
  assert.match(migration, /ON CONFLICT \(created_by, idempotency_key\) DO NOTHING/);
  assert.match(migration, /v_broadcast\.status <> 'DRAFT'/);
});

test('renders rich text, links, paragraphs, line breaks, and emoji as Telegram-safe HTML', () => {
  const result = renderTelegramMessage({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Bold & <safe>', marks: [{ type: 'bold' }] },
          { type: 'text', text: ' italic', marks: [{ type: 'italic' }] },
          { type: 'text', text: ' underlined', marks: [{ type: 'underline' }] },
          { type: 'text', text: ' linked', marks: [{ type: 'link', attrs: { href: 'https://example.com/a?x=1&y=2' } }] },
          { type: 'hardBreak' },
          { type: 'text', text: '🎉' },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Second paragraph' }] },
    ],
  });
  assert.equal(
    result.telegramHtml,
    '<b>Bold &amp; &lt;safe&gt;</b><i> italic</i><u> underlined</u><a href="https://example.com/a?x=1&amp;y=2"> linked</a>\n🎉\n\nSecond paragraph',
  );
  assert.equal(result.textLength, 'Bold & <safe> italic underlined linked\n🎉\n\nSecond paragraph'.length);
});

test('rejects dangerous and malformed links and editor documents', () => {
  assert.equal(normalizeTelegramHttpUrl('javascript:alert(1)'), null);
  assert.equal(normalizeTelegramHttpUrl('data:text/html,hi'), null);
  assert.equal(normalizeTelegramHttpUrl('https://user:pass@example.com'), null);
  assert.throws(() => renderTelegramMessage({ type: 'doc', content: [{ type: 'rawHTML', text: '<img>' }] }));
  assert.throws(() => renderTelegramMessage({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'bad', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }],
  }));
  assert.throws(() => renderTelegramMessage({ type: 'doc', content: [{ type: 'paragraph', content: 'not-an-array' }] }));
});

test('enforces Telegram message length and accepts an empty paragraph as invalid content', () => {
  assert.throws(() => renderTelegramMessage({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(4097) }] }],
  }), /4,096/);
  assert.throws(() => renderTelegramMessage({ type: 'doc', content: [{ type: 'paragraph' }] }), /Enter a message/);
});

test('validates URL-only inline buttons and preserves row arrangement', () => {
  assert.deepEqual(normalizeTelegramInlineKeyboard([
    [{ text: 'Open app', url: 'https://example.com/app' }, { text: 'News', url: 'http://example.com/news' }],
    [{ text: 'Channel', url: 'https://t.me/faucetx' }],
  ]), [
    [{ text: 'Open app', url: 'https://example.com/app' }, { text: 'News', url: 'http://example.com/news' }],
    [{ text: 'Channel', url: 'https://t.me/faucetx' }],
  ]);
  assert.throws(() => normalizeTelegramInlineKeyboard([[{ text: 'bad', url: 'javascript:alert(1)' }]]));
  assert.throws(() => normalizeTelegramInlineKeyboard([[{ text: 'x'.repeat(65), url: 'https://example.com' }]]));
  assert.throws(() => normalizeTelegramInlineKeyboard([[]]));
  assert.deepEqual(validateTelegramBroadcastDraft({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }],
  }, []).inlineKeyboard, []);
});

test('retries explicit Telegram rate limits but pauses on uncertain delivery outcomes', () => {
  assert.deepEqual(classifyTelegramApiResult(200, { ok: true, result: { message_id: 1 } }), {
    outcome: 'sent',
  });
  assert.deepEqual(classifyTelegramApiResult(429, {
    ok: false,
    error_code: 429,
    parameters: { retry_after: 12 },
  }), {
    outcome: 'retry',
    retryAfterSeconds: 12,
    errorCode: 'TELEGRAM_RATE_LIMIT',
  });
  assert.deepEqual(classifyTelegramApiResult(429, {
    ok: false,
    error_code: 429,
    parameters: { retry_after: 7200 },
  }), {
    outcome: 'retry',
    retryAfterSeconds: 7200,
    errorCode: 'TELEGRAM_RATE_LIMIT',
  });
  assert.deepEqual(classifyTelegramApiResult(403, { ok: false, error_code: 403 }), {
    outcome: 'blocked',
    errorCode: 'TELEGRAM_HTTP_403',
  });
  assert.deepEqual(classifyTelegramApiResult(401, { ok: false, error_code: 401 }), {
    outcome: 'failed',
    errorCode: 'TELEGRAM_HTTP_401',
    pauseBroadcast: true,
  });
  assert.deepEqual(classifyTelegramApiResult(400, {
    ok: false,
    error_code: 400,
    description: 'Bad Request: chat not found',
  }), {
    outcome: 'blocked',
    errorCode: 'TELEGRAM_CHAT_INACCESSIBLE',
  });
  assert.deepEqual(classifyTelegramApiResult(400, {
    ok: false,
    error_code: 400,
    description: 'Bad Request: message text is empty',
  }), {
    outcome: 'failed',
    errorCode: 'TELEGRAM_HTTP_400',
  });
  assert.deepEqual(classifyTelegramApiResult(404, { ok: false, error_code: 404 }), {
    outcome: 'failed',
    errorCode: 'TELEGRAM_HTTP_404',
    pauseBroadcast: true,
  });
  assert.deepEqual(classifyTelegramApiResult(503, { ok: false, error_code: 503 }), {
    outcome: 'failed',
    errorCode: 'TELEGRAM_SERVER_FAILURE',
    pauseBroadcast: true,
  });
  assert.deepEqual(classifyTelegramApiResult(200, null), {
    outcome: 'failed',
    errorCode: 'TELEGRAM_OUTCOME_UNKNOWN',
    pauseBroadcast: true,
  });
  assert.deepEqual(classifyTelegramNetworkFailure(), {
    outcome: 'failed',
    errorCode: 'TELEGRAM_NETWORK_ERROR',
    pauseBroadcast: true,
  });
  assert.deepEqual(classifyTelegramNetworkFailure({ name: 'TimeoutError' }), {
    outcome: 'failed',
    errorCode: 'TELEGRAM_NETWORK_TIMEOUT',
    pauseBroadcast: true,
  });
});
