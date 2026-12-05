# Offerwall.me setup

Offerwall.me is an additional earning provider. The existing CPX Research
functions, callback, credentials, and settlement flow are unchanged.

## Provider integration

Offers, PTC ads, shortlinks, and tasks are loaded from Offerwall.me's documented
server-side API endpoints and displayed on their respective existing FaucetX
pages. Surveys and unsupported modules continue to use the hosted Offerwall.me
iframe. FaucetX does not fabricate provider inventory.

The authenticated backend creates a fresh signed URL for the verified FaucetX
profile ID and signs each API request with the documented HMAC-SHA256 identity
message, using literal newline separators and no trailing newline:

```text
offerwall-user-v1
PUBLIC_API_KEY
EXACT_FAUCETX_PROFILE_ID
EXPIRY_UNIX_SECONDS
```

The hosted-wall URL expires after one hour; API request signatures expire after
15 minutes. The private placement secret and API Calls bearer token remain
server-side. Offerwall.me requires signed user IDs for all placements as of
October 1, 2026.

The server calls these documented API endpoints:

| FaucetX category | Offerwall.me endpoint |
| --- | --- |
| Offers | `https://offerwall.me/offerapi.php` |
| Click Ads / PTC | `https://offerwall.me/api.php` |
| Shortlinks | `https://offerwall.me/slapi.php` |
| Tasks | `https://offerwall.me/taskapi.php` and `https://offerwall.me/tasksubmit.php` |

Provider-returned start URLs are sealed into short-lived encrypted tickets.
FaucetX redirects the user to the original Offerwall.me URL without returning
the API bearer token in the feed response. Estimated FCX is display-only;
completion is credited exclusively by the verified provider postback.

The current API documentation provides response examples for Offers and
Shortlinks, but does not specify the PTC and Tasks list fields or the task
submission response schema. The client displays fields only when they are
present and valid in the provider response; complete live verification of those
categories requires provider fixtures or sandbox responses.

### Task country and start eligibility

Offerwall.me task-list requests use the trusted `x-vercel-ip-country` value
as the required two-letter ISO country query parameter (`NG` for Nigeria).
The browser locale is not used as a country source for this integration.
Offerwall.me documents `countries` as uppercase ISO2 codes, or `ALL` when a
campaign has no country restriction, and documents that list results are
filtered for the requested country, including campaign exclusions.

FaucetX normalizes returned country values, preserves them in task cards and
sessions, accepts an explicit `ALL`, and rejects explicit country lists that
exclude the request country. An empty `countries` array is not treated as an
unrestricted campaign: eligibility is based only on the task being returned
by the fresh country-scoped provider feed. If the country cannot be verified
or the provider feed does not establish eligibility, no task session is
created. Provider API errors and timeouts are reported separately from country
or device restrictions. A session is inserted only after these checks pass;
it does not itself grant a reward.

## Reward mapping and reversals

The publisher callback documents `reward` as the amount of the placement's
virtual currency, `reward_value` as the number of those units per USD, and
`payout` as publisher revenue in USD. FaucetX computes eligible reward value as
`reward / reward_value`; `payout` is validated if present but is not used for
FCX credit.

The atomic database settlement applies the Admin-configured Offerwall.me user
share and the existing `exchange_rate_fcx_usd` setting. For example, $0.50
eligible reward × 60% ÷ $0.001 per FCX = 300 FCX. FCX is rounded to the
wallet's existing four-decimal precision.

`status=1` is a valid credit; `status=2` is a chargeback/reversal. A reversal
is linked to its original FaucetX transaction and is applied only when both
the earned balance and wallet balance can cover it. If the user has already
spent any part of the reward, FaucetX records a `reversal_pending` event without
debiting an unrelated reward or creating a negative balance. Admin status shows
the number of these cases for manual review.

## Vercel environment variables

Set these under **Vercel → Project → Settings → Environment Variables** for each
environment where the integration will run, then redeploy:

| Variable | Purpose |
| --- | --- |
| `OFFERWALLME_PUBLIC_API_KEY` | Public API key for the Offerwall.me placement |
| `OFFERWALLME_SECRET_KEY` | Private placement secret used for signed user IDs and callback verification |
| `OFFERWALLME_API_TOKEN` | Bearer token for the Offerwall.me server-side API Calls |
| `SUPABASE_URL` | Existing server-side Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Existing server-side Supabase service-role key |

`OFFERWALLME_API_TOKEN` is a separate private API Calls credential, not the
placement secret. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are existing
API requirements. Never add any of these values to a `VITE_` variable, frontend
code, logs, or source control. Secret values are never displayed in the Admin
interface.

There are no new Supabase secrets. Supabase stores non-secret settings in
`platform_settings`; the service-role key remains configured only for the
existing server runtime. Apply the migration from a linked/authenticated Supabase
CLI environment:

```bash
supabase db push
```

## FaucetX Admin settings

In **Admin → Economy → Offerwall.me**:

1. Set **Provider Currency Units per USD** to exactly the `reward_value`
   configured for the placement. The callback's `reward_value` must match this
   server-side setting.
2. Set the desired user share (default 60%). The FCX USD value is shared with
   the rest of FaucetX through the existing **FCX → USD Rate** setting (default
   `$0.001` per FCX).
3. Confirm the placement-credential, API-token, and callback-verification
   indicators are ready.
4. Enable the integration only after testing the placement and postback.

Credential status exposes configured/not-configured state only; it never
returns either key value.

## Offerwall.me placement settings

In the Offerwall.me publisher dashboard:

1. Create/select the FaucetX placement and configure its currency name as
   `FCX`.
2. Copy the placement's **Public API Key** and **Private Secret Key** into the
   matching Vercel variables above. Do not paste them into Git or chat.
3. Copy the **API Calls bearer token** into `OFFERWALLME_API_TOKEN`. Do not use
   the private placement secret as the API bearer token.
4. Set the placement's `reward_value` and enter that exact units-per-USD value
   in FaucetX Admin.
5. Enable **Require signed user IDs** in **Edit Placement → API Credentials**
   (the provider requires signed IDs for all placements since October 1, 2026).
7. Set each supported approval, reversal, PTC, shortlink, and task postback URL
   to:

   ```text
   https://faucetx-rewards-60.vercel.app/api/offerwallme-postback
   ```

   The endpoint accepts the documented POST callback and returns plain-text
   `ok` for settled, duplicate, and safely recorded reversal events. Database
   failures return an error so the provider can retry.

The documented postback signature is MD5 of the exact concatenation
`subId + transId + reward + private placement secret`. It is intentionally
different from the HMAC-SHA256 used for signed user identities. The user reward
is based on the signed `reward` field and the configured `reward_value`; the
publisher `payout` field is never used to calculate FaucetX credit.

Official references:

- [Offerwall.me signed user IDs](https://offerwall.me/documentation/integration)
- [Offerwall.me publisher postbacks](https://offerwall.me/documentation/postback)
- [Offerwall.me publisher API](https://offerwall.me/documentation/api)

## Deployment and operational test

The repository's Vercel API catch-all routes `/api/*` to the Express router
before the frontend rewrite, so the callback does not intentionally redirect to
the SPA. This source change alone does not deploy the route or apply the
migration. Do not treat the callback as operational until the migration is
applied, this branch is deployed to the configured domain, and the provider's
placement test succeeds.

Use the Offerwall.me dashboard's postback test before enabling the placement.
Verify a valid completion, an invalid signature, a retry of the same transaction,
and a reversal. Do not fabricate or submit a production transaction to test the
wallet. The Admin page reports environment/database readiness and the count of
reversals awaiting balance review.
