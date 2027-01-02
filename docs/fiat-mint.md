# Stripe Checkout → $500 Universal Prepaid Pass

Real Stripe-hosted Checkout in **live or test mode**. It sells a fixed
**$500 Enterprise API Block**: a 365-day Universal Prepaid Pass with a
500,000,000 micro-USD balance, valid on paid MCP tools, the 7 paid REST guard
routes and `POST /api/scanner`. Card fulfillment uses **no Lightning wallet,
NWC payer or treasury budget**: the verified Stripe payment is the evidence.

## Native Lightning price (separate product)

Buyers paying directly over
  Lightning at `POST /api/mint-macaroon`, including the `fiat_gateway_offline`
  continuity 402, receive a **$450 USD BTC/USD spot quote** for the same 100
  calls / 30 days, locked for 15 minutes. The Bitcoin-only **Heavy Swarm Pack**
  (`{"pack":"heavy_swarm_1000"}`) is a **$4,000 spot quote for 1,000 calls valid
  90 days**. If no healthy spot feed is available the server returns HTTP 503
  (`btc_spot_oracle_unavailable`) and never falls back to a fixed sat price.

All prepaid MCP Macro-Macaroons, Scanner Packs, and AGPLv3 Commercial Copyright Waivers are 100% self-serve and provided STRICTLY AS-IS, WITH ALL FAULTS. Zero SLAs, zero uptime warranties, zero indemnity, zero custom MSAs, zero vendor questionnaires, and zero support obligations. Full source code is publicly inspectable under AGPLv3 for independent self-hosting. Payment for a Commercial Copyright Waiver strictly grants a time-locked, non-negotiable waiver from AGPLv3 Section 13 network source-disclosure requirements for the specified term, anchored cryptographically to your confirmed Bitcoin transaction.

## Ledger

`universal_prepaid_passes` is created with `CREATE TABLE IF NOT EXISTS` on
first use. One row exists per Checkout Session, so webhook retries cannot issue
a second pass. Each call is an atomic conditional debit; revoke a pass by
setting `revoked_at`. The token is signed with `SESSION_SECRET`. Test-mode
card purchases issue a pass only when `FIAT_MINT_ALLOW_TEST_TREASURY=true`.

## Server configuration

Use Replit Secrets or your deployment's secret manager for sensitive values.
Never put them in frontend environment variables, source code, URLs or chat.

| Setting                               | Purpose                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`                   | Optional full secret (`sk_live_…` / `sk_test_…`) or restricted (`rk_live_…` / `rk_test_…`) API key. Overrides the connected Stripe proxy. Never use a publishable key here. |
| `STRIPE_WEBHOOK_SECRET`               | Optional endpoint signing secret. For manually managed webhooks, set the exact `whsec_…` secret. Otherwise the managed webhook secret is retrieved server-side. |
| `FIAT_MINT_STRIPE_PRICE_ID`           | Existing active, one-time USD 50,000-cent price ID in the **same mode and account** as the API key. A test price cannot be used with live keys. |
| `FIAT_MINT_PUBLIC_ORIGIN`             | Exact HTTPS browser origin used for Checkout success/cancel returns and CSRF validation                                                                         |
| `FIAT_MINT_WEBHOOK_ORIGIN`            | Public, published HTTPS origin for `/api/stripe/webhook`; not a private preview URL                                                                             |
| `FIAT_MINT_ALLOW_TEST_TREASURY`       | Lets test-mode card purchases issue a real pass. Leave unset in production. |
| `SESSION_SECRET`                      | Existing **secret** credential signing key. Preserve it across restarts.                                                                                           |
| `DATABASE_URL`                        | Existing PostgreSQL database; never expose it to the browser                                                                                                    |

The official Stripe SDK uses `STRIPE_SECRET_KEY` when supplied. Otherwise it
uses the attached Replit Stripe connector through its authenticated proxy:
no raw provider credential is extracted. For explicit API keys, the backend
derives the required mode from the validated key prefix, without requiring
balance-read permission on a restricted key. Connector mode is discovered
through a server-side balance read. Prices, sessions, line items and signed
webhook events must match that mode.
`stripe-replit-sync` initializes its schema, configures a managed webhook if
needed, and backfills Stripe records. Stripe remains the source of truth
for products, prices and payments. `fiat_mint_orders` stores only application
fulfillment state. On a Replit managed database, Publish applies the new
application table from the development schema; never reset existing quota
or payment tables.

For a self-hosted test-key setup, seed the catalog with:

```bash
pnpm --filter @workspace/scripts exec tsx src/seed-fiat-mint.ts
```

Store the printed price ID as `FIAT_MINT_STRIPE_PRICE_ID`. The script creates
no checkout payment or Lightning transaction.

The seed script is deliberately test-key-only. For live mode, configure an
existing active one-time USD $500 price in your live Stripe account and use
its ID in the published environment. The live endpoint signing secret must
belong to the webhook registered in that same live account. Restricted keys
need the Checkout, product/price and sync/webhook API permissions used by this
integration; missing permissions fail closed.

The frontend uses a server-created hosted Checkout URL, not Stripe.js. No
browser-side publishable key is required. Never expose a secret/restricted
API key in a `VITE_` variable.

### Webhook reachability

Use the verified published origin, currently `https://bitcoinstratigraphy.com`,
with endpoint `https://bitcoinstratigraphy.com/api/stripe/webhook`.
The deployment is public. The new route is **not live until this code is
published**. A private preview cannot receive unauthenticated Stripe webhooks.
While developing, authenticated browser status recovery rechecks the exact
session through the Stripe API, so delayed webhook delivery does not require
a new checkout.

For manually managed webhooks, subscribe to `checkout.session.completed` and
`checkout.session.async_payment_succeeded` and use that endpoint's signing
secret. Do not reuse a Stripe CLI forwarding secret for a different endpoint.
Manual endpoint setup is needed when supplying your own webhook secret;
the app does not create a duplicate endpoint in that case.

## Flow and security

1. `POST /api/fiat-mint` creates or resumes an idempotent real Checkout session.
   Package price and credit amount are server-owned. Unknown request fields,
   cross-origin browser requests and cross-mode prices/sessions are rejected.
2. A 256-bit opaque HttpOnly, Secure, SameSite=Lax cookie binds the browser
   to the order. Only a SHA-256 ownership hash is kept in PostgreSQL. Session
   IDs in webhook events are **not** authorization to retrieve credentials.
3. `/api/stripe/webhook` receives a bounded raw body before JSON parsing.
   The official SDK verifies its signature and timestamp, and the sync
   event and embedded session must match the configured mode before the sync
   library processes the verified event.
4. The backend re-fetches the session and its line items. It requires
   `paid`, `complete`, the configured mode, exact amount/currency, one configured price,
   quantity one, the correct product marker and exact application order ID.
5. Verified purchases are durably marked `paid`. Fulfillment revalidates the
   session and price, issues the pass once per session and marks it `ready`.
   Orders stranded in `paying` by the earlier Lightning flow receive a pass too.
6. `POST /api/fiat-mint/status` reports state without returning a token.
   `POST /api/fiat-mint/claim` atomically changes `ready` to `delivered` and
   discloses the pass once to the owning browser.

The UI retains the credential in component memory only. It never goes into
local/session storage, URLs, analytics or cookies. Copy it immediately to
your secret manager. Leaving the page discards its display.

## Recovery, limits and operations

- Keep browser cookies: losing the ownership cookie requires operator-assisted
  recovery, not another purchase.
- Do not pay both the original Lightning checkout and the card checkout for
  the same intended purchase.
- Worker retries are idempotent. A 30-second scan processes at most 10 pending
  orders sequentially.
- An unpersisted Checkout creation attempt older than 23 hours requires operator
  reconciliation because Stripe's idempotency retention is finite.
- Existing expired Checkout sessions are not automatically replaced.
- A lost one-time credential response cannot safely be redisplayed through this
  API. Reconcile with the operator; do not start a replacement charge.
- No automatic fiat refunds, dispute handling, debt collection or currency
  conversion is implemented.
- No automatic revocation follows a refund or dispute; revoke the pass manually.
- Protect database backups: delivered passes are stored with their orders and
  are bearer credentials.

## Verification without spending

The regression suite uses signed synthetic Stripe events and isolated
PostgreSQL fixtures. No real charge or transfer is needed.
