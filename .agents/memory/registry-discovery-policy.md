---
name: Registry discovery policy
description: Supported directories and public, protocol-neutral discovery behavior.
---

Current directory scope includes Glama, mcpservers.org, and Official MCP Registry
manifest/domain-verification support. Do not reintroduce other deprecated
directory-specific badges, verification endpoints, dependencies, or publication
configurations.

Official MCP Registry domain verification must use only a dedicated public key,
never the existing integrity identity or session secrets. Adding publication
metadata does not authorize registry publishing or production deployment.

**Why:** The user explicitly authorized Official MCP Registry support while
requiring key isolation and no publishing.

**How to apply:** Keep official-registry metadata additive and synchronized to
existing public discovery identity, and keep domain proof fail-closed.

The user confirmed the Glama listing has migrated to the enterprise
`com.bitcoinstratigraphy` domain. Use the supplied enterprise listing and its
dynamic score badge for current public profile links, not the former
Replit-based listing.

**Why:** The user confirmed the enterprise listing is active.

**How to apply:** Preserve ownership documents and historical audit evidence;
update current marketing links when touched.

**Why:** The user explicitly deprecated the former directory integration and
requested removal across the repository, including old documentation.

**How to apply:** Preserve the `com.bitcoinstratigraphy` registry identity,
all 16 canonical tool contracts, and existing Glama ownership documents.
Keep the generic public MCP server card, finite GET/HEAD discovery probes and
wildcard non-credentialed CORS: those are interoperability contracts, not
directory-specific features.

Preserve historical audit evidence exactly as recorded, including every file
tied to an OpenTimestamps receipt. Deprecated-directory text inside those
historical artifacts is an intentional exception to current-source cleanup.

**Why:** The user states immutable historical cryptographic integrity is
mandatory for the enterprise SLA; editing evidence would invalidate its receipt.

**How to apply:** Remove obsolete integration code and current marketing, but
never rewrite or delete historical audit bundles to obtain a zero-match scan.

SEP-2127 MCP cards describe static remote connectivity only: omit tool,
resource, prompt and runtime capability lists, credentials, and internal hosts.
Keep them additive and separate from legacy registry discovery; preserve legacy
payloads and headers byte-for-byte.

**Why:** The user explicitly requires minimal SEP-2127 domain discovery without
changing existing directory integrations or MCP execution contracts.

**How to apply:** Reuse public server identity and protocol metadata, and scope
any new caching or CORS behavior to the new documents rather than legacy routes.
