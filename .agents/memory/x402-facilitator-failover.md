---
name: x402 facilitator failover
description: When a payment check or settlement may move to another facilitator, and what an unsure settlement returns
---

Decided by the user on 2027-01-02 for the paid x402 guard routes.

- `/verify` is read-only: 4 s, fail over on timeout, network error, 429 or 5xx. An `isValid: false` answer is final.
- `/settle` moves money: 15 s, fail over only when nothing can have been submitted (never connected, 429, or a 502/503 that explicitly names no transaction).
- HTTP 401/403 from a facilitator is our credential problem, not a buyer verdict: fail over on both calls (unless a transaction is named) and cool that facilitator down.
- An uncertain settlement returns HTTP 502, never a new 402 quote.

**Why:** a fresh quote makes agents sign again and pay twice; racing a second facilitator can take money and deliver no receipt.

**How to apply:** any new paid rail or retry logic. The x402 SDK wraps a normal 2xx `success: false` answer in a status-500 error, so status alone cannot tell a rejection from an outage.
