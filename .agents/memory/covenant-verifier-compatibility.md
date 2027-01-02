---
name: Covenant verifier compatibility
description: Why new covenant.json fields must be nested, not top-level.
---

Published SDK verifiers recompute the covenant's `canonical_sha256` over every top-level key they do not explicitly exclude, so any new top-level key in covenant.json breaks already-shipped clients.

**Why:** The exclusion list is frozen inside released packages.

**How to apply:** Put new covenant metadata under `qualification_rules` (excluded from the digest, still signed). covenant-rules.json has no such constraint.
