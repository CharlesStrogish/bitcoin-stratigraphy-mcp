---
name: Universal Prepaid Pass
description: Trust rules for the micro-USD prepaid pass bought by card or x402
---

- PostgreSQL is the only authority on balance, expiry and revocation; the signed token just names a row. Debit is one conditional UPDATE, refunded on HTTP status >= 400.
- A settled x402 authorization is public on-chain, so replaying it must never return the pass; recovery also needs the buyer's Idempotency-Key.
- **Why:** anyone could otherwise copy the payment from the chain and claim the buyer's balance.
- The $500 card purchase no longer funds any Lightning payment. This supersedes the earlier rule that card purchases only issue scanner credits.
- Per-call x402 or L402 credentials take precedence over a pass, so a caller is never charged twice.
- Viewers check a pass with the read-only pass status route; never verify by spending it.
- The x402.json and compact OpenAPI byte sizes are pinned in several root tests.
