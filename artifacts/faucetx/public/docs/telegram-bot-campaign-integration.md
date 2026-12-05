# Telegram Bot Campaign integration protocol

This protocol lets an advertiser's bot cooperate with FaucetX without giving
FaucetX the advertiser bot's token or changing its webhook. The bot developer
must operate the integration endpoints from their own server.

## Setup

1. In the FaucetX advertiser wizard, create a one-time integration challenge.
   It expires after one hour and is bound to the advertiser account.
2. On the advertiser's backend, generate a random secret with at least 32
   bytes of entropy. Keep both that secret and the Telegram bot token in the
   backend's secret manager. Never enter them in the FaucetX browser.
3. Send `POST` to the challenge's `connect_endpoint` with:

   ```json
   {
     "action": "connect",
     "challenge": "one-time-challenge",
     "bot_token": "advertiser-bot-token",
     "integration_secret": "at-least-32-random-bytes",
     "affiliate_tracking_status": "supported"
   }
   ```

   Include `apikey: <FaucetX publishable/anon key>` and
   `Content-Type: application/json` in the request headers. Use FaucetX's
   public client key, never its service-role key.

   Use `supported` only when the bot actually applies FaucetX's returned
   affiliate reference through its own affiliate logic. The endpoint calls
   Telegram `getMe` to verify bot identity, discards the token, encrypts the
   integration secret at rest, and does not change any webhook. The response
   never contains either credential.
4. Configure the Edge Function secret `BOT_INTEGRATION_ENCRYPTION_KEY` as
   base64-encoded random key material of exactly 32 bytes. This key is required
   to encrypt integration secrets and verification codes.
5. From the advertiser bot backend, test the connection by sending
   `POST {"action":"test"}` to the same endpoint with these headers:

   ```text
   apikey: <FaucetX publishable/anon key>
   Content-Type: application/json
   X-FaucetX-Integration-Id: <integration_id>
   Authorization: Bearer <integration_secret>
   ```

   Refresh the wizard. Campaign submission and admin approval require an
   active, tested integration.

## Starting a FaucetX session

When the bot receives a Telegram update containing `/start <FXTOKEN...>`, take
the user ID from the actual update (for example
`update.message.from.id`) and send this request from the bot backend:

```json
{
  "action": "exchange",
  "start_token": "FXTOKEN...",
  "telegram_user_id": "123456789"
}
```

Send it to the Edge Function with the integration headers above. The returned
code is shown to that Telegram user by the advertiser bot. Do not log or retain
the code or referral token. If `affiliate_reference` is non-null, apply that
exact reference using the bot's own affiliate logic. FaucetX cannot attest that
an unrelated affiliate provider accepted it.

## Signed completion callback

Only send a callback after the selected objective has actually happened in the
advertiser's bot:

| Campaign objective | `event` |
| --- | --- |
| Start Bot | `bot_start_verified` |
| Complete Bot Interaction | `interaction_completed` |
| Advertiser-Defined Action | `advertiser_action_completed` |

The request body must be the exact UTF-8 bytes used to compute the signature:

```json
{
  "action": "callback",
  "campaign_id": "<campaign task UUID returned by exchange>",
  "session_reference": "<the exact start_token exchanged>",
  "telegram_user_id": "<ID from the Telegram update>",
  "bot_id": "<registered Telegram bot ID>",
  "event_id": "<unique stable event ID>",
  "event": "interaction_completed"
}
```

Sign the raw body with HMAC-SHA256 using the integration secret and this
message:

```text
<unix timestamp in seconds>.<raw request body>
```

Send the lowercase hexadecimal HMAC and timestamp in headers:

```text
X-FaucetX-Integration-Id: <integration_id>
X-FaucetX-Timestamp: <unix timestamp>
X-FaucetX-Signature: <64 lowercase hex characters>
Authorization: Bearer <integration_secret>
```

Timestamps outside the five-minute window, invalid signatures, reused event
IDs, mismatched identities, campaigns, sessions, and objective events are
rejected. Reuse the same event ID and identical body only when retrying the
same callback. The API is rate-limited per integration.

Include `apikey: <FaucetX publishable/anon key>` and
`Content-Type: application/json` on exchange and callback requests as well.

For Start Bot campaigns, callback after the `/start` update is processed and the
code is issued. For the other objectives, issue the code at start but do not
send the callback until the required action is complete. A callback is an
authenticated assertion from the advertiser's server: FaucetX cannot inspect
the bot's private messages or independently prove an arbitrary third-party
business action.

## Attribution and security limitations

- FaucetX deep links replace Telegram's single `start` value with an opaque,
  short-lived FaucetX token. A supported original `start` affiliate value is
  stored server-side and returned only to the authenticated advertiser bot
  during exchange. Apply it in the advertiser's existing affiliate system.
- Only `https://t.me/<bot>` and one `start` value made of Telegram-compatible
  characters are supported. Other affiliate formats are rejected; values are
  never truncated or silently discarded.
- The code and referral token expire ten minutes after the server creates the
  session. The token is opaque and single-session; the code is encrypted at
  rest and compared using a keyed hash. Five incorrect code attempts are
  allowed. The code check and callback can arrive in either order; only their
  atomic combination can settle a reward.
- Keep bot tokens, integration secrets, referral tokens, and verification
  codes out of logs, analytics, crash reports, and client-side storage.
- The advertiser retains control of its bot and webhook configuration. FaucetX
  only calls `getMe` during setup; it never calls `setWebhook`.
