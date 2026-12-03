---
name: SDK registry availability
description: All four client SDKs are published; preserve distinct npm scopes and exact registry versions.
---

All four client packages are live on public registries (PyPI and npm).
`bitcoin-stratigraphy-enterprise` is published on PyPI at 0.3.0 and
`@bitcoin-stratigraphy/sdk` is published on npm at 0.1.0; it is no longer
source/workspace-only. The other published clients remain
`bitcoin-stratigraphy-mcp-client` and `@bitcoinstratigraphy/agent-yield`.

**Why:** The user confirmed both releases and required public documentation to reflect
all four available clients; the exact releases were also verified on their registries.

**How to apply:** Verify registry releases before changing availability claims.
Preserve the two distinct npm scopes and do not infer publication from a local
build, package version bump, workflow configuration, or commit.

Public provenance copy must distinguish the three GitHub Actions OIDC clients
(`bitcoin-stratigraphy-enterprise`, `bitcoin-stratigraphy-mcp-client`,
`@bitcoinstratigraphy/agent-yield`) from `@bitcoin-stratigraphy/sdk`, which uses
2FA-locked npm publishing with zero long-lived registry tokens.

**Why:** The user explicitly supplied this distinction and required the exact
provenance sentence across public SDK documentation.

**How to apply:** Preserve that distinction rather than claiming all four clients
use OIDC Trusted Publishing.
