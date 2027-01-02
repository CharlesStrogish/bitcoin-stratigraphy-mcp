---
name: A2A discovery trust
description: Honest custom MCP binding, shared signing identity and isolation from legacy signature formats.
---

The A2A card describes the existing MCP interface through its custom transport
URI and may link the real OpenAPI document as REST discovery. Do not claim
native A2A JSON-RPC, gRPC, HTTP+JSON task messaging, streaming,
push notifications, or an extended card without implementing those services.
The user explicitly forbids inventing a fake `/a2a` endpoint.

**Why:** The user explicitly requires zero false production capability claims.

**How to apply:** Treat this card as signed discovery metadata, not permission to
add or relabel MCP execution endpoints. An OpenAPI pointer is not evidence of
native A2A task support.

Bind the card to the existing pinned MCP integrity signing identity, not an
independently configured Article 12 issuer. Keep its JCS/detached-JWS format
separate from all existing receipt, revocation, waiver and manifest signatures.

**Why:** The user requires unified domain trust and byte-for-byte preservation of
existing signature contracts and keys. Replacing old canonicalization with JCS
would invalidate historical verification.

**How to apply:** Reuse the already-loaded integrity key without new key or
secret creation. Compare public key identifiers and preserve independent client
pins; publishing a JWKS or a `jku` does not establish trust by itself.

The card is strict A2A v1.0: custom metadata goes in an advisory
`capabilities.extensions[]` entry, never on the root or a skill. The dashboard
discovery proxy checks the upstream media type, so change both together.
