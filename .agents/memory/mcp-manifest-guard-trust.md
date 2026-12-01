---
name: Universal MCP guard trust boundaries
description: Fail-closed concealment policy and limits of hash-only baselines for third-party tool definitions.
---

The unconditional fail-closed verdict contract takes precedence over the optional `fail_on_concealment` flag: observed concealment must not authorize execution.

**Why:** The user explicitly requires any drift or concealment to return `RUG_PULL_DETECTED` and `allow_execution: false`, although the requested input also includes this optional flag.

**How to apply:** Preserve this rule when adding payment middleware or future clients; do not turn the flag into an execution bypass.

A whole-tool hash cannot reveal which individual field changed. Precise field mutation classifications require the signed pin's complete definitions; raw hashes support root and tool-level drift only.

**Why:** SHA-256 is one-way. Inventing a field-specific finding from only a changed digest would claim evidence the guard does not have.

**How to apply:** Keep signed baselines self-contained and verify them against the host's independently trusted issuer, not caller-provided keys or fetched URLs. A pin commits supplied definitions; it does not prove the third-party server's safety or future behavior.

Guard monetization is confined to the two manifest REST routes. It must remain dormant without a public receive address and must not change the existing MCP/L402 payment behavior or require a wallet private key on the server.

**Why:** The user explicitly required an isolated, self-custody x402 layer with secret-free compatibility, while protecting existing payments and guard cryptography.

**How to apply:** Keep facilitator credentials distinct from wallet signing authority. Public Bazaar output examples are documentation, not paid results: use clearly invalid signature placeholders rather than minting genuine receipts for unpaid discovery. Release request receipts only after confirmed settlement; an indeterminate settlement is not evidence that funds did not move.

The daily agent security beacon must reuse the canonical JWKS Ed25519 identity without rotation, with its own explicit daily-security-grounding domain prefix. It stays free even when manifest guard payments are active.

**Why:** The user requires a public session-entry trust anchor using the existing canonical key, with no new keypair or secret, and cross-protocol replay resistance. Bitcoin-tip observation is not consensus verification or payment evidence.

**How to apply:** Keep offline signature integrity separate from consumer freshness policy and independently pinned key trust. Cache both successful and failed tip reads briefly; unavailable telemetry must be explicitly degraded, never replaced by synthetic or expired successful data.
