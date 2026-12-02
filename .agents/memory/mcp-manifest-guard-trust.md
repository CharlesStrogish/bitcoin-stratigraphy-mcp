---
name: Guard receipt trust boundaries
description: Manifest versus context policy, historical beacon compatibility, zero-echo evidence limits and isolated guard payments.
---

The unconditional fail-closed verdict contract takes precedence over the optional `fail_on_concealment` flag: observed concealment must not authorize execution.

**Why:** The user explicitly requires any drift or concealment to return `RUG_PULL_DETECTED` and `allow_execution: false`, although the requested input also includes this optional flag.

**How to apply:** Preserve this rule when adding payment middleware or future clients; do not turn the flag into an execution bypass.

A whole-tool hash cannot reveal which individual field changed. Precise field mutation classifications require the signed pin's complete definitions; raw hashes support root and tool-level drift only.

**Why:** SHA-256 is one-way. Inventing a field-specific finding from only a changed digest would claim evidence the guard does not have.

**How to apply:** Keep signed baselines self-contained and verify them against the host's independently trusted issuer, not caller-provided keys or fetched URLs. A pin commits supplied definitions; it does not prove the third-party server's safety or future behavior.

Guard monetization is confined to the manifest and context REST guards. It must remain dormant without a public receive address and must not change the existing MCP/L402 payment behavior or require a wallet private key on the server.

**Why:** The user explicitly required an isolated, self-custody x402 layer with secret-free compatibility, while protecting existing payments and guard cryptography.

**How to apply:** Keep facilitator credentials distinct from wallet signing authority. Public Bazaar output examples are documentation, not paid results: use clearly invalid signature placeholders rather than minting genuine receipts for unpaid discovery. Release request receipts only after confirmed settlement; an indeterminate settlement is not evidence that funds did not move.

A failed x402 settlement may include `PAYMENT-RESPONSE` with `success: false`; this is failure metadata, not delivery of a signed guard receipt.

**Why:** The official middleware deliberately preserves this negative settlement response while discarding the buffered result.

**How to apply:** Require successful status and verified receipt before ingestion. Failure tests must check receipt/verdict non-delivery rather than assuming every payment-response header is absent.

The daily agent security beacon must reuse the canonical JWKS Ed25519 identity without rotation, with its own explicit daily-security-grounding domain prefix. It stays free even when manifest guard payments are active.

**Why:** The user requires a public session-entry trust anchor using the existing canonical key, with no new keypair or secret, and cross-protocol replay resistance. Bitcoin-tip observation is not consensus verification or payment evidence.

**How to apply:** Keep offline signature integrity separate from consumer freshness policy and independently pinned key trust. Cache both successful and failed tip reads briefly; unavailable telemetry must be explicitly degraded, never replaced by synthetic or expired successful data.

Additive beacon discovery extensions must remain compatible with authentic previously signed beacons, while the current builder advertises the expanded protocol.

**Why:** The user requires preservation of the existing step identifiers, fields, signing domain and fail-closed verification. Making newly advertised discovery fields mandatory would invalidate historical signatures at schema validation without any cryptographic failure.

**How to apply:** Keep extension fields optional for historical schema compatibility, retain existing action identifiers, and test both historical and expanded signed payloads. This does not waive consumer freshness or required-capability checks.

The context guard follows its explicit severity threshold, unlike the manifest guard's unconditional concealment prohibition. Bounded inspection must not report a clean default verdict after its Base64 candidate budget is exhausted.

**Why:** The user specified a separate context-ingestion policy with medium warnings allowed by the default high threshold. Silently skipping excess candidates would let padding bypass the bounded scan.

**How to apply:** Keep the contracts separate and preserve a high-severity exhaustion finding. Treat clean verdicts as bounded heuristic assessments, not a proof of complete injection resistance.

The context bundle digest deliberately excludes metadata; signed findings do not authenticate unrecorded metadata bytes. Caller-supplied identifiers remain labels, not authenticated identities.

**Why:** The user specified a content-only bundle formula together with zero-echo findings.

**How to apply:** Preserve that formula and distinguish exact content commitment from metadata assessment. Do not claim full-input binding, source authenticity, freshness or source safety from the offline signature alone.

The public drop-in Agent Skill uses user-supplied verbatim copy. Preserve its wording unless a later user request authorizes changes; mobile clipboard cleanup is limited to identical URL wrappers and escaped asterisks.

**Why:** The user explicitly supplied the complete skill text and allowed only those clipboard corrections, while requiring ordinary integrity checks without audit exceptions.

**How to apply:** Do not automatically reformat or editorialize that document. Verify its actual served UTF-8 bytes and keep its discovery signature separate from beacon and paid-guard signatures.
