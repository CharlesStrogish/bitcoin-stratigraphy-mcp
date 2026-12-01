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
