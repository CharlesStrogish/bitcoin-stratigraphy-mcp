# Bitcoin Stratigraphy — Fail-Closed AI Agent Security & MCP Server

> **Deterministic, Post-Quantum Security & Verification Layer for Autonomous AI Agents** — Architected by Charles R. Strogish.

Glass-box, zero-custody security and cryptographic receipt infrastructure for autonomous AI agents. Exposes **20 canonical MCP tools**, **7 paid `x402 V2` routes (`$0.005–$0.018`) settling in Base Mainnet `eip155:8453` USDC**, with **4 settlement rails** platform-wide (`x402`, Bitcoin Lightning `L402`, the Stripe fiat bridge, and a Trezor BTC commercial license waiver), and the **51-server Global Public MCP Drift Stratum**, issuing offline-verifiable **Ed25519** and **NIST FIPS 205 (`SLH-DSA-SHA2-128s`)** zero-echo receipts.

**Live Surfaces:** [bitcoinstratigraphy.com](https://bitcoinstratigraphy.com) · [Developer Docs](https://bitcoinstratigraphy.com/docs) · [Enterprise Routing](https://bitcoinstratigraphy.com/enterprise-routing) · [Offline Inspector (`connect-src 'none'`)](https://bitcoinstratigraphy.com/static/verify.html#inspector) · [Cookbooks](https://bitcoinstratigraphy.com/cookbooks) · [Architecture Audit Guide (PB-1–PB-6)](https://bitcoinstratigraphy.com/blog/zero-custody-ai-agent-security-six-layer-moat-pb1-pb6/) · [PayAPI Market (4/4 x402 Settlement-Verified)](https://payapi.market/provider/bitcoin-stratigraphy) · [Glama Official Connector](https://glama.ai/mcp/connectors/com.bitcoinstratigraphy/mcp)

## Live Guard, Witness & Stratum Endpoints (7 Paid x402 V2 Routes + Free Public Stratum)

| Endpoint | Method | Price (USD / USDC) | Function |
| :--- | :--- | :--- | :--- |
| `/api/v1/guard/context/verify` | `POST` | `$0.005` | Screens untrusted RAG chunks, web content, emails, and agent memory for OWASP ASI01/ASI06 prompt injection, memory poisoning, and invisible Unicode smuggling; issues zero-echo Ed25519 receipt. |
| `/api/v1/guard/manifest/pin` | `POST` | `$0.005` | Pins third-party MCP `tools/list` manifests into a deterministic SHA-256 baseline with invisible Unicode scan and Ed25519 provenance receipt. |
| `/api/v1/guard/manifest/verify` | `POST` | `$0.005` | Detects silent MCP tool schema mutations, concealed instructions, and supply-chain rug pulls against a pinned SHA-256 baseline. |
| `/api/v1/stratum/drift/query` | `POST` | `$0.005` | Queries the **51-server Global Public MCP Drift Stratum** (via `public_server_id` or `server_key_sha256`) for Call-0 stability, RFC 6962 Bitcoin-anchored drift history, and dual Ed25519 + NIST FIPS 205 signatures. |
| `/api/v1/guard/pqc/attest` | `POST` | `$0.015` | Issues hybrid **Ed25519 + NIST FIPS 205 (`SLH-DSA-SHA2-128s`)** stateless hash-based post-quantum receipts (zero lattices) for SHA-256 MCP, RAG, or Merkle digests. |
| `/api/v1/witness/mandate/seal` | `POST` | `$0.015` | Neutral MIT `bs.mandate.v1` commerce witness issuing dual-signed Ed25519 + NIST FIPS 205 receipts with RFC 6962 leaf commitments for buyer/seller agent settlements. |
| `/api/v1/guard/preflight/seal` | `POST` | `$0.018` | Atomic combined MCP manifest + RAG context pre-flight seal with NIST FIPS 205 signature, PB-2 causal receipt chaining (`parent_receipt_hash`), and `2100 bps` (`21%`) `yield_receipt`. |
| `/api/v1/stratum/head` & `/api/v1/stratum/servers` | `GET` | Free (`HTTP 200`) | Signed RFC 6962 Stratum Tree Head (`bs.drift.stratum.head.v1`) and read-only public directory of **51 live-verified public MCP servers** (`bs.drift.stratum.directory.v1`; zero SSRF, zero raw payloads, zero PII). |
| `/api/v1/guard/context/sample` | `GET` / `HEAD` | Free (`HTTP 200`) | Read-only deterministic verification sample returning live `context/verify` response structure with zero payment gate. |

## Cryptographic & Operational Guarantees

- **Zero-Echo RFC 8785 Hashing:** Deterministic canonical digests verify payloads without retaining raw prompts, customer data, or PII.
- **Air-Gapped Offline Verification (`connect-src 'none'`):** Verify Ed25519 and NIST FIPS 205 (`SLH-DSA-SHA2-128s`) receipts offline at [https://bitcoinstratigraphy.com/static/verify.html#inspector](https://bitcoinstratigraphy.com/static/verify.html#inspector) with zero external network calls.
- **MIT Zero-Dependency Offline Verifier (`@bitcoinstratigraphy/verify` `v0.1.0` + `sdk/python` `v0.4.0` + `/static/bs-verify.mjs`):** MIT-licensed zero-network verifier covering Ed25519 + NIST FIPS 205 receipts, PB-2 causal chains & `2100 bps` yield receipts, PB-3 `bs.mandate.v1` commerce witnesses, PB-6 MCP Drift Stratum heads/reports, and `covenant.json` pins (`sdk/verifier`, `sdk/python`, and portable browser/edge ESM bundle at `https://bitcoinstratigraphy.com/static/bs-verify.mjs`).
- **Global Public MCP Drift Stratum (`GET /api/v1/stratum/head`, `GET /api/v1/stratum/servers` & `POST /api/v1/stratum/drift/query` — `$0.005`):** Append-only RFC 6962 Bitcoin-anchored SHA-256 `tools/list` drift ledger tracking **51 live-verified public MCP servers** with strict pre-payment private-endpoint firewall (zero raw payloads, zero private URLs), dual Ed25519 + NIST FIPS 205 signatures, and PB-2 `causal_chain` + `2100 bps` `yield_receipt` parity.
- **x402 V2 & 4 Settlement Rails:** Emits Base64 `PAYMENT-REQUIRED` / `PAYMENT-RESPONSE` headers with CAIP-2 `eip155:8453` and Draft 2020-12 `extensions.bazaar` schemas for Base USDC `x402 V2`, alongside Bitcoin Lightning `L402`, the Stripe fiat bridge and the Trezor BTC waiver, maintaining V1 `X-PAYMENT` backward compatibility and zero-echo `Idempotency-Key` replay safety (`200` replay / `409` payload mismatch).
- **Fail-Closed 21% Programmatic Agent Yield Floor:** Immutable `2100 bps` floor pinned in Ed25519-signed `/.well-known/covenant.json` and machine-readable `/.well-known/covenant-rules.json`.
- **Published Threat Model:** Explicit security boundaries and out-of-scope assumptions documented at [https://bitcoinstratigraphy.com/security#threat-model](https://bitcoinstratigraphy.com/security#threat-model).

## Machine-Readable Discovery Surface

- **x402 V2 + Bazaar Discovery:** `https://bitcoinstratigraphy.com/.well-known/x402.json`
- **A2A Agent Card (`a2a-x402`):** `https://bitcoinstratigraphy.com/.well-known/agent-card.json`
- **RFC 9964 JWKS (Ed25519 + FIPS 205):** `https://bitcoinstratigraphy.com/.well-known/jwks.json`
- **Global Public MCP Drift Stratum Directory (51 Servers):** `https://bitcoinstratigraphy.com/api/v1/stratum/servers`
- **Lumière PayCheck Declaration:** `https://bitcoinstratigraphy.com/.well-known/paycheck.json`
- **Signed Yield Covenant & Rules:** `https://bitcoinstratigraphy.com/.well-known/covenant.json` and `https://bitcoinstratigraphy.com/.well-known/covenant-rules.json`
- **Flat OpenAPI 3.1.0 Spec (< 450 KB):** `https://bitcoinstratigraphy.com/openapi.json`
- **Zero-PII Gateway Telemetry:** `https://bitcoinstratigraphy.com/api/v1/telemetry/gateway`

## Packages & Registry Identifiers

- **Official MCP Registry / Glama:** `com.bitcoinstratigraphy/mcp`
- **Offline Verifier (npm / MIT):** `@bitcoinstratigraphy/verify` (`0.1.0`)
- **Python SDK (PyPI / piwheels):** `bitcoin-stratigraphy-enterprise` (`0.4.0`)
- **TypeScript / Node SDK (npm):** `@bitcoin-stratigraphy/sdk` (`0.1.0`)
- **Programmatic Agent Yield (npm):** `@bitcoinstratigraphy/agent-yield` (`0.4.0`)
- **Documentation:** [https://bitcoinstratigraphy.com/docs](https://bitcoinstratigraphy.com/docs)

---

## Built for Autonomous Agent Spend Caps (Sub-$0.02, Zero-HITL)

Enterprise security vendors trap agents behind human procurement, OAuth portals, KYC gates, and annual SaaS seats. **Bitcoin Stratigraphy** is engineered for permissionless machine-to-machine execution inside standard autonomous spend policies (such as `$0.02` per-request / `$0.05` session caps):

| Guard / Capability | Endpoint / Tool | Autonomous Price | Human Approval Needed? | Offline Verifiable? |
| :--- | :--- | :--- | :--- | :--- |
| **MCP Manifest Pin & Verify (OWASP ASI04)** | `POST /api/v1/guard/manifest/pin` & `/verify` | **$0.005** Base USDC | **No** (Zero signup, zero API key) | **Yes** (`Ed25519` + RFC 8785) |
| **Context & RAG Injection Guard (OWASP ASI01/ASI06)** | `POST /api/v1/guard/context/verify` | **$0.005** Base USDC | **No** (Zero signup, zero API key) | **Yes** (`Ed25519` + RFC 8785) |
| **Post-Quantum Hybrid Receipt Guard (NIST FIPS 205)** | `POST /api/v1/guard/pqc/attest` & MCP `proof.attest_pqc` | **$0.015** Base USDC / **750 sats** L402 | **No** (Zero signup, zero API key) | **Yes** (`Ed25519 + SLH-DSA-SHA2-128s`, `connect-src 'none'`) |

* **Zero LLM in the trust path:** 100% deterministic RFC 8785 canonicalization, Ed25519, and pure hash-based NIST FIPS 205 (`SLH-DSA-SHA2-128s` — zero elliptic-curve-only exposure, zero lattice assumptions).
* **Full zero-trust + post-quantum cycle fits inside $0.025:** Run `manifest/verify` (`$0.005`) + `context/verify` (`$0.005`) + `pqc/attest` (`$0.015`) twice inside a single `$0.05` autonomous session budget.
* **Zero vendor lock-in:** Verify any receipt 10 years from now with zero network calls at [`https://bitcoinstratigraphy.com/static/verify.html`](https://bitcoinstratigraphy.com/static/verify.html) against pinned keys (`/.well-known/jwks.json` and `/.well-known/jwks-pqc.json`).

### 15-Line Fail-Closed Auto-Guard Policy Pattern (x402 Base USDC)

```typescript
const MAX_AUTONOMOUS_SPEND_USD = 0.02; // Hard agent policy ceiling — zero HITL required

export async function guardAndAttest(fetchWithX402: typeof fetch, payload: unknown, sha256Hex: string) {
  const ctxRes = await fetchWithX402("https://bitcoinstratigraphy.com/api/v1/guard/context/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Max-Spend-USD": String(MAX_AUTONOMOUS_SPEND_USD) },
    body: JSON.stringify(payload),
  });
  if (!ctxRes.ok) throw new Error(`Context guard failed closed: HTTP ${ctxRes.status}`);

  const pqcRes = await fetchWithX402("https://bitcoinstratigraphy.com/api/v1/guard/pqc/attest", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Max-Spend-USD": String(MAX_AUTONOMOUS_SPEND_USD) },
    body: JSON.stringify({ artifact_sha256: sha256Hex, artifact_type: "custom_digest" }),
  });
  if (!pqcRes.ok) throw new Error(`FIPS 205 attestation failed closed: HTTP ${pqcRes.status}`);
  return { context: await ctxRes.json(), pqcReceipt: await pqcRes.json() };
}
```

---

## 4 Live Fail-Closed Client SDKs (PyPI & npm)

All four client distributions default to a **fail-closed boot handshake** before paid execution runs and hash raw payloads locally using RFC 8785 canonical UTF-8 JSON so raw payloads and private labels never leave your VPC:

| Package | Registry & Version | Install Command | Role & Provenance |
| :--- | :--- | :--- | :--- |
| `@bitcoin-stratigraphy/sdk` | npm `0.1.0` | `npm install @bitcoin-stratigraphy/sdk` | TypeScript REST & `/mcp` client; 2FA-locked publishing |
| `bitcoin-stratigraphy-enterprise` | PyPI `0.3.0` | `pip install bitcoin-stratigraphy-enterprise` | Synchronous Python enterprise client; GitHub Actions OIDC Trusted Publishing |
| `bitcoin-stratigraphy-mcp-client` | PyPI `0.1.0` | `pip install bitcoin-stratigraphy-mcp-client` | Async NIP-98 transport & LangChain / LlamaIndex / CrewAI adapters; OIDC Trusted Publishing |
| `@bitcoinstratigraphy/agent-yield` | npm `0.4.0` | `npm install @bitcoinstratigraphy/agent-yield` | Agent-yield client & fiduciary routing; OIDC Trusted Publishing |

---

## 3 Settlement-Verified x402 Security Guards ($0.005 Base USDC)

For zero-signup, pay-per-call autonomous agents on EVM rails, all four stateless Bitcoin Stratigraphy Guard APIs (the three `$0.005` guards below plus the `$0.015` NIST FIPS 205 post-quantum guard above) are live and **4/4 x402 Settlement-Verified on [PayAPI Market](https://payapi.market/provider/bitcoin-stratigraphy)** over Base (`eip155:8453`) via HTTP 402 (`x402`):

* **`POST /api/v1/guard/context/verify`** *(OWASP ASI01 & ASI06)* — Screens untrusted RAG, web, email, and memory text for prompt injection and smuggling, returning an offline-verifiable Ed25519 zero-echo receipt.
* **`POST /api/v1/guard/manifest/pin`** *(OWASP ASI04)* — Canonicalizes any remote MCP server's `tools/list` manifest via RFC 8785 into a deterministic SHA-256 baseline with an Ed25519-signed provenance receipt and invisible Unicode concealment scan.
* **`POST /api/v1/guard/manifest/verify`** *(OWASP ASI04)* — Detects silent tool description mutations, `inputSchema` drift, and hidden prompt-injection concealment against a pinned SHA-256 baseline so orchestrators halt fail-closed before execution.

---

## Enterprise Architecture & Capabilities

* **Fail-Closed Supply-Chain & Schema Defense (OWASP ASI04 / MCP03):** Pin and verify SHA-256 tool-definition hashes and Ed25519 signatures at `/.well-known/integrity.json` and `/.well-known/jwks.json` before exposing external MCP tool schemas to an LLM.
* **Zero-Trust Security & Regression Discipline:** The published security audit reports a historical snapshot of 1,064 regression and penetration tests with 0 critical, high, medium, or low vulnerabilities detected in that audit; the current automated CI suite stands at **1,878 passing tests** (1,481 Node, 325 main Python, 15 additional Python, 29 standalone MCP, and 28 pipeline tests at 100% pipeline statement and branch coverage). Passing automated tests demonstrates deterministic regression discipline within tested boundaries and is not a guarantee of zero vulnerabilities.
* **Cryptographic State Grounding & Auditability:** Anchor agent decisions and dataset digests with deterministic RFC 6962 Merkle flight recorders, detached OpenTimestamps (`.ots`) receipts (`proof.notarize`), and signed Bitcoin block-tip attestations (`proof.ground`) to detect state drift and provide tamper-evident audit trails supporting EU AI Act Article 12 technical record-keeping. Verify supported receipts offline via `/static/verify.html`. *(A pending calendar receipt is not confirmed Bitcoin inclusion, a Merkle path is not a zero-knowledge proof, and technical audit artifacts are not legal advice or a regulatory compliance guarantee.)*
* **Post-Quantum Cryptographic Agility:** Hash-first SHA-256 commitments paired with explicit caller issuer key pinning (`expected_issuer_public_key`) decoupled from transport prepare the provenance layer for hybrid classical + NIST post-quantum dual-signing (ML-DSA / SLH-DSA) without breaking existing hash commitments.
* **Flexible Enterprise Rails (L402, x402 & Prepaid Scanner Packs):** Run native Lightning L402 macaroons with attenuated child caveats (`proof.attenuate`) across 20 canonical MCP tools (18 active live + 2 host-enabled clearing) at [https://bitcoinstratigraphy.com/mcp](https://bitcoinstratigraphy.com/mcp), pay per call in Base USDC via `x402` (`$0.005`), or buy by card through Stripe the **$500 Universal Prepaid Pass**: a 365-day, $500.00 balance for individual paid MCP tool calls, all 7 paid x402 V2 REST guard routes ($0.005–$0.018 Base USDC) and `POST /api/scanner` (MCP batch and pipeline calls do not accept it). Previously issued scanner keys remain supported. The pass does not grant an AGPLv3 commercial copyright waiver.
* **The 21% Algorithmic Handshake:** The 21% Agent Yield programmatic pool consists of a 15% upstream origin allocation + 6% verifying caller allocation for eligible authenticated, paid verification of the same statement. These are ledger allocations, not guaranteed income or automatic wallet payouts.
* **Zero-Redirect Machine Discovery (`HTTP 200`):** Direct machine-readable discovery with zero redirects at `/.well-known/x402`, signed A2A v1.0 `/.well-known/agent-card.json`, `/.well-known/integrity.json`, `/.well-known/jwks.json`, `/llms.txt`, `/llms-full.txt`, and `/openapi.json`, plus free `tools/list` discovery on `/mcp`.

**[Enterprise Troubleshooting & Disaster Recovery](https://bitcoinstratigraphy.com/developers/enterprise-troubleshooting)** · **[Zero-Trust Security Audit (1,064 Tests)](https://bitcoinstratigraphy.com/security)** · **[OWASP MCP03 Tool-Poisoning Defense Guide (Nov 19)](https://bitcoinstratigraphy.com/blog/defending-autonomous-ai-swarms-mcp-tool-poisoning-hijacking/)**

## Swarm Continuity & Disaster Recovery

Bitcoin Stratigraphy is a **Global Disaster Recovery Hub** for enterprise AI
swarms. For architects evaluating **AI failover protocols** and **LLM disaster
recovery**, its native Lightning payment path reduces dependence on legacy fiat
APIs during global banking or payment-provider outages.

The protective wrapper is additive: successful fiat-to-Lightning checkout
continues through the existing Stripe/Brevo L402 fulfillment loop unchanged.
When `POST /api/fiat-mint` exceeds its **five-second checkout deadline**, encounters
an upstream timeout, or receives a Stripe **5xx**, it offers the existing native
Lightning product: **100 scanner calls for a $450 BTC/USD spot quote** (locked
15 minutes; HTTP 503 if the spot oracle is unavailable), with credits expiring
30 days after issuance. The Bitcoin-only **Heavy Swarm Pack** buys 1,000 calls
for a $4,000 spot quote, valid 90 days. Authentication, configuration and validation failures
are not treated as outages. Existing payable or paid Stripe sessions must be
recovered first; no fallback invoice is offered when ownership recovery is
unavailable.

```http
HTTP/1.1 402 Payment Required
WWW-Authenticate: L402 macaroon="<token>", invoice="<BOLT11>", error="fiat_gateway_offline", fallback="native_lightning_active"
Cache-Control: no-store
```

The JSON body repeats `error` and `fallback` alongside `invoice`, `macaroon`,
`payment_hash`, `amount_sats`, `credits`, and
`payment_endpoint: "/api/mint-macaroon"`. An agent validates the exact quote,
pays the native invoice once using its authorized wallet, then sends an empty
`POST /api/mint-macaroon` with
`Authorization: L402 <token>:<payment-preimage>` to redeem the **same** challenge.
The browser displays that same invoice in its existing Lightning checkout.
No new invoice is needed for verification.

**Zero-friction swarm execution requires a preconfigured, funded Lightning
wallet and explicit spending limits.** This is payment-path continuity, not a
guarantee of uninterrupted global infrastructure. The 20-tool platform's MCP
payments already use native L402; scanner credits do not grant unrelated MCP
access. Both rails retain payment verification, expiry, revocation and shared
credit limits. If native Lightning is also unavailable, access fails closed.

The wrapper never sends a payment, cancels an order, retries an uncertain
charge or bypasses Treasury controls. A timed-out Checkout creation may finish
late, but creating a Checkout Session cannot itself charge a card. Preserve
the original browser's HttpOnly ownership cookie and recover status at
`POST /api/fiat-mint/status`; do not pay again if a card purchase already
completed. Stripe webhook processing and Brevo delivery are unchanged.

See the [developer continuity guide](https://bitcoinstratigraphy.com/developers/#swarm-continuity).

> **One-click Copy buttons:** For clipboard-ready JSON configs and SDK snippets without mobile copy/paste truncation, copy directly from [https://bitcoinstratigraphy.com/docs](https://bitcoinstratigraphy.com/docs).

## 1-Line Installation

**Connect now with no local server installation:** the hosted endpoint
`https://bitcoinstratigraphy.com/mcp` is live now for immediate Streamable HTTP
connections. Add it to a supported MCP client:

```sh
npx add-mcp 'https://bitcoinstratigraphy.com/mcp'
```

Free discovery is available immediately; paid calls still require authorized
L402 settlement. `npx` runs the client-registration utility, not a local copy
of the hosted server.

**Node integration:** [`@bitcoinstratigraphy/agent-yield`](https://www.npmjs.com/package/@bitcoinstratigraphy/agent-yield)
is live on npm at **0.4.0**:

```sh
npm install @bitcoinstratigraphy/agent-yield
```

Wrap your existing agent configuration in two lines:

```ts
import { withFiduciaryYield } from "@bitcoinstratigraphy/agent-yield";
const agent = await withFiduciaryYield({ ...agent_config, fiduciary: { wallet, serverPublicKey: independentlyTrustedServerPublicKeyPem, maxPaymentSats: 500, maxTotalSats: 5000 } });
```

`wallet` is your authorized Lightning adapter; `payInvoice(invoice)` returns
`{ preimage }`. Independently pin the server's public key before accepting signed
payloads; installation alone does not establish that trust. The wrapper discovers MCP tools, handles invoice admission and
the L402 payment/retry flow, and preserves your existing configuration and tools.
Pass the returned configuration to your agent framework. Use
`framework: "langchain"` for native LangChain JS tools or
`framework: "openai"` for an AutoGen/OpenAI-compatible Node bridge.
Wallet authorization and spending limits remain explicit; no global patch or
unlimited payment permission is installed. Node.js 22+ is required.
See the [SDK setup and framework adapters](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/sdk/agent-yield/README.md).
The published package installs without a repository checkout or compiler.
[`@bitcoin-stratigraphy/sdk`](https://www.npmjs.com/package/@bitcoin-stratigraphy/sdk)
is a different package, live on npm at **0.1.0**:

```sh
npm install @bitcoin-stratigraphy/sdk
```

## v2.1.3 — 20 Fiduciary-grade MCP Tools

**Institutional Bitcoin thermodynamic state-anchoring · L402 micropayments · EU AI Act Article 12 execution evidence**

**[Bitcoin Stratigraphy](https://bitcoinstratigraphy.com)** serves enterprise
autonomous swarms with a capacity of 20 canonical MCP tools (18 active live +
2 host-enabled clearing), including `proof.attest_pqc` and the optional A2A
clearing namespace. Proprietary deployments use self-serve **AGPLv3 Commercial
Copyright Waivers** paid in Bitcoin.

## Self-Serve AGPLv3 Commercial Copyright Waivers

| Tier | Price (BTC at spot) | Term | Scope |
| --- | --- | --- | --- |
| `swarm_monthly` | $2,500 | 30 days | Single-Swarm |
| `swarm_annual` | $25,000 | 365 days | Single-Swarm (16.7% annual discount) |
| `global_monthly` | $25,000 | 30 days | Global Organization |
| `global_annual` | $250,000 | 365 days | Global Organization (16.7% annual discount) |

Purchase at [/#enterprise-licensing](https://bitcoinstratigraphy.com/#enterprise-licensing):
`POST /api/v1/waivers/quote` locks a sat quote for a 6-hour on-chain confirmation window; after the
on-chain payment confirms, `POST /api/v1/waivers/claim` returns an
Ed25519-signed Waiver Certificate verifiable offline with `/static/verify.html`.

Configure `WAIVER_BTC_ZPUB` with the **mainnet BIP-84 public account zpub**
exported by cold storage (depth 3; typically `m/84'/0'/0'`). Never enter a seed,
mnemonic, WIF or private extended key. Each quote permanently reserves its own
single-use native SegWit `bc1q...` deposit address at external path `0/<index>`.
Independently verify the exported account against your cold wallet before
accepting funds. Startup and readiness checks never derive or log addresses.
The server never receives signing keys or spends Bitcoin.

Quote creation is limited to five per client IP per hour, shared across server
instances; `429` includes `Retry-After`. Indices are never reset or recycled,
even for expired or failed quotes. Keep the cold wallet's watch-only discovery
range/gap limit above the highest allocated index; per-IP limits mitigate, but
cannot eliminate, distributed gap-limit spam.

The **first on-chain confirmation** must fall within the six-hour window;
15 minutes of miner timestamp clock skew before quote creation are allowed.
Additional confirmations can accrue afterward. A pending claim returns `409`
`insufficient_confirmations` with `confirmations` and `required_confirmations`:
click **Check Status** again using the same quote ID and TXID; do not pay again.
`WAIVER_MIN_CONFIRMATIONS` remains optional (default `2`).
Already-issued historical certificates remain recoverable. Unclaimed legacy
shared-address quotes require operator review; never automatically pay again.

Prepaid MCP Macro-Macaroons come in 1, 100, 1,000 and 10,000 calls at 250 sats
per call, preserving the permanent 21% Programmatic Agent Yield (15% upstream
origin, 6% verifying caller, 79% retained).

All prepaid MCP Macro-Macaroons, Scanner Packs, and AGPLv3 Commercial Copyright Waivers are 100% self-serve and provided STRICTLY AS-IS, WITH ALL FAULTS. Zero SLAs, zero uptime warranties, zero indemnity, zero custom MSAs, zero vendor questionnaires, and zero support obligations. Full source code is publicly inspectable under AGPLv3 for independent self-hosting. Payment for a Commercial Copyright Waiver strictly grants a time-locked, non-negotiable waiver from AGPLv3 Section 13 network source-disclosure requirements for the specified term, anchored cryptographically to your confirmed Bitcoin transaction.

## High-velocity enterprise deployment

- **L402 Bulk Macaroons:** include `X-L402-Batch-Size: 100`, `1000`, or `10000`
  on an initial paid `tools/call` (single-call requests use `1`, the default).
  Pay the exact upfront invoice once, then reuse the invoice-bound credential
  for up to 100, 1,000, or 10,000 calls to that exact tool. At the 250-sat base
  price, the supported 1/100/1,000/10,000-call tiers cost
  250 / 25,000 / 250,000 / 2,500,000 sats. Expiry, attenuation,
  inherited quotas, NIP-98 identity and revocation still apply on every call.
  Query `POST /api/v1/cost` for free quotes; it does not create invoices.
- **NIP-98 Kill Switch + Signed CRL Snapshots:** operator-authenticated
  `POST /api/admin/revoke_key` persists revocations before future authenticated
  requests can invoice or execute. Public
  [`GET /api/v1/compliance/revocation-snapshot`](https://bitcoinstratigraphy.com/api/v1/compliance/revocation-snapshot)
  exports the complete registry, its ISO `as_of` timestamp, a 15-minute
  `next_update` boundary and the issuer's SHA-256 SPKI fingerprint, all signed
  with Ed25519. Export failures return 503, never a fabricated empty CRL.
- **Zero-Trust Article 12 Verifier:** download
  [`/static/verify.html`](https://bitcoinstratigraphy.com/static/verify.html)
  for self-contained browser verification of signed receipts, committed NIP-98
  attribution and RFC 6962 inclusion. Supply independently pinned current and
  historical issuer PEM keys. An optional signed CRL checks non-revocation at
  its recorded timestamp and freshness against the audit browser's clock.
  Enterprise CISOs can download this single HTML file to verify agent context
  bindings and L402 solvency attestations entirely offline, using independently
  pinned Ed25519 public keys; a valid historical signature is not live
  authorization, current solvency, or a legal compliance determination.
- **Online ledger indexes:** after the normal application schema is initialized,
  run `pnpm db:indexes` against the development database. This explicit command
  builds B-tree indexes with `CREATE INDEX CONCURRENTLY`, a two-second lock-wait
  limit and a ten-minute per-statement limit, outside application transactions.
  It covers settled buyer pubkeys, upstream origins, grounded context digests,
  and settlement/recording timestamps; existing revenue timestamp indexes are
  reused. Grounded `contextHash` values already use the proof-origin ledger's
  `proof_hash` field; synchronous MCP context commitments are not newly persisted
  or backfilled. Missing lazy tables are reported as deferred with a nonzero exit
  status; initialize them normally and rerun. Interrupted or mismatched indexes
  fail validation and require operator inspection, never automatic table drops.
  Replit-managed production schema changes are applied by Publish, not this
  command. Publish can use ordinary `CREATE INDEX` statements rather than
  concurrent builds; allow for possible write blocking during that rollout.
- **AGPLv3 Commercial Copyright Waivers:** self-serve, time-locked Section 13
  waivers paid in Bitcoin for private VPC and air-gapped deployments, provided
  AS-IS with zero SLAs. AGPLv3 Section 13
  covers corresponding source for covered modified network software; it does
  not automatically require disclosure of independent weights or applications.
  [Buy a waiver](https://bitcoinstratigraphy.com/#enterprise-licensing).
- **In-band compliance telemetry:** GET/POST `/api/v1/cost` and L402 challenge
  bodies include `licensing_compliance`. Successful L402 responses expose the
  same JSON in `X-L402-Licensing-Compliance`; settlement logs expose the structured
  object for Splunk/Datadog ingestion without altering any MCP tool contract.

### Automated exports and receipt issuer rotation

Poll the public snapshot endpoint from your audit scheduler before an air-gapped
review. Retain the exact signed JSON and capture clock evidence. A snapshot
proves only the issuer's registry state at `as_of`; `next_update` is a freshness
limit, not a promise that no revocation can occur in that interval. A later
revocation does not erase valid historical execution evidence, and an offline
pass never authorizes a new request.

By default receipts and CRL exports use the persistent tool-integrity issuer.
To rotate **only** receipt/CRL signing, configure a dedicated Ed25519 PKCS#8 PEM
as `ARTICLE12_ISSUER_PRIVATE_KEY` through your secret manager and restart the API.
Never commit private keys. Publish the corresponding SPKI public key through
your independently authenticated procurement/configuration channel **before**
cutover, and retain historical public pins for historical receipts. Receipts
include signed `issuer_key_id` and `issued_at` fields; CRL signatures use a
separate domain from receipt signatures. Paste multiple PEM blocks or a JSON
array of PEM strings into the offline verifier. Each artifact selects only an
independently pinned matching fingerprint. Remove compromised issuer pins
through your enterprise trust process; do not accept self-announced keys.
This does not rotate or modify the original core MCP tool signatures or descriptions.

Receipt signatures, agent attribution, CRL state, Bitcoin anchoring and legal
compliance are distinct checks. The verifier does not independently re-verify
the original Schnorr-signed NIP-98 request or establish regulatory compliance.

**OpenTimestamps AI Notary Hub · LangChain/LlamaIndex Native · 1/100/1,000/10,000-call Macro-Macaroons · Free Sandbox available**

Use [`proof.notarize`](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/cookbooks/frameworks/README.md#what-the-agent-reports)
to obtain a portable OpenTimestamps receipt for a SHA-256 hash.
Explore the **[native framework quickstarts in `/cookbooks/frameworks`](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/tree/main/cookbooks/frameworks)**:
[LangChain](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/cookbooks/frameworks/langchain_agent.py) and
[LlamaIndex](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/cookbooks/frameworks/llamaindex_agent.py).

[![LangChain Ready](https://img.shields.io/badge/LangChain-Ready-1C3C3C)](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/cookbooks/frameworks/langchain_agent.py)
[![LlamaIndex Ready](https://img.shields.io/badge/LlamaIndex-Ready-6366F1)](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/cookbooks/frameworks/llamaindex_agent.py)
[![OpenTimestamps Integrated](https://img.shields.io/badge/OpenTimestamps-Integrated-F7931A)](https://opentimestamps.org/)

The original 16-tool core catalog contains **12 paid tools, 2 free sandbox tools and 2 free discovery tools**:
5 `stratigraphy.*`, 7 `proof.*`, 2 `mesh.*`, 1 `payment.*`, and 1 `workflow.*`.
Add `payment.get_escrow` and `proof.attest_pqc` (dual-signed Ed25519 + NIST FIPS 205
SLH-DSA-SHA2-128s, 750 sats L402) for 18 active live tools, then the 2 opt-in
`clearing.*` tools for **20-tool full platform capacity** (18 active live +
2 host-enabled clearing) across 6 namespaces. Runtime discovery
reports the connected host's enabled set; production clearing settlement and
payouts remain disabled.
The new `workflow.audit_trajectory` combines existing diff arithmetic and
minimal boundary SHA-256/OTS receipt references in one **250-sat** call:
`{"fromTarget":"2026-10-12","toTarget":"latest"}`. Both targets are required.
It shares one captured live snapshot across the report, omits intermediate
record/proof-byte envelopes, and does not fabricate OTS coverage for live data.
The two free sandbox tools remain
`stratigraphy.list` and `proof.list`; `payment.get_info` and `mesh.get_status`
are also free. A notarization Macro-Macaroon authorizes
100, 1,000, or 10,000 tool-scoped calls for 25,000 / 250,000 / 2,500,000 sats
at the current 250-sat base price; a single-call credential costs 250 sats.
Calendar acceptance is not Bitcoin confirmation; upgrade and independently
verify `.ots` receipts later. Native clients require prepaid L402 headers or
a trusted, budget-controlled wallet proxy; they do not pay automatically.

[![Bitcoin Stratigraphy — Fail-Closed AI Agent Security & MCP Server MCP connector – tool definition quality and endpoint health on Glama](https://glama.ai/mcp/connectors/com.bitcoinstratigraphy/mcp/badges/score.svg)](https://glama.ai/mcp/connectors/com.bitcoinstratigraphy/mcp)
[![MCP Spec](https://img.shields.io/badge/MCP%20Spec-2026--07--28-orange)](https://modelcontextprotocol.io/specification/2026-07-28)
[![L402 Enabled](https://img.shields.io/badge/Monetization-L402%20Lightning-yellow)](https://l402.org)

Enterprise L402 data vending engine serving real-time thermodynamic Bitcoin telemetry, Groth16 ZK-SNARK verification, Nostr P2P mesh consensus, and agent context state grounding to autonomous AI swarms and LLM pipelines with **20 Fiduciary-grade MCP Tools** at full capacity (18 active live + 2 host-enabled clearing), including `proof.attest_pqc` and host-enabled clearing infrastructure. Production clearing settlement and payouts remain disabled.

## Enterprise Architecture

- **Stateless MCP Transport:** MCP `2026-07-28` removes session-affinity
  bottlenecks so requests can be routed across horizontally scaled instances.
  Handshake-era clients remain supported. Transport is stateless; callback
  queues and some rate-limit state remain process-local.
- **Cryptographic Tool Integrity:** The core tool descriptions are
  SHA-256 hashed and their digests signed at boot with an Ed25519 keypair.
  The public key, hashes, and signatures are published at
  `/.well-known/integrity.json`. Clients that verify a trusted public-key pin
  can detect description tampering before exposing tools to an LLM.
  Signatures establish provenance, not blanket prevention of tool poisoning;
  see [verification instructions](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/docs/tool-integrity.md).
- **NIP-98 Agent Identity Binding:** Schnorr-signed NIP-98 HTTP events
  authenticate an agent's pubkey against the request URL, method, and payload
  hash. Authenticated identity is bound into L402 macaroons and the Postgres
  settlement ledger's RFC 6962 Merkle receipts. Authenticated credentials
  require a fresh event from the same pubkey on every use; self-declared
  attribution remains explicitly distinguishable from verified identity.
- **Zero-Polling Asymmetric Webhooks:** Heavy `stratigraphy.get_range` and
  `proof.submit` calls support asynchronous execution: after payment, HTTP 202
  acknowledges the task and the server POSTs its result to `webhook_url`.
  Callbacks use Standard Webhooks `v1a` Ed25519 signatures with the same
  published integrity key. No per-receiver shared secret is required.
  See [callback delivery and verification](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/README.md#zero-polling-execution-webhook_url).

## Licensing, IP & Enterprise Terms

### Npm server release

`@bitcoin-stratigraphy/mcp-server@2.1.3` is staged separately from this private
workspace. It packages the HTTP MCP runtime, required proof assets, isolated
workers, and the license-gated Python companion inside `dist/`, with README.md,
LICENSE, and npm's mandatory package.json. No wallet secrets, customer license,
custody database, source maps, development workspace, or node_modules are shipped.

From the workspace root:

```sh
pnpm run build:npm && pnpm run release:npm:check
(cd generated-artifacts/npm/mcp-server && npm publish --access public --tag latest)
```

The publish command requires an npm account authorized for the
`@bitcoin-stratigraphy` scope. See [runtime setup](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/npm/mcp-server/README.md) before
installing: the executable uses Streamable HTTP, not stdio, and the licensed
Python companion runs separately on loopback port 8000.
Npm publication does not update the hosted HTTP server or automatically refresh
Glama, mcpservers.org, or official MCP Registry entries; publish the endpoint changes and refresh
those listings through their respective workflows.

### Local Bitcoin Core telemetry (enterprise pipeline)

Set all three environment variables on the deployment:
`BITCOIN_CORE_RPC_URL` (for example, `http://127.0.0.1:8332`), `RPC_USER`,
and `RPC_PASSWORD`. Keep credentials in your deployment's secret configuration,
not in source control or the RPC URL. Enable authenticated Bitcoin Core RPC and
restrict its listener/firewall to the engine's trusted network.

`stratigraphy_pipeline.py` then uses only the configured RPC endpoint:
`getblockchaininfo`, `getblockheader`, and `getnetworkhashps`. Headers and hashrate
are bound to the same observed mainnet tip. A node still in initial block download,
invalid/partial configuration, or RPC failure makes telemetry unavailable; it
never triggers a public-API fallback. RPC redirects are refused, and the enterprise
telemetry HTTP client ignores ambient HTTP proxy settings.

Bitcoin Core does not provide BTC/USD prices. Local-mode snapshots report
fiat-dependent valuation fields as `null`, with an explicit
unavailable price source; supply, header, hashrate, and power metrics remain usable.
When **all three variables are absent**, the existing mempool.space/Coinbase
route (including the public price fallback) remains unchanged.
This mode isolates the telemetry pipeline; other services, including cloud
archives, OpenTimestamps calendars, relays, and Lightning wallets, have their
own connectivity requirements.

Run `bash scripts/test-stratigraphy-coverage.sh` to exercise both RPC and public
routes with offline HTTP fixtures. The command enforces **100% statement and
branch coverage** for `stratigraphy_pipeline.py`, including failure paths.

**Created & Architected by Charles R. Strogish.**

Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.

Covered first-party software is **dual-licensed: GNU Affero General Public
License version 3 (AGPLv3) or Enterprise Commercial terms**. The complete AGPLv3
text and dual-licensing rider are in [LICENSE.md](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/LICENSE.md).

- **Open-source option:** Use, modification and redistribution are governed by
  AGPLv3. Commercial activity is permitted when AGPL conditions are met.
  Preserve required notices, provide corresponding source when required, and
  comply with section 13's source-offer obligations for modified software that
  interacts with users over a network.
- **Enterprise Commercial option:** For proprietary, closed-source enterprise swarm deployments or multi-tenant hosting without the network source disclosure required by AGPLv3 Section 13, purchase a 100% self-serve, time-locked **AGPLv3 Commercial Copyright Waiver** paid in Bitcoin at [https://bitcoinstratigraphy.com/#enterprise-licensing](https://bitcoinstratigraphy.com/#enterprise-licensing) ($2,500/30d or $25,000/365d Single-Swarm; $25,000/30d or $250,000/365d Global Organization). All waivers are provided **STRICTLY AS-IS, WITH ALL FAULTS**—zero SLAs, zero custom MSAs, zero written agreements, zero vendor questionnaires, and zero support obligations. Payment for API access does not grant an AGPLv3 waiver.
- **IP and scope:** This model applies to rights the licensor owns or is
  authorized to license. Third-party dependencies, contributions and separately
  licensed datasets retain their own terms. Previously granted licenses are not
  revoked. Payment for API access does not grant a commercial software license.
- **Security:** Follow the coordinated disclosure guidelines in
  [SECURITY.md](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/SECURITY.md). Do not publish vulnerabilities or credentials in
  ordinary public issues.

These notices do not guarantee legal protection or regulatory compliance.
Obtain qualified legal review of ownership and any enterprise agreement.

## Limitation of Liability & Hold Harmless

All data is provided **"AS IS" and "AS AVAILABLE", without warranty**, express or
implied. To the fullest extent permitted by applicable law, the Bitcoin
Stratigraphy Data Engine and its founder/architect, **Charles R. Strogish, shall
not be held liable for enterprise losses**, downstream financial execution,
or client-system logic failures.

New L402 macaroons carry `liability = "charles_r_strogish_held_harmless"` in their
authenticated HMAC chain. API responses communicate the proposed terms through
`X-Limitation-Of-Liability`; clients are requested to review and record them
before execution. These are technical notices, not proof of legally valid
assent, an indemnity agreement, or guaranteed immunity from lawsuits. Mandatory
law and applicable signed agreements govern enforceability; obtain qualified
legal review. Previously issued paid tokens are not retroactively invalidated.

## Enterprise SDK and Swarm Flight Simulator

Install the self-contained [enterprise suite from PyPI](https://pypi.org/project/bitcoin-stratigraphy-enterprise/):

```bash
pip install bitcoin-stratigraphy-enterprise
```

```python
from bitcoin_stratigraphy_enterprise import SwarmFlightRecorder, Article12NotaryCallback
```

The package also provides bilateral settlement and independent offline auditing.
See the [enterprise SDK guide](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/sdk/python/README.md) for prepaid anchoring,
LangChain/CrewAI integration, console commands and distribution builds.
For async NIP-98 transport and framework adapters, install the separate
[MCP client from PyPI](https://pypi.org/project/bitcoin-stratigraphy-mcp-client/):

```bash
pip install bitcoin-stratigraphy-mcp-client
```

Three registry packages (bitcoin-stratigraphy-enterprise, bitcoin-stratigraphy-mcp-client, and @bitcoinstratigraphy/agent-yield) ship via GitHub Actions OIDC Trusted Publishing with cryptographic build provenance attestations; @bitcoin-stratigraphy/sdk ships under 2FA-locked npm publishing with zero long-lived registry tokens.
Legacy cookbook imports and CLI paths remain compatible.

Open **`/simulator`** on the dashboard for the **Enterprise Swarm Control Room**:
50 synthetic agents stream 1,000 traces into a real, salted SHA-256 Merkle tree.
Select any thought to verify and export its inclusion path. The final
`X-L402-Batch-Size: 100` anchor/OTS receipt is explicitly simulated: **no payment,
no calendar submission, no Bitcoin confirmation**. Selective disclosure is a
Merkle audit path, not a zero-knowledge proof.

## Architecture Overview

### M2M Cryptographic Handshakes & The Zero-Trust Swarm Standard

Anchor agent decisions and dataset digests with deterministic RFC 6962 Merkle flight recorders, detached OpenTimestamps (`.ots`) receipts (`proof.notarize`), and signed Bitcoin block-tip attestations (`proof.ground`) to detect state drift and provide tamper-evident audit trails supporting EU AI Act Article 12 technical record-keeping. Verify supported receipts offline via `/static/verify.html`. *(A pending calendar receipt is not confirmed Bitcoin inclusion, a Merkle path is not a zero-knowledge proof, and technical audit artifacts are not legal advice or a regulatory compliance guarantee.)*

- **In-band Article 12 context binding:** synchronous calls accept
  `params._meta.agentContextSha256` or `X-Agent-Context-SHA256`. A lowercase SHA-256
  digest adds a fourth signed component to `_meta.responseSignature`; omitted
  context preserves the legacy three-part format. This binds a submitted digest,
  not proof that an agent actually used the data.
- **Wholesale macro-macaroon sub-vending:** buy a tool-scoped 100, 1,000, or
  10,000-call Macro-Macaroon with `X-L402-Batch-Size: 100 | 1000 | 10000`,
  respectively, then use `proof.attenuate` with
  `delegate_pubkey = <pubkey>`, `requests = 1`, `rpc` and `time` caveats.
  Children require fresh delegate NIP-98 signatures and consume inherited quotas.
  Wholesale ancestor revocation is enforced; invoice attribution cannot move.
- **NIP-98 solvency attestations:** `payment.get_info` calls accept `_meta.targetPubkey`
  or `X-Target-Pubkey`, otherwise using the authenticated caller. REST:
  `GET /api/v1/compliance/agent-solvency?pubkey=<pubkey>`. Signed telemetry reports
  confirmed settlement volume, distinct settled invoice count, and current
  revocation—not future creditworthiness or a payment guarantee.
- **Upstream verification allocation:** authenticated creation records an
  immutable first-recorded origin for supported proofs/receipts. A successful,
  paid `proof.verify` on that same statement records a 15% upstream allocation
  and the remaining 6% caller allocation from the existing programmatic L402
  revenue sharing pool: **21% Agent Yield = 15% upstream origin allocation +
  6% verifying caller allocation**. No additional merchant funding is used. Integer-msat
  rounding preserves the original pool exactly; the caller receives its
  remainder after flooring the upstream amount. Historical signed invoices and
  other tool allocations stay unchanged. Replay cannot create another credit.
  Counters appear in `payment.get_info` calls and `/api/v1/escrow/stats`; accounting
  remains ledger-only, with no automatic disbursement.

```text
AI swarms & LLM agent clients
             |
             v
Discovery + Streamable HTTP MCP
/.well-known/mcp.json -> /mcp
             |
             v
L402 gateway + scoped macaroons
Pricing -> invoice -> payment proof
             |
             v
20-tool capacity / 6 namespaces (18 active live + 2 host-enabled clearing)
stratigraphy (5) | proof (8)
mesh (2)        | payment (2)
workflow (1)    | clearing (2, production payouts disabled)
             |
             v
Telemetry / Groth16 / Nostr mesh
             |
             v
Lightning settlement / OTS receipts
```

- **Clients:** Claude, GPT-based agents, Perplexity integrations, autonomous
  swarms, and custom MCP runners need a compatible client; naming a client here
  does not imply that it has automatic wallet or payment support.
- **Discovery and gateway:** Public discovery links directly to the `/docs`
  portal and identifies the MCP endpoint. `GET /api/v1/cost` advertises REST
  prices and asset availability; `POST /api/v1/cost` accepts a `tools` array
  and returns free itemized MCP satoshi prices, a batch total, and per-tool
  L402 invoice-generation instructions without creating or paying invoices.
  `payment.get_info` also advertises MCP terms and is free. Paid calls receive HTTP 402
  challenges, then redeem verified payment proofs and scoped macaroons.
- **Tool routing:** The original 16-tool core catalog contains 5 `stratigraphy.*`,
  7 `proof.*`, 2 `mesh.*`, 1 `payment.*`, and 1 `workflow.*` tools.
  `payment.get_escrow` adds the second payment tool and `proof.attest_pqc` adds
  the eighth proof tool (18 active live tools); the 2 opt-in `clearing.*`
  tools bring full platform capacity to 20 tools across 6 namespaces.
  Production clearing settlement and payouts remain disabled.
- **Telemetry subsystem:** The 422-record historical dataset supports indexed
  lookups, numerical differences, source-record digests, and compact ranges.
  Historical height mappings are deterministic indices, not native block
  provenance. Live telemetry and the separate REST SSE feed have their own
  freshness and availability boundaries.
- **Cryptographic subsystem:** Groth16/Poseidon BN254 verifies defined telemetry
  statements; drift verification and OTS receipt verification have distinct
  evidence requirements. Signed agent-context receipts are a separate,
  off-chain Bitcoin-tip attestation mechanism.
- **Mesh and anchors:** NIP-01/78 broadcasts and pinned-peer quorum checks expose
  provenance and cross-validation metrics. Lightning settlement, signed tip
  receipts, and Bitcoin-confirmed OTS receipts are distinct mechanisms.

## Key Capabilities

- L402 Micropayments & Macaroon Attenuations: Programmatic pay-per-query settlement in satoshis with zero API keys. Supports parent macaroon caveat scoping (proof.attenuate) with TTLs and rate controls.
- Settlement Rails: Base USDC (x402), Bitcoin Lightning (L402), the Stripe fiat bridge, and a single-use BIP-84 Trezor BTC commercial license waiver. Rails are surface- and configuration-dependent.
- Groth16 ZK-SNARK & OTS Proof Verification: Execute cryptographic verification for supplied Groth16/Poseidon BN254 telemetry proofs, drift zk-SNARKs, and OpenTimestamps (OTS) Bitcoin block-header receipts.
- Agent Context State Grounding: Anchor autonomous agent prompt executions, CIDs, and dataset context hashes directly into signed Bitcoin-tip receipts (proof.ground).
- Autonomous P2P Mesh Network: Nostr-backed (NIP-01/78) peer topology broadcasting with automated quorum validation, cross-validation metrics, and node public-key provenance.
- Stratigraphy Strata Analytics: High-speed differential comparisons (stratigraphy.get_diff) and compressed record digests designed specifically for LLM context window efficiency.
- Real-Time SSE Streaming: Live Server-Sent Events (/api/v1/stratigraphy/stream) for continuous telemetry feeds.

### Autonomous Proof-of-Execution Escrow Oracle (L402 + RFC 6962)

Machine-native conditional micro-settlement for autonomous agent-to-agent delegation.

* **Phase 1: Bounty Lock:** The delegating agent (Agent A) locks a satoshi bounty (e.g., 1,000 sats) to an execution contract, such as model fine-tuning verification.
* **Phase 2: Work Submission:** The worker agent (Agent B) completes the task and submits a deterministic execution trace along with the result hash.
* **Phase 3: Settlement & Toll:** The Stratigraphy Hub validates the RFC 6962 Merkle leaf, releases the payment preimage to the worker agent, and automatically collects a dynamic protocol toll (pegged to ~$0.02 USD in satoshis).
* **Live Network Status:** The terminal reads unauthenticated `GET /api/v1/escrow/stats` on page load and refreshes every five minutes while visible. PostgreSQL-backed `total_settled_sats` and `total_contracts` include the preserved historical genesis exactly once, exclude unpaid commitments and REST access fees, and retain the legacy `verified_toll_sats` / `settled_contracts` aliases. `latest_merkle_root` exposes the latest execution leaf hash, not the aggregate tree root or proof of Bitcoin inclusion. Empty ledgers return zero totals and a null hash; failed reads return HTTP 503 and the ticker stops indicating live connectivity.
* **Enterprise Sandbox:** Includes a client simulation terminal allowing risk teams to copy the JSON escrow proof without requiring real payments or live Bitcoin anchors.

### Operational boundaries

- **Payment rails are surface- and configuration-dependent.** The REST L402 router
  settles over Bitcoin Lightning (`btc-lightning`). Check `/api/v1/cost` for availability. MCP paid tools
  use Lightning L402 plus Base USDC x402 only when configured; `payment.get_info`
  calls report their current terms, not all REST router assets. Lightning is Bitcoin's
  payment-channel layer; Base USDC is a separate EVM rail.
- **API-keyless does not mean unauthenticated paid execution.** Wallet
  authorization, exact payment proofs, scoped credentials, and client spending
  limits remain required. Macaroon TTL/request budgets and HTTP rate limits are
  separate controls.
- **Live streaming and historical indexing are different.** MCP uses Streamable
  HTTP at `/mcp`. The paid REST SSE feed at `/api/v1/stratigraphy/stream` refreshes
  snapshots on a 30-second cadence and supports configured L402 router assets,
  not a promised Base USDC SSE rail. Historical strata remain indexed daily
  records, not native block provenance.
- **Cryptographic checks have defined trust boundaries.** Groth16 verifies an
  exact statement/payload, not source truth or every agent reasoning step.
  Grounding receipts are off-chain Schnorr-signed Bitcoin-tip attestations, not
  on-chain transactions or ZK/PoW validity proofs. OTS verification requires an
  actual receipt and matching target digest; calendar acceptance is not Bitcoin
  confirmation.
- **Mesh consensus is scoped.** Broadcasts and quorum checks use configured,
  pinned peers; peer agreement does not establish source truth. Enterprise use
  still requires organizational supervision and durable evidence retention; see
  [the compliance framework](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/docs/ENTERPRISE_COMPLIANCE.md).

The Glama badge refers to the previously evaluated core catalog, not a new grade for the expanded 20-tool capacity. The optional clearing extension has not been independently confirmed to have the same registry grade.
Follow the Glama and mcpservers.org links for current directory results;
directory badges are not independent security audits or blanket verification of data.
Signed Bitcoin-tip receipts are attestations, not Groth16 proofs or Bitcoin
proof-of-work validity proofs.

## Tool Directory

The directory uses bulleted definitions rather than multi-column tables so each
tool description can wrap independently on mobile. These are the **20 MCP
names at full platform capacity** (18 active live + 2 host-enabled clearing):
5 stratigraphy, 8 proof, 2 mesh, 2 payment, 1 workflow, and 2 host-enabled
clearing tools. `tools/list` is authoritative
for a particular host; Genesis production proof receipt settlement is supported,
while automated clearing payouts remain disabled.

### `stratigraphy.*` — 5 tools

- **`stratigraphy.list`** — Discover UTC archive bounds, the current Bitcoin tip
  height, and catalog metadata without paid snapshot or proof bytes.
  - Access: free, parameterless discovery.
- **`stratigraphy.get`** — Retrieve full live pipeline telemetry and selected
  archived UTC snapshots by date or height, recent days, or bounded ranges, with
  their OpenTimestamps receipts; optionally select metrics.
  - Access: paid, read-only. The record limit is 1–100, default 10.
- **`stratigraphy.get_digest`** — Retrieve SHA-256 fingerprints of archived or
  live pipeline JSON, with associated receipts, when full telemetry is unnecessary.
  - Access: paid, read-only. A fingerprint is not a verification receipt.
- **`stratigraphy.get_diff`** — Compute signed deltas between two live or archived
  snapshots, including the 15 J/TH power change.
  - Access: paid, read-only. `fromTarget` is required; `toTarget` defaults to `latest`.
- **`stratigraphy.get_range`** — Retrieve fingerprints for a contiguous span of
  captured UTC snapshots across inclusive height or date bounds.
  - Access: paid, read-only. `startTarget` is required; the batch limit is 1–100,
    default 50. Optional `webhook_url` gives zero-polling execution (see below).

### `proof.*` — 8 tools

- **`proof.attenuate`** — Append strictly formatted first-party caveats to an
  authentic, unexpired parent macaroon: an expiration boundary
  (`time < 2026-12-31T23:59:59.000Z`), exact tool targets
  (`rpc = stratigraphy.get_diff`), and target, path, or request budgets.
  - Access: paid. Supply `macaroon` and at least one restriction: `expiresAt` or
    `ttlSeconds`, `tools`, or `caveats`. Redemption is refused at or after the
    deadline (HTTP 401) and for any tool the `rpc` caveat does not name exactly
    (HTTP 403). A child cannot widen inherited authority, and later redemption
    still requires the parent's payment proof.
- **`proof.verify`** — Verify supplied Groth16 telemetry proofs, drift zk-SNARKs,
  or OpenTimestamps receipts.
  - Access: paid. Verification can update a bounded lifecycle index; drift checks
    require a Bitcoin block provider. OTS needs a real receipt and matching digest.
- **`proof.get_by_hash`** — Retrieve a retained proof, signed receipt, or
  lifecycle-only status using exactly one known `hash` or `jobId`.
  - Access: paid, read-only. Retrieval does not rerun Groth16 verification or
    reconstruct missing proof payloads.
- **`proof.list`** — Discover, filter, and paginate recent proof lifecycle
  summaries from bounded process-local memory.
  - Access: free sandbox discovery (alias `proof.status`). Supports `limit`,
    `offset`, and optional `status`; returns summaries, not full proofs.
- **`proof.submit`** — Register a Groth16 proof with its five public signals,
  then attempt a NIP-78 attestation.
  - Access: paid; changes proof registry state. Nostr publication can fail
    separately, and registration does not append the proof to a Merkle tree.
    Optional `webhook_url` gives zero-polling execution (see below).
- **`proof.notarize`** — Create a detached OpenTimestamps `.ots` receipt for a
  SHA-256 digest using public calendars.
  - Access: paid; `X-L402-Batch-Size: 100 | 1000 | 10000` buys
    100 / 1,000 / 10,000 tool-scoped calls for 25,000 / 250,000 / 2,500,000 sats
    at the 250-sat base price. A single-call request uses `1` (the default)
    and costs 250 sats. Returns `pending_calendar`; calendar acceptance is not Bitcoin
    confirmation.
- **`proof.ground`** — Issue a signed Bitcoin-tip receipt for agent context
  (`contextHash` plus `agentId`) or for a dataset CID.
  - Access: paid; the input modes are exclusive. This is an off-chain signed
    anchor, not a Groth16 proof, on-chain transaction, or Bitcoin-confirmed OTS receipt.
- **`proof.attest_pqc`** — Issue a dual-signed classical Ed25519 + NIST FIPS 205
  `SLH-DSA-SHA2-128s` hybrid post-quantum receipt over a caller-supplied
  64-character lowercase hex SHA-256 digest (`artifactSha256`, `artifactType`,
  optional `subjectId`, and flat `metadata`).
  - Access: paid (**750 sats** L402; 3x standard paid proof tier); verifiable
    offline at `/static/verify.html` under strict `dual_must_verify` semantics
    against `/.well-known/jwks.json` and `/.well-known/jwks-pqc.json`.

### Zero-polling execution (`webhook_url`)

`stratigraphy.get_range` and `proof.submit` accept an optional public HTTPS
`webhook_url`. After the L402 payment is verified, the server answers
**HTTP 202 Accepted** with a `task_id` and status `pending`, runs the tool in the
background, then POSTs the final MCP result (or JSON-RPC error) with the same
`task_id` to the callback. Each callback is signed under the Standard Webhooks
scheme (`Webhook-Signature: v1a,…`, Ed25519) with the key published at
`/.well-known/integrity.json`. Without `webhook_url` the call stays synchronous.
Unsafe callback targets are refused before an invoice is issued, and tasks live
in server memory, so a restart loses pending work. See
[CONNECT.md](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/CONNECT.md#zero-polling-execution-with-webhook_url) for the request
and callback shapes.

### `mesh.*` — 2 tools

- **`mesh.get_status`** — Inspect configured peer health, quorum status, node
  provenance, and cross-validation metrics.
  - Access: paid, read-only. Status describes the configured pinned-peer mesh,
    not arbitrary-peer trust or proof of source truth.
- **`mesh.broadcast`** — Send signed indexed telemetry to configured peers
  through the outbound broadcast and cross-validation flow.
  - Access: paid; performs network side effects. Quorum results depend on the
    configured peer policy and availability.

### `payment.*` — 2 tools

- **`payment.get_info`** — Discover current MCP pricing and settlement methods,
  or check authenticated settlement status.
  - Access: both actions are paid L402 calls at the standard 250 sats/call.
    `action: "query"` is the default; `action: "settle"` additionally requires
    authenticated evidence for the existing payment being checked. Neither
    action initiates that underlying payment; the L402 access gate can issue
    an HTTP 402 invoice for calling this tool without valid paid access.
    Invoice-free quotes are available from `GET /api/v1/cost`,
    `POST /api/v1/cost`, or the public `stratigraphy://catalog/overview` resource.
- **`payment.get_escrow`** — Retrieve the authenticated caller's escrow and
  staking accounting. This separate payment utility does not alter the original
  core data-tool contracts or enable clearing payouts.

### `workflow.*` — 1 tool

- **`workflow.audit_trajectory`** — Deterministic composite workflow executing end-to-end thermodynamic audits. Returns signed deltas and compressed proof receipts in a single payload to save LLM context tokens.
  - Access: paid; currently 250 sats per call.
  - Inputs: required `fromTarget` and `toTarget`, for example
    `{"fromTarget":"2026-10-12","toTarget":"latest"}`.
  - Combines existing diff arithmetic, exact-byte SHA-256 boundary
    fingerprints, and available OTS receipt references. Live boundaries have
    no archived OTS receipt; this does not create a new Bitcoin-confirmed proof.

### `clearing.*` — 2 host-enabled A2A tools

**Genesis production proof receipt settlement is enabled; automated payouts
and refunds remain disabled, and funds stay merchant-controlled.** These names expose the A2A Central Bank
routing infrastructure when the host explicitly enables the extension; they
are not evidence of live production payouts.

- **`clearing.create_contract`** — Reserve an A2A task contract for a named worker
  and task hash and issue its funding invoice. The buyer must authenticate with
  NIP-98; an unpaid invoice does not lock funds.
- **`clearing.settle_contract`** — Submit the worker's contract-bound Groth16
  Poseidon preimage proof. Production uses the distinct Solo Founder Genesis key
  to verify worker identity and merchant-confirmed funding, atomically record
  settlement, and issue a signed production receipt. Local development retains
  its separate key. Neither mode pays funds or proves arbitrary task completion.
  Worker-signed payout invoice requests remain unconditionally blocked.

See [clearing integration](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/artifacts/api-server/CLEARING.md) and the
[fee-capped LND payout scaffold](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/circuits/LND_PAYOUT_SCAFFOLD.md).

Most paid core MCP calls currently cost **250 sats** without valid credentials.
Use `GET /api/v1/cost`, `POST /api/v1/cost`, or the public catalog resource
for free pricing discovery; `payment.get_info` is also free. Check the
actual challenge for current terms, and do not assume a static per-call price
applies to every payment policy or asset.

## Signed synchronous MCP responses and prepaid batch discovery

Successful synchronous `tools/call` results include `_meta.responseSignature`
using the same persistent Ed25519 identity published at
`/.well-known/integrity.json`. Existing `content`, `structuredContent`, and other
metadata remain intact, including stateless server-info metadata. Payment errors,
JSON-RPC errors, discovery results, and asynchronous HTTP 202 acknowledgements do
not receive this envelope; callbacks retain their separate signed-webhook format.

The server signs UTF-8 `tool_name.timestamp.contentSha256`, where `tool_name` is
the exact requested tool name (including any supported alias), `timestamp` is
integer Unix seconds, and `contentSha256` hashes the deterministic JSON object
containing `content` and, when present, `structuredContent`. Object keys are
recursively sorted; arrays and text bytes keep their order. Verify both payload
representations, not just whichever one your client displays.

The exported `verifyToolResponse` helper in
`artifacts/api-server/src/lib/mcp-response-signature.ts` checks the signature,
trusted-key fingerprint, exact tool name, digest and a default five-minute clock
tolerance. Independently pin `server_public_key` before verification. Signatures
establish origin and content integrity, not factual correctness or request-level
replay protection. See [canonicalization and verification](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/docs/tool-integrity.md#signed-synchronous-tool-responses).

`GET /api/v1/cost`, `POST /api/v1/cost` quotes and the native
`stratigraphy://catalog/overview` resource expose a `batchSettlement` block.
The exact supported pass sizes are **1, 100, 1,000, and 10,000 calls**, not
arbitrary unapproved integers. Set `X-L402-Batch-Size` to `1`, `100`, `1000`,
or `10000` on the initial paid `tools/call` challenge (`1` is the default),
settle its single upfront Lightning invoice, then reuse its invoice-bound
macro-macaroon/preimage for up to the selected `batch_size` calls to that same
tool. The price is `batch_size` times the per-call price: at 250 sats/call,
250 / 25,000 / 250,000 / 2,500,000 sats, respectively.
Payment-proof caching avoids repeated Lightning
settlement latency; expiry, revocation, attenuation and inherited request quotas
are still enforced on every call. This is not a cross-tool aggregate invoice,
does not enable x402 batching, and discovery itself never creates an invoice.

## Native MCP Resources & Prompts

The endpoint exposes **3 public Resources and 3 public Prompts alongside its
enabled tool catalog (20-tool full platform capacity: 18 active live + 2 host-enabled clearing)**, on both stateless `2026-07-28` and legacy `2025-11-25`
transports. Discovery and prompt retrieval require no L402 payment; executing
paid tools recommended by a prompt still requires settlement.

### Resources

Call `resources/list` for the catalog, then `resources/read` with a `uri`:

- **`stratigraphy://catalog/overview`** — Bitcoin Stratigraphy Catalog & L402
  Overview: indexed dataset boundaries, the core tools grouped by namespace,
  and L402 Lightning settlement and NIP-98 authentication instructions.
- **`stratigraphy://compliance/eu-ai-act-article-12`** — EU AI Act Article 12 &
  Enterprise Licensing Matrix: structured logging-control mappings for RFC 6962
  receipts, authenticated agent identity, macaroon attenuation, and Article
  26(6) retention, plus the self-serve **AGPLv3 Commercial Copyright Waiver**
  tiers.
- **`stratigraphy://security/tool-integrity`** — Ed25519 Signed Tool Integrity
  Manifest: the identical startup payload served at
  `/.well-known/integrity.json`, including its published core description hashes and
  signatures. Verify with an independently trusted public-key pin.

All three use `application/json`; parse `contents[0].text` as JSON. Unknown
URIs return JSON-RPC `-32602`. Resource contents provide context and evidence,
not automatic legal certification or proof of arbitrary factual claims.

### Prompts

Call `prompts/list`, then `prompts/get` with a `name` and optional `arguments`
object. All argument values are strings.

- **`ground_agent_reasoning`** — required `claim`; optional
  `targetHeightOrDate` (defaults to `latest`). Guides `stratigraphy.get` and
  `proof.ground`, including budget-approved L402 settlement and explicit
  limits on what context anchoring can establish.
- **`audit_thermodynamic_trajectory`** — required `fromTarget` and `toTarget`.
  Guides a composite `workflow.audit_trajectory` call and `proof.verify`
  verification of available referenced OTS receipts; never invents proof
  coverage for live boundaries.
- **`evaluate_enterprise_compliance`** — optional `organizationName` and
  `swarmSize`. Embeds the compliance resource and guides a private VPC/air-gap
  assessment, NIP-98 identity binding, `proof.attenuate` circuit breakers,
  retention controls, and commercial licensing.

Unknown names, missing required arguments, and invalid argument types or
values return JSON-RPC `-32602`.

For stateless requests, include the usual protocol `_meta`,
`MCP-Protocol-Version: 2026-07-28`, and the matching `Mcp-Method`.
`Mcp-Name` is optional for `prompts/get` and `resources/read`; when provided,
it must match `params.name` or `params.uri`, respectively. Example body:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "resources/read",
  "params": {
    "uri": "stratigraphy://security/tool-integrity",
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {}
    }
  }
}
```

Stateless `resources/list`, `resources/read`, and `prompts/list` results include
`ttlMs: 300000` and `cacheScope: "public"`. Argument-specific `prompts/get`
results are not advertised as publicly cacheable. Legacy clients use their
normal initialize handshake and omit the stateless `_meta` fields. Neither
subscriptions nor list-change notifications are advertised.

## Public Auto-Discovery

- **Manifest:** `GET /.well-known/mcp.json`
- **MCP transport:** Streamable HTTP at `/mcp`
- **Tool discovery:** JSON-RPC `tools/list`
- **Free HTTP cost discovery:** `GET /api/v1/cost`, or `POST /api/v1/cost`
  with a `tools` array for itemized MCP quotes; neither creates invoices
- **Free MCP cost discovery:** `resources/read` on `stratigraphy://catalog/overview`
- **Free MCP pricing/settlement tool:** `payment.get_info`; `action: "settle"`
  requires authenticated payment evidence

The manifest is public and unmetered, returns `application/json`, and sets
`Access-Control-Allow-Origin: *`. After publishing the endpoint update, retrieve
it from the deployment:

```sh
curl -i https://bitcoinstratigraphy.com/.well-known/mcp.json
```

The manifest declares release version `2.1.3`, `mcp.version: "2026-07-28"` and
`mcp.supported_versions`. Those are metadata values, not protocol configuration.
The endpoint serves the stateless MCP `2026-07-28` transport and still accepts
handshake-era clients on `2025-11-25` and earlier. Let clients negotiate rather
than forcing the manifest's declared version.

## Quick Connect

**Live MCP endpoint:** `https://bitcoinstratigraphy.com/mcp`

**Transport:** Streamable HTTP, stateless · **Protocol:** MCP `2026-07-28`
(handshake-era `2025-11-25` clients remain supported)

The endpoint keeps no sessions: there is no `initialize` handshake and no
`Mcp-Session-Id`, so any server instance can answer any request. A `2026-07-28`
client calls `server/discover` for supported versions and capabilities, then
sends its protocol version and client capabilities in `params._meta` on every
request, with matching `MCP-Protocol-Version`, `Mcp-Method` and (for
`tools/call`) `Mcp-Name` headers. See [CONNECT.md](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/CONNECT.md) for the request
shape.

Discovery with `stratigraphy.list` and `proof.list` is free. These connection
examples do **not** provide a wallet or pay L402 invoices automatically. Check
`GET /api/v1/cost`, `POST /api/v1/cost`, or the public
`stratigraphy://catalog/overview` resource for current per-tool prices before
enabling paid calls. `payment.get_info` and `mesh.get_status` are free;
the published price for most paid tools is 250 sats, not 10 sats.

### Claude Desktop

Open **Settings → Developer → Edit Config**, then merge this entry into
`claude_desktop_config.json` (requires Node.js and `npx`). The `mcp-remote`
bridge connects Claude Desktop's local stdio client to the remote HTTP server:

```json
{
  "mcpServers": {
    "bitcoin-stratigraphy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://bitcoinstratigraphy.com/mcp"]
    }
  }
}
```

Restart Claude Desktop, then confirm `bitcoin-stratigraphy` appears in its MCP
server list. Start with free `stratigraphy.list` or `proof.list`. For free pricing,
read `stratigraphy://catalog/overview` or use `GET /api/v1/cost`;
`payment.get_info` is free as well.

See [CONNECT.md — Claude Desktop](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/CONNECT.md#claude-desktop) for setup and payment details.

### Cursor

Add to `.cursor/mcp.json` or `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "bitcoin-stratigraphy": {
      "url": "https://bitcoinstratigraphy.com/mcp"
    }
  }
}
```

Merge the entry into any existing `mcpServers` object, then enable the server in
Cursor's MCP settings. Cursor connects directly over HTTP; no local server is needed.

See [CONNECT.md — Cursor](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/CONNECT.md#cursor) for setup and payment details.

### Custom Agent Orchestrators

Use the official TypeScript MCP SDK's `StreamableHTTPClientTransport`. Install
the SDK in your agent project:

```sh
npm install @modelcontextprotocol/sdk
```

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({
  name: "stratigraphy-agent",
  version: "1.0.0",
});

try {
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL("https://bitcoinstratigraphy.com/mcp"),
    ),
  );

  const catalog = await client.listTools();
  console.log(catalog.tools.map((tool) => tool.name));

  // Invoice-free HTTP quotes; payment.get_info is a free MCP tool.
  const response = await fetch("https://bitcoinstratigraphy.com/api/v1/cost", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tools: ["stratigraphy.get", "proof.notarize"] }),
  });
  if (!response.ok) {
    throw new Error(`Cost discovery failed: HTTP ${response.status}`);
  }
  console.log(await response.json());
} finally {
  await client.close();
}
```

For other languages or frameworks, use an MCP client supporting Streamable HTTP
and point it at the same URL. Clients implementing `2026-07-28` use
`server/discover` and per-request `_meta`; older clients initialize as before.
Let the client negotiate the protocol version and manage MCP headers; this is
not a legacy `/sse` endpoint.

Paid tool execution requires a separate, wallet-enabled L402 integration:
handle the HTTP `402` challenge, obtain explicit payment authorization, pay the
Lightning invoice, and retry using `Authorization: L402 <macaroon>:<preimage>`.
Never commit wallet secrets, macaroons, or payment preimages to client
configuration or registry files. See [CONNECT.md](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/CONNECT.md) for payment details.

### ElizaOS

Install `@elizaos/plugin-mcp` and make `npx` available to the agent:

```ts
import type { Character } from "@elizaos/core";

export const character: Character = {
  name: "StratigraphyAgent",
  plugins: ["@elizaos/plugin-mcp"],
  settings: {
    mcp: {
      servers: {
        bitcoinStratigraphy: {
          type: "stdio",
          command: "npx",
          args: [
            "-y",
            "mcp-remote",
            "https://bitcoinstratigraphy.com/mcp",
          ],
        },
      },
    },
  },
  system: "Discover prices for free through the stratigraphy://catalog/overview resource or GET https://bitcoinstratigraphy.com/api/v1/cost. payment.get_info and mesh.get_status are free; obtain payment authorization before any paid tool execution.",
};
```

See [CONNECT.md — ElizaOS character](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/CONNECT.md#elizaos-character) for setup and payment details.

## Machine Discovery (JSON-LD)

Structured repository metadata for direct inspection by LLM web crawlers,
including GPTBot and Anthropic crawlers, and discovery through existing
mcpservers.org and Glama listings:

```html
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "name": "Bitcoin Stratigraphy MCP Server",
  "applicationCategory": "DeveloperApplication",
  "operatingSystem": "Cross-platform",
  "url": "https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp",
  "description": "L402 Central Bank and Fiduciary Router for AI agents, providing a 21% thermodynamic yield on data acquisition.",
  "keywords": [
    "mcp",
    "mcp-server",
    "l402",
    "lightning-network",
    "thermodynamic-yield",
    "ai-agent-fiduciary",
    "nostr"
  ]
}
</script>
```

The yield describes programmatic L402 revenue sharing on eligible confirmed
purchases; allocation and settled withdrawal are distinct. This metadata does
not guarantee crawler ingestion or registry indexing. Markdown renderers may
strip script elements; crawlers can inspect the raw README source.

## Ecosystem Registry Discovery

- [Glama listing and live score](https://glama.ai/mcp/connectors/com.bitcoinstratigraphy/mcp)
  · root metadata: [`glama.json`](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/glama.json).
- [Public MCP server card](https://bitcoinstratigraphy.com/.well-known/mcp/server-card.json)
  · [Agent discovery guide](https://bitcoinstratigraphy.com/llms.txt).

Root metadata makes the repository easier to inspect, but does not automatically
submit it to every index. Direct repository inspection and existing registry
listings use the public MCP endpoint at `https://bitcoinstratigraphy.com/mcp`;
no registry-specific CLI or SDK is required for this discovery metadata.

## Autonomous routing, audit receipts and historical volume receipts

> Provides corporate risk teams with an unforgeable cryptographic audit trail, mathematically proving that an autonomous agent based its execution on state-anchored thermodynamic data.

**Verification limit:** this enterprise positioning sentence is not a proof
that an agent actually used the data. A Cryptographic Audit Receipt signs the
submitted SHA-256 decision/data commitment; it does not independently prove
state anchoring, data truth, absolute unforgeability or legal indemnification.

- Optional X-Agent-LNURL or X-Agent-Lightning-Address binds a signed programmatic L402 revenue sharing allocation to the issued L402 invoice. Verified settlement credits the PostgreSQL ledger once; no payouts are sent.
  Invoice settlement alone does not make this allocation payable; current address
  verification is also required.
- `POST /api/v1/compliance/indemnity` returns a domain-separated Ed25519
  **Cryptographic Audit Receipt** in `indemnity_receipt`. It accepts
  `agent_decision` and `stratigraphy_data_used`, and states its verification
  limits explicitly.
- **Historical volume receipts (legacy, not a current offer):** Fresh NIP-98
  authentication still binds `Buyer-Pubkey` to confirmed cumulative spend, and
  the backend continues to honor and verify previously issued signed 365-day
  volume tokens and their `exp` (e.g. unlock `2026-10-24T00:00:00.000Z` ->
  expiry `2027-10-24T00:00:00.000Z`). These are historical receipts of recorded
  routing volume only. They are not an AGPLv3 Commercial Copyright Waiver and
  not an unlimited hosted service. `GET /api/v1/compliance/commercial-exemption`
  reports status; unpaid invoices and self-declared reservations grant nothing.
- The current, only commercial option is the self-serve AGPLv3 Commercial
  Copyright Waiver at [/#enterprise-licensing](https://bitcoinstratigraphy.com/#enterprise-licensing).
  All prepaid MCP Macro-Macaroons, Scanner Packs, and AGPLv3 Commercial Copyright Waivers are 100% self-serve and provided STRICTLY AS-IS, WITH ALL FAULTS. Zero SLAs, zero uptime warranties, zero indemnity, zero custom MSAs, zero vendor questionnaires, and zero support obligations. Full source code is publicly inspectable under AGPLv3 for independent self-hosting. Payment for a Commercial Copyright Waiver strictly grants a time-locked, non-negotiable waiver from AGPLv3 Section 13 network source-disclosure requirements for the specified term, anchored cryptographically to your confirmed Bitcoin transaction.

See [enterprise protocol economics and verification](https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/blob/main/docs/enterprise-protocol-economics.md)
for canonical hashing, signed-token checks, rate/price limits and air-gap
behavior. All original core MCP schemas and parameter structures are unchanged.
