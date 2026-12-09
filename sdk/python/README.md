# Bitcoin Stratigraphy: MCP Client SDK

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

## Install from PyPI

```bash
pip install bitcoin-stratigraphy-enterprise
```

[`bitcoin-stratigraphy-enterprise` 0.3.0](https://pypi.org/project/bitcoin-stratigraphy-enterprise/)
ships via GitHub Actions OIDC Trusted Publishing: zero long-lived registry tokens,
with cryptographic build provenance attestations.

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
