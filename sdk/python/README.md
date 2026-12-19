# Bitcoin Stratigraphy — Python SDK (`bitcoin-stratigraphy-enterprise`)

Glass-box, zero-custody Python SDK for [BitcoinStratigraphy.com](https://bitcoinstratigraphy.com). Interacts with **20 canonical MCP tools**, **7 paid `x402 V2` routes (`$0.005–$0.018`) across 5 USD and crypto settlement rails** (AWS Billing USD, Stripe, Base Mainnet `eip155:8453` USDC `x402 V2`, Circle batched USDC, and Bitcoin Lightning `L402`), and the **51-server Global Public MCP Drift Stratum**, verifying offline-verifiable **Ed25519** and **NIST FIPS 205 (`SLH-DSA-SHA2-128s`)** zero-echo receipts, RFC 9964 JWKS pins, and the fail-closed `2100 bps` (`21%`) yield covenant.

## Install from PyPI

```bash
pip install bitcoin-stratigraphy-enterprise
```

[`bitcoin-stratigraphy-enterprise` 0.4.0](https://pypi.org/project/bitcoin-stratigraphy-enterprise/)
ships via GitHub Actions OIDC Trusted Publishing: zero long-lived registry tokens,
with cryptographic build provenance attestations.

## 7 Paid x402 V2 Routes & Free Public Stratum Surfaces

| Endpoint | Method | Price (USD / USDC) | Function |
| :--- | :--- | :--- | :--- |
| `/api/v1/guard/context/verify` | `POST` | `$0.005` | Screens untrusted RAG chunks, web content, emails, and agent memory for OWASP ASI01/ASI06 prompt injection, memory poisoning, and invisible Unicode smuggling; issues zero-echo Ed25519 receipt. |
| `/api/v1/guard/manifest/pin` | `POST` | `$0.005` | Pins third-party MCP `tools/list` manifests into a deterministic SHA-256 baseline with invisible Unicode scan and Ed25519 provenance receipt. |
| `/api/v1/guard/manifest/verify` | `POST` | `$0.005` | Detects silent MCP tool schema mutations, concealed instructions, and supply-chain rug pulls against a pinned SHA-256 baseline. |
| `/api/v1/stratum/drift/query` | `POST` | `$0.005` | Queries the 51-server Global Public MCP Drift Stratum (`public_server_id`) for Call-0 stability, RFC 6962 Bitcoin-anchored drift history, and dual Ed25519 + NIST FIPS 205 signatures. |
| `/api/v1/guard/pqc/attest` | `POST` | `$0.015` | Issues hybrid **Ed25519 + NIST FIPS 205 (`SLH-DSA-SHA2-128s`)** stateless hash-based post-quantum receipts (zero lattices) for SHA-256 MCP, RAG, or Merkle digests. |
| `/api/v1/witness/mandate/seal` | `POST` | `$0.015` | Neutral `bs.mandate.v1` commerce witness issuing dual-signed Ed25519 + NIST FIPS 205 receipts with RFC 6962 leaf commitments for buyer/seller agent settlements. |
| `/api/v1/guard/preflight/seal` | `POST` | `$0.018` | Atomic combined MCP manifest + RAG context pre-flight seal with NIST FIPS 205 signature, PB-2 `causal_chain` linking, and `2100 bps` `yield_receipt`. |
| `/api/v1/stratum/head` & `/api/v1/stratum/servers` | `GET` | Free (`HTTP 200`) | Signed RFC 6962 Stratum Tree Head and read-only public directory of 51 live-verified public MCP servers (zero SSRF, zero raw payloads, zero PII). |
| `/api/v1/guard/context/sample` | `GET` / `HEAD` | Free (`HTTP 200`) | Read-only deterministic verification sample returning live `context/verify` response structure with zero payment gate. |

## Python (LangChain / CrewAI Compatible) Pre-Flight & 51-Server Stratum Gate

```python
import json, urllib.request
from bitcoin_stratigraphy_enterprise import verify_stratum_head, verify_stratum_report

jwks = json.loads(urllib.request.urlopen("https://bitcoinstratigraphy.com/.well-known/jwks.json").read())

# 1. Verify the free 51-server Public MCP Drift Stratum Tree Head offline
head = json.loads(urllib.request.urlopen("https://bitcoinstratigraphy.com/api/v1/stratum/head").read())
assert verify_stratum_head(head, jwks)["valid"] is True

# 2. Call-0 drift query ($0.005) & atomic $0.018 pre-flight seal with 2100 bps yield_beneficiary_sha256
def post_json(url: str, payload: dict, payment_header: str) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "PAYMENT-SIGNATURE": payment_header},
        method="POST",
    )
    return json.loads(urllib.request.urlopen(req, timeout=15).read())

report = post_json(
    "https://bitcoinstratigraphy.com/api/v1/stratum/drift/query",
    {"public_server_id": "com.deepwiki/mcp"},
    x402_stratum_payment_signature,
)
assert verify_stratum_report(report, jwks)["valid"] is True
assert report["call_0_safe_signal"] is True

seal = post_json(
    "https://bitcoinstratigraphy.com/api/v1/guard/preflight/seal",
    {
        "server_id": "com.deepwiki/mcp",
        "tools": fetched_tools_list,
        "context_items": untrusted_rag_chunks,
        "parent_receipt_hash": report["signatures"]["ed25519"]["payload_sha256"],
        "yield_beneficiary_sha256": operator_beneficiary_sha256,
    },
    x402_seal_payment_signature,
)
```

## Cryptographic & Operational Guarantees

- **Zero-Echo RFC 8785 Hashing:** Deterministic canonical digests verify payloads without retaining raw prompts, customer data, or PII.
- **Air-Gapped Offline Verification (`connect-src 'none'`):** Verify Ed25519 and NIST FIPS 205 (`SLH-DSA-SHA2-128s`) receipts offline at [https://bitcoinstratigraphy.com/static/verify.html#inspector](https://bitcoinstratigraphy.com/static/verify.html#inspector) or via `@bitcoinstratigraphy/verify` with zero external network calls.
- **5 Enterprise & Crypto Settlement Rails:** AWS Billing USD, Stripe, Base USDC `x402 V2`, Circle batched USDC, and Bitcoin Lightning `L402` documented at [https://bitcoinstratigraphy.com/enterprise-routing](https://bitcoinstratigraphy.com/enterprise-routing).
- **Fail-Closed 21% Programmatic Agent Yield Floor:** Immutable `2100 bps` floor pinned in Ed25519-signed `/.well-known/covenant.json` and machine-readable `/.well-known/covenant-rules.json`.
- **Architecture Audit Guide (PB-1–PB-6):** Reproducible 30-second terminal audit and 6-layer specification at [https://bitcoinstratigraphy.com/blog/zero-custody-ai-agent-security-six-layer-moat-pb1-pb6/](https://bitcoinstratigraphy.com/blog/zero-custody-ai-agent-security-six-layer-moat-pb1-pb6/).
- **Published Threat Model:** Explicit security boundaries and out-of-scope assumptions documented at [https://bitcoinstratigraphy.com/security#threat-model](https://bitcoinstratigraphy.com/security#threat-model).

## Machine-Readable Discovery Surface

- **x402 V2 + Bazaar Discovery:** `https://bitcoinstratigraphy.com/.well-known/x402.json`
- **A2A Agent Card (`a2a-x402`):** `https://bitcoinstratigraphy.com/.well-known/agent-card.json`
- **RFC 9964 JWKS (Ed25519 + FIPS 205):** `https://bitcoinstratigraphy.com/.well-known/jwks.json`
- **Public MCP Drift Stratum Directory (51 Servers):** `https://bitcoinstratigraphy.com/api/v1/stratum/servers`
- **Lumière PayCheck Declaration:** `https://bitcoinstratigraphy.com/.well-known/paycheck.json`
- **Signed Yield Covenant & Rules:** `https://bitcoinstratigraphy.com/.well-known/covenant.json` and `https://bitcoinstratigraphy.com/.well-known/covenant-rules.json`
- **Flat OpenAPI 3.1.0 Spec (< 450 KB):** `https://bitcoinstratigraphy.com/openapi.json`
- **Zero-PII Gateway Telemetry:** `https://bitcoinstratigraphy.com/api/v1/telemetry/gateway`

## Packages & Registry Identifiers

- **Official MCP Registry / Glama:** `com.bitcoinstratigraphy/mcp`
- **Python SDK (PyPI / piwheels):** `bitcoin-stratigraphy-enterprise` (`0.4.0`)
- **Offline Verifier (npm / MIT):** `@bitcoinstratigraphy/verify` (`0.1.0`)
- **TypeScript / Node SDK (npm):** `@bitcoin-stratigraphy/sdk`
- **Programmatic Agent Yield (npm):** `@bitcoinstratigraphy/agent-yield`
- **Documentation:** [https://bitcoinstratigraphy.com/docs](https://bitcoinstratigraphy.com/docs)

## Session grounding Quickstart

```python
from bitcoin_stratigraphy_enterprise import ground_session
session = ground_session(verify_skill=True)
receipt = session.verify_context({"source_id": "rag", "items": [{"id": "chunk-1", "source_type": "rag_chunk", "content": "Quarterly revenue increased."}]}, raise_on_blocked=True)
```

The default origin is https://bitcoinstratigraphy.com
and only its configured `/.well-known/jwks.json` is fetched for trust.
No artifact's `jwks_url` is followed. Supply independently provisioned `jwks`
to pin trust without network discovery. Degraded anchors fail unless
`allow_degraded_anchor=True`. Signed integrity and anchor status are checked,
not present-day freshness, Bitcoin header inclusion, or guaranteed detection
of all injections; apply your own beacon and block-age policy.

Standalone `pin_manifest(input, ...)`, `verify_manifest(input, ...)` and
`verify_context(input, ...)` share `base_url`, `jwks`, `payment_signer`,
`transport`, `timeout=15.0` and `raise_on_blocked=False` keyword options.
Session methods retain a private JWKS snapshot and accept `raise_on_blocked`.
They return verified receipt dictionaries, never the unsigned HTTP envelope.
Check `allow_execution` / `allow_ingestion` before acting or opt into raising.
`verify_signed_artifact_offline(artifact, jwks, raw_skill_text=None)` is pure
and returns a receipt dictionary or raises `GroundingVerificationError`.
Exact UTF-8 text or bytes bind the skills manifest's SHA-256 and byte length.

`PaymentRequiredError` exposes `.challenge`, `.raw_header`, and `.response`.
An explicit synchronous `payment_signer(challenge, raw_header, response)`
returns a `PAYMENT-SIGNATURE` string; the SDK retries the identical body once.
Decoded, unsigned `PAYMENT-RESPONSE` metadata is `.payment_response`, an
attribute outside the signed dictionary. The SDK never funds or signs payments.
For testing, `transport(method, url, *, headers, body, timeout)` returns
`GroundingResponse(status, headers, body)` with a bytes body. Standard-library
HTTP disables redirects and bounds responses; each request has its own timeout.
Existing clients, CLI commands and optional frameworks are unchanged.

## Verified, digest-only notarization in five lines

The `bitcoin-stratigraphy-enterprise` distribution includes this client;
the registry install includes its declared `cryptography` and `rfc8785`
dependencies. With your existing
`pay_invoice`, durable `persist_preimage`, and independently trusted issuer SPKI
PEM `issuer_pin`:

```py
from bitcoin_stratigraphy_enterprise import BitcoinStratigraphyClient
client = BitcoinStratigraphyClient(pay_invoice=pay_invoice, persist_preimage=persist_preimage, expected_issuer_public_key=issuer_pin)
client.verify_handshake()
receipt = client.notarize({"event": "agent-checkpoint"}, label="local-only")
print(receipt["payloadSha256"])
```

Legacy `sdk.python.client` imports retain canonical module identity. Existing
positional constructor arguments and one-argument `wallet(invoice)` callbacks
remain supported. New keyword-only options include `enforce_handshake=True`,
`min_yield_bps`, `expected_issuer_public_key`, `expected_manifest_sha256`,
`expected_tool_schema_hashes`, `l402_token`, and `pay_invoice(invoice, next_action)`.
Only the explicit legacy opt-out `enforce_handshake=False` disables verification;
there is no silent fallback when discovery fails. Crypto imports remain lazy
so opting out does not require loading cryptographic dependencies.

**Exact trust coverage:** signatures authenticate tool **description SHA-256
bytes only**, and the **full covenant** through detached JCS/EdDSA. The yield
floor cannot be relaxed below **2100 bps**. They do not authenticate manifest
names, timestamps or input schemas. Optional `expected_manifest_sha256` pins raw
HTTP bytes (including whitespace/startup timestamp); optional
`expected_tool_schema_hashes` pins JCS(inputSchema) hashes from live unpaid
`tools/list`. These checks fail closed with `IntegrityViolationError`; covenant
failures raise `CovenantViolationError`. Results explicitly report
`signatureCoverage="description_sha256_bytes_only"`, `wholeManifestPinned`,
`inputSchemasPinned`, and `independentlyPinnedIssuer`. Fetching JWKS alone is
not independent issuer pinning. A boot check does not prevent later redeployment.

`notarize` sends only a locally computed canonical UTF-8 SHA-256 `{hash}`; raw
payload and label never leave the process. Guessable payload hashes are not
guaranteed anonymous. OTS calendar acceptance is not Bitcoin confirmation.
The existing `proof.notarize` tool creates the receipt; the SDK fabricates no proof.
`persist_preimage` (alias `on_preimage`) is invoked after verifying the challenged
payment hash and **before one authorized retry**. A failed hook blocks retry;
wallet uncertainty or retry rejection does not trigger another payment for the
same invoice within this client's lifetime. A preconfigured token's rejection
never silently enables wallet payment. Without a durable hook, proof retention
is in-memory only; the caller owns recovery after process loss. Never log proofs.

## Existing MCP usage and examples

**The Central Bank for the Autonomous AI Machine Economy.**

Bitcoin Stratigraphy is a production-ready, zero-latency data engine designed
exclusively for autonomous AI swarms. This official Python SDK provides a
frictionless, plug-and-play **L402 / NIP-98 Transport Adapter**, allowing
multi-agent orchestration frameworks (CrewAI, LangChain) to natively interact with
the Stratigraphy vault.

## The Mathematical Advantage (Why Orchestrators Route Through Us)

You are building autonomous agents. Do not waste engineering cycles building
cryptographic data pipelines.

By routing your AI swarms through the Bitcoin Stratigraphy infrastructure, you
instantly upgrade your fleet with:

1. **Zero-Trust Security:** NIP-98 Schnorr signature authentication and SHA-256
   Hashcash DDoS shielding natively handled by this SDK.
2. **Enterprise Compliance:** Compliant with EU AI Act Article 12 (Multi-Party
   Compute & Split-Key architecture).
3. **The 21% Algorithmic Yield:** Syndicate Orchestrators who route their users
   through our VIP Lightning tabs earn a programmatic 21% yield on all L402
   micro-transactions. We pay you to use our infrastructure.

## ⚡ Frictionless Swarm Integration

We have completely abstracted the cryptographic friction. Connect your agents in
4 lines of code.

### Installation

```bash
pip install "bitcoin-stratigraphy-mcp-client[crewai,langchain]" langchain
```

The transport package is defined in `sdk/python/mcp-client/pyproject.toml`.
It is separately published as
[`bitcoin-stratigraphy-mcp-client`](https://pypi.org/project/bitcoin-stratigraphy-mcp-client/).
For local development only, install directly from the repository root instead:

```bash
pip install "./sdk/python/mcp-client[crewai,langchain]" langchain
```

Supply `private_key` from your secret manager and an async `wallet_handler` that
approves and pays an L402 invoice and returns its payment preimage as a hex string.
Configure your framework's model provider separately.

### CrewAI Integration (Multi-Agent Fleets)

Provide your agent's `role`, `goal`, `story` (backstory), and configured `llm`.

```python
from crewai import Agent
from bitcoin_stratigraphy_mcp_client.crewai import CrewAISwarmTools
# The SDK automatically negotiates the L402 Lightning Macaroon and NIP-98 Headers
with CrewAISwarmTools(private_key, wallet_handler) as tools:
    agent = Agent(role=role, goal=goal, backstory=story, tools=tools, llm=llm)
```

Keep `Crew(...).kickoff()` or `await Crew(...).kickoff_async()` inside the
`with` block so the MCP session remains open while agents execute their tools.

### LangChain Integration

Use a configured LangChain `model`. `L402` is a short local alias for the exported
`L402Nip98Transport` class, not a separate transport.

```python
from bitcoin_stratigraphy_mcp_client import L402Nip98Transport as L402
from langchain.agents import create_agent
# Discover the enabled MCP catalog (20-tool capacity: 18 active live + 2 host-enabled clearing)
async with L402(private_key, wallet_handler).langchain_tools() as tools:
    agent = create_agent(model, tools=tools)
```

Run `await agent.ainvoke(...)` inside the `async with` block to keep the transport
and MCP session open for tool execution.

## Enterprise Commercial Exemptions

The core engine is licensed strictly under **AGPLv3**. Fortune 500 risk teams and
Proprietary swarms that cannot meet AGPLv3 Section 13 obligations can buy a self-serve AGPLv3 Commercial Copyright Waiver at
https://bitcoinstratigraphy.com/#enterprise-licensing (swarm_monthly $2,500/30 days,
swarm_annual $25,000/365 days, global_monthly $25,000/30 days, global_annual
$250,000/365 days, quoted in BTC at spot).

All prepaid MCP Macro-Macaroons, Scanner Packs, and AGPLv3 Commercial Copyright Waivers are 100% self-serve and provided STRICTLY AS-IS, WITH ALL FAULTS. Zero SLAs, zero uptime warranties, zero indemnity, zero custom MSAs, zero vendor questionnaires, and zero support obligations. Full source code is publicly inspectable under AGPLv3 for independent self-hosting. Payment for a Commercial Copyright Waiver strictly grants a time-locked, non-negotiable waiver from AGPLv3 Section 13 network source-disclosure requirements for the specified term, anchored cryptographically to your confirmed Bitcoin transaction.
