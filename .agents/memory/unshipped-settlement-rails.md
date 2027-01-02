---
name: Unshipped settlement rails
description: AWS Billing and Circle batched USDC must not be advertised even though their fail-closed code remains.
---

Only Base USDC x402, Lightning L402, the Stripe fiat bridge and the Trezor BTC license waiver may be advertised. The AWS Billing and Circle batched routes stay mounted and fail closed, but are deliberately left out of the OpenAPI spec and all discovery and marketing surfaces.

**Why:** The user required every public surface to match the live rails in the signed covenant.

**How to apply:** Do not re-document those routes or restore their discovery metadata unless the user says a rail has shipped. The 7 paid guard routes settle per call in USDC only; do not imply they accept all rails.
