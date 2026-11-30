---
name: SDK registry availability
description: Public SDK installation claims must distinguish three published packages from the source-only TypeScript SDK.
---

Only `bitcoin-stratigraphy-enterprise`, `bitcoin-stratigraphy-mcp-client`, and
`@bitcoinstratigraphy/agent-yield` are currently live on public registries.
Do not advertise `npm install @bitcoin-stratigraphy/sdk` as available until its
initial npm publication occurs; keep its source/workspace installation accurate.

**Why:** The user explicitly required this distinction in public SDK documentation.

**How to apply:** Verify registry releases before changing availability claims.
Preserve the two distinct npm scopes and do not infer publication from a local
build, package version bump, workflow configuration, or commit.
