---
name: MCP freemium policy
description: User-defined boundary between free MCP sandbox capabilities and paid execution.
---

Permanently free: two sandbox tools (catalog and proof discovery) plus two discovery checks (`payment.get_info`, `mesh.get_status`), all behind the public rate limiter. Every other tool stays paid, with the user-authorized Genesis Grant exception for the first ten authenticated NIP-98 executions per pubkey.

**Why:** The user first set a two-tool freemium boundary, then reversed it for pricing and mesh health so cold agents never pay just to check them.

**How to apply:** Do not extend free access further without an explicit request. The `settle` action of `payment.get_info` may still submit an x402 payment the caller signed itself; that is an explicit payment action, not a paywall.

Keep PostgreSQL persistence and refunds for definitively failed grant executions.

**Why:** The user explicitly approved “The PostgreSQL persistence and the failure refund logic.”

**How to apply:** Preserve both properties when revising grant accounting or deployment setup.

Documentation and cookbooks repeatedly drift on which tools are free; `proof.attenuate` is paid.

**How to apply:** When a pricing table, quickstart or tool count changes, sweep docs, cookbooks, SDK READMEs and their tests together, and keep proof.notarize listed.