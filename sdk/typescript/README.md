# Bitcoin Stratigraphy TypeScript SDK

## Verified, digest-only notarization in five lines

Use an ESM Node application with your existing funded-wallet `payInvoice`,
durable `persistPreimage`, and independently provisioned Ed25519 SPKI PEM
`expectedIssuerPublicKey`. The callback controls whether to approve an invoice;
this SDK does not fund a wallet or impose a spending budget for you.

```ts
import { NotaryClient } from "@bitcoin-stratigraphy/sdk";
const client = new NotaryClient({ payInvoice, persistPreimage, expectedIssuerPublicKey });
await client.verifyHandshake();
const receipt = await client.notarize({ event: "agent-checkpoint" }, { label: "local-only" });
console.log(receipt.payloadSha256);
```

`notarize` hashes RFC 8785 canonical UTF-8 JSON **locally** and sends only
`{hash}` to the existing `proof.notarize` MCP tool. Neither payload nor label
is transmitted. A digest can still reveal low-entropy inputs through guessing;
“zero-PII” here means raw payloads and labels stay local, not guaranteed anonymity.
Calendar acceptance is not confirmed Bitcoin inclusion.

All existing REST/MCP exports and positional constructor arguments remain.
The MCP constructor accepts a fourth `HandshakeOptions` argument; `StratigraphyClient`
and the REST client accept these fields in their existing options object.
`enforceHandshake` defaults to **true** before paid execution. Legacy/custom
hosts lacking these discovery documents must explicitly set it to `false`;
that disables the boot guarantees, never an automatic fallback.
The new helpers `verifyCovenant`, `verifyToolIntegrity`, and `verifyHandshake`
are exported from both the root and `/mcp` entrypoints. A failed handshake
is latched for that client; create a new client after correcting trust configuration.

**Exact trust coverage:** Ed25519 server signatures cover **tool description
SHA-256 bytes only**, not tool names, timestamps, input schemas or the whole
manifest. The full covenant is verified as detached RFC 7515 EdDSA over
RFC 8785 JCS, with a non-relaxable **2100 bps** floor and split check.
`verifyToolIntegrity` returns `signedDescriptionHashes`, `signatureCoverage`,
`manifestSha256`, and `wholeManifestPinned`; the handshake also reports
`inputSchemasPinned` and `independentlyPinnedIssuer`. These are not security,
legal-compliance, investment-return or data-truth guarantees.

Optional independent pins:
- `expectedIssuerPublicKey`: Ed25519 SPKI PEM matching the fetched JWKS issuer.
  Fetching a key from the same untrusted host is discovery, not independent trust.
- `expectedManifestSha256`: SHA-256 of **raw HTTP manifest bytes**, including
  whitespace and startup timestamp; a restart can require deliberate re-pinning.
- `expectedToolSchemaHashes`: `{ [toolName]: sha256(JCS(inputSchema)) }`, checked
  against live, unpaid `tools/list`. Missing tools or mismatches raise
  `IntegrityViolationError`. Without these pins, schemas are **not** authenticated.

The handshake checks a boot snapshot; it does not physically prevent redeployment.
All declared signed descriptions must match live discovery. It does not pretend
the 17-entry signed manifest seals every tool in the larger runtime catalog.

Payments accept `l402Token: "<macaroon>:<preimage>"` **or**
`payInvoice(bolt11, nextAction)`. Existing one-argument wallet callbacks work.
Conflicting deterministic `next_action` instructions are rejected before payment;
legacy L402 challenges without that field remain supported. `persistPreimage`
(alias `onPreimage`) is awaited **after hash verification and before the retry**.
Without a hook, only in-memory proof retention is provided by `NotaryClient` and
the MCP client; supply durable storage for crash recovery. A failed hook blocks
retry. Wallet uncertainty and rejected retries do not trigger a second payment
for that invoice within the client lifetime. A rejected preconfigured token
never silently switches to a paying wallet. No wallet preimages are logged.

## Existing REST API and examples

## Licensing, IP & Enterprise Terms

Created & Architected by Charles R. Strogish.

Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
Dual-licensed under AGPLv3 or a separately executed Enterprise Commercial
License. See [LICENSE.md](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/sdk/typescript/LICENSE.md) for the complete terms. Commercial use is
permitted under AGPL when its conditions are met; proprietary deployments
that cannot satisfy applicable source-disclosure obligations require a
Commercial License from Charles R. Strogish. API payments do not grant
commercial software rights. Third-party and previously granted licenses
retain their own terms.

```ts
import { BitcoinStratigraphyClient, NwcWalletAdapter } from "@bitcoin-stratigraphy/sdk";

const client = new BitcoinStratigraphyClient({
  baseUrl: "https://your-node.example",
  wallet: new NwcWalletAdapter(yourNwcClient),
});

const latest = await client.getLatest();
```

This is the REST SDK. It discovers current terms, pays the selected L402
subscription invoice through the supplied wallet, caches the returned macaroon
and preimage until expiry, and reuses them for dataset and REST SSE requests.

The REST router supports `btc-lightning`, `l-btc`, and `taproot-assets` only
when enabled by server configuration; call `getCost()` (`/api/v1/cost`) to
inspect current available assets and terms. This REST client does not provide
Base USDC x402, and its rail support should not be inferred for MCP clients.
`subscribeStream()` connects to the paid REST
`/api/v1/stratigraphy/stream` SSE route, whose feed refreshes every 30 seconds;
that route is not an MCP transport, and no Base x402 support is promised for
SSE.

## Distribution

From the source repository, run `pnpm --dir sdk/typescript pack`. The package
builds before packing and includes only the runtime JavaScript, declarations,
and this README. Both the REST entry point (`@bitcoin-stratigraphy/sdk`) and
the MCP entry point (`@bitcoin-stratigraphy/sdk/mcp`) are exported. Check the
tarball contents before publishing; to publish publicly from the SDK directory,
run `pnpm publish` after setting the intended version and npm access.
Publishing is a separate maintainer action and has not been performed here.

If the full source repository is hosted on GitHub, pnpm can resolve the SDK
from its monorepo subdirectory without publishing it first:

```json
{
  "dependencies": {
    "@bitcoin-stratigraphy/sdk": "https://github.com/OWNER/REPOSITORY.git#path:/sdk/typescript"
  }
}
```

Replace `OWNER/REPOSITORY` with the real public repository URL, preferably
pinning a released commit/tag. This package has its own TypeScript configuration
and build dependencies, plus a `prepare` script for Git dependency installation.
pnpm 10 requires the consuming project's `pnpm-workspace.yaml` to authorize the
trusted Git package's build scripts with
`onlyBuiltDependencies: ["@bitcoin-stratigraphy/sdk"]`; otherwise it rejects
the Git dependency preparation. The Git source repository must include its
workspace manifest so pnpm can install the SDK's build dependencies there.
The autonomous-agent template instead ships a prebuilt versioned SDK archive,
so a standalone fork does not depend on a GitHub repository being available.