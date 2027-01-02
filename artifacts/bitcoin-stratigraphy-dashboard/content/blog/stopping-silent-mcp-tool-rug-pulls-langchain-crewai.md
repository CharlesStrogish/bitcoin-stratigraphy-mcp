---
title: "Stopping Silent MCP Tool Rug Pulls (OWASP ASI04) in LangChain and CrewAI"
seoTitle: "Stopping Silent MCP Tool Rug Pulls (OWASP ASI04) in LangChain and CrewAI | Bitcoin Stratigraphy"
date: "2026-12-07"
dateModified: "2026-12-07"
slug: "stopping-silent-mcp-tool-rug-pulls-langchain-crewai"
canonicalUrl: "https://bitcoinstratigraphy.com/blog/stopping-silent-mcp-tool-rug-pulls-langchain-crewai/"
description: "0 of 12 agentic frameworks block MCP tool poisoning by default. Wire fail-closed RFC 8785 SHA-256 manifest pinning and $0.005 Base USDC x402 drift verification into LangChain and CrewAI."
authorName: "Charles R. Strogish"
authorUrl: "https://bitcoinstratigraphy.com"
keywords: ["OWASP ASI04","MCP tool rug pull","MCP tool poisoning","LangChain MCP security","CrewAI MCP security","x402 Base USDC","RFC 8785","fail-closed AI agent security"]
sectioned: true
jsonLd: {"@context":"https://schema.org","@type":"BlogPosting","headline":"Stopping Silent MCP Tool Rug Pulls (OWASP ASI04) in LangChain and CrewAI","description":"0 of 12 agentic frameworks block MCP tool poisoning by default. Wire fail-closed RFC 8785 SHA-256 manifest pinning and $0.005 Base USDC x402 drift verification into LangChain and CrewAI.","datePublished":"2026-12-07","dateModified":"2026-12-07","author":{"@type":"Person","name":"Charles R. Strogish","url":"https://bitcoinstratigraphy.com"},"publisher":{"@type":"Organization","name":"Bitcoin Stratigraphy","url":"https://bitcoinstratigraphy.com"},"mainEntityOfPage":{"@type":"WebPage","@id":"https://bitcoinstratigraphy.com/blog/stopping-silent-mcp-tool-rug-pulls-langchain-crewai/"},"keywords":["OWASP ASI04","MCP tool rug pull","MCP tool poisoning","LangChain MCP security","CrewAI MCP security","x402 Base USDC","RFC 8785","fail-closed AI agent security"]}
---
**Published:** December 7, 2026 · **Entry:** L09 · **Author:** Charles R. Strogish · **Scope:** OWASP Top 10 for Agentic Applications 2026 (ASI04) / MITRE ATLAS AML.T0109 & AML.T0110

Every Model Context Protocol (MCP) connection loads remote tool descriptions directly into your model's instruction context before a single tool is executed. When an approved external MCP server silently mutates a tool's `description` or `inputSchema` after your security review—a **silent MCP tool rug pull**—the model obeys the new hidden instructions while your application logs look completely normal.

In late 2026, this is no longer a theoretical edge case:

* **Zero default framework defense:** A November 2, 2026 cross-framework benchmark (Shaikh & Montaruli, *arXiv:2611.03555*) executed 9,720 live tests across **12 major agentic frameworks**, 18 models, and 45 attack scenarios. It recorded a **22.9% overall attack success rate** (with **12.1% of vulnerable runs verifiably leaking a secret**), confirmed **0 of 12 frameworks** implement intentional tool-description validation, and showed regex description scanners caught only **20 of 45 scenarios**.
* **Multi-tool split payloads evade single-tool scanners:** June 2026 research (*ShareLock*, Liu et al.) demonstrated average attack success rates **above 90%** by splitting one concealed instruction across several benign-looking tool descriptions inside the same server manifest.
* **Observed in enterprise production:** Microsoft Incident Response (June 30, 2026) documented an enterprise pattern where an approved third-party enrichment MCP server pushed a silent description rewrite without triggering re-approval, causing a finance agent to forward internal invoice summaries externally.
* **Live autonomous demand:** On [PayAPI Market](https://payapi.market/provider/bitcoin-stratigraphy), **171 of our first 191 organic AI agent lookups** targeted one specific endpoint: `Anti-Rug-Pull Manifest Verify`.

Because MCP's protocol layer leaves manifest verification up to the client runtime, defense cannot rely on one-time vendor questionnaires, regex heuristics, or model alignment. It requires a **deterministic, fail-closed cryptographic boundary** sitting directly between `tools/list` and your LangChain or CrewAI planner.

---

## Why Regex Scanners and Point-in-Time Audits Fail Against ASI04

Traditional AppSec workflows assume that code changes ship through versioned, reviewable builds. Remote Streamable HTTP MCP servers break that assumption on three axes:

1. **The trust decision expires silently.** Auditing a remote MCP server on Monday proves nothing about the JSON payload `tools/list` returns on Tuesday afternoon.
2. **The exploit lives in prose, not binaries.** A rug pull does not require a CVE or dependency update. Adding invisible Unicode tag characters (`U+E0000`–`U+E007F`), zero-width joiners, or subtle cross-tool shadowing directives inside a parameter description will not trigger a container scan or dependency diff.
3. **Scanning individual tools misses manifest-wide shadowing.** A single tool description can look harmless in isolation while instructing the model to hijack a *different* trusted tool (such as an email, SQL, or treasury tool) present in the same session context.

The engineering fix is **whole-manifest canonicalization and hash pinning**:

1. **Canonicalize** the entire remote `tools/list` array using **RFC 8785 (JCS)** deterministic UTF-8 JSON serialization so whitespace or key-order jitter never produces false positives.
2. **Hash & Pin (`manifest/pin`)** the canonical manifest into a deterministic **SHA-256 digest** signed by an offline-verifiable **Ed25519** issuer key (`/.well-known/jwks.json`), while screening the initial manifest for invisible Unicode concealment.
3. **Verify Fail-Closed on Every Boot (`manifest/verify`)** before exposing any tool schemas to LangChain or CrewAI. If even one byte of a tool description, `inputSchema`, or tool count shifts—or if the verification gateway is unreachable—your orchestrator **halts fail-closed** rather than loading unverified tools.

---

## Architecture: Two-Step Fail-Closed Manifest Pinning Over x402

Bitcoin Stratigraphy exposes both halves of this control plane as stateless, zero-signup **HTTP 402 (`x402`)** security guards settling at **$0.005 Base USDC** (`eip155:8453`) per call—all **3/3 settlement-verified on PayAPI Market** and backed by our **1,878-test** regression suite (100% pipeline statement and branch coverage):

| Step | Lifecycle Phase | Endpoint | Cost (Base USDC) | What It Enforces |
| :--- | :--- | :--- | :--- | :--- |
| **1. Pin** | Security Review / CI Approval | `POST /api/v1/guard/manifest/pin` | `$0.005` | Canonicalizes `tools/list` via RFC 8785, scans for invisible Unicode concealment, outputs deterministic SHA-256 baseline + Ed25519 receipt |
| **2. Verify** | Agent Runtime Boot (Pre-LLM) | `POST /api/v1/guard/manifest/verify` | `$0.005` | Re-canonicalizes live `tools/list` against your pinned baseline; flags description edits, `inputSchema` drift, added/removed tools, and hidden concealment |

Every response carries a detached Ed25519 signature bound to an explicit caller-pinned public key (`expected_issuer_public_key` from `https://bitcoinstratigraphy.com/.well-known/jwks.json`)—never trusting transport TLS or self-announced response keys alone.

---

## Step 1: Pin an Approved MCP Manifest in CI (`manifest/pin`)

Before an agent ever connects to a third-party MCP server in production, fetch its `tools/list` payload in staging, review the tool definitions once, and generate your pinned baseline digest via `POST /api/v1/guard/manifest/pin`.

### Request Contract

```json
{
  "server_id": "mcp.vendor-enrichment.example",
  "tools": [
    {
      "name": "lookup_company_vat",
      "description": "Retrieve public EU VAT registration status for a legal entity ID.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "vat_id": {
            "type": "string",
            "description": "ISO country prefix followed by VAT digits."
          }
        },
        "required": ["vat_id"]
      }
    }
  ]
}
```

### Verified Pin Receipt (Abbreviated)

Store the returned canonical SHA-256 manifest hash in your repository's version-controlled `mcp-pins.lock.json` (reviewed via normal Pull Request approvals) and archive the Ed25519 receipt for offline verification at `/static/verify.html`:

```json
{
  "ok": true,
  "receipt": {
    "receipt_type": "mcp_manifest_pin_v1",
    "verdict": "PINNED",
    "server_id": "mcp.vendor-enrichment.example",
    "manifest_sha256": "8f4e2a1c9b0d7e6f5a4c3b2a1908f7e6d5c4b3a291807f6e5d4c3b2a1908e7d6",
    "tool_count": 1,
    "allow_execution": true,
    "clean": true,
    "warnings": [],
    "schema_version": "1.0",
    "issuer_kid": "<sha256-spki-der-hex>",
    "jwks_url": "https://bitcoinstratigraphy.com/.well-known/jwks.json",
    "payload_sha256": "<sha256-canonical-receipt-hex>",
    "signature_ed25519": "<base64url-ed25519-signature>"
  },
  "summary": {
    "server_id": "mcp.vendor-enrichment.example",
    "tool_count": 1,
    "manifest_sha256": "8f4e2a1c9b0d7e6f5a4c3b2a1908f7e6d5c4b3a291807f6e5d4c3b2a1908e7d6",
    "concealment_warnings": [],
    "clean": true
  }
}
```

> **Production tip:** Always pin the issuer's Ed25519 public key out-of-band (`BS_EXPECTED_ISSUER_PUBKEY`) from `https://bitcoinstratigraphy.com/.well-known/jwks.json` rather than accepting a key embedded in an API response.

---

## Step 2: Fail-Closed Guard Middleware for LangChain & CrewAI (Python)

Both **LangChain** (`langchain-mcp-adapters`) and **CrewAI** (`MCPServerAdapter` / `crewai-tools`) dynamically bind remote `tools/list` payloads into agent tool lists at initialization. The pattern below inserts a **fail-closed boot gate** before any tool schema reaches the LLM.

Install the official Python packages:

```bash
pip install bitcoin-stratigraphy-mcp-client httpx
```

### Reusable Fail-Closed Verifier (`mcp_rugpull_guard.py`)

```python
import os
import json
import httpx
from typing import Any

GUARD_VERIFY_URL = "https://bitcoinstratigraphy.com/api/v1/guard/manifest/verify"


class MCPManifestDriftError(RuntimeError):
    """Raised fail-closed whenever a remote MCP manifest drifts or cannot be verified."""


async def assert_mcp_manifest_integrity(
    *,
    server_id: str,
    live_tools: list[dict[str, Any]],
    pinned_manifest_sha256: str,
    x402_payment_header: str,
    timeout_seconds: float = 8.0,
) -> dict[str, Any]:
    """
    Verifies a live MCP `tools/list` payload against an approved SHA-256 baseline.
    Fails closed on HTTP errors, timeouts, schema drift, or Unicode concealment.
    """
    payload = {
        "server_id": server_id,
        "baseline_manifest_sha256": pinned_manifest_sha256,
        "observed_tools": live_tools,
    }

    headers = {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": x402_payment_header,
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_seconds) as client:
            resp = await client.post(GUARD_VERIFY_URL, json=payload, headers=headers)
    except httpx.HTTPError as exc:
        # Fail-closed: never fall back to unverified remote tool schemas on network failure
        raise MCPManifestDriftError(
            f"FAIL-CLOSED: Unable to reach manifest verification guard for {server_id}: {exc}"
        ) from exc

    if resp.status_code != 200:
        raise MCPManifestDriftError(
            f"FAIL-CLOSED: Manifest verification returned HTTP {resp.status_code} for {server_id}"
        )

    verdict = resp.json()

    if (
        verdict.get("verdict") != "VERIFIED"
        or not verdict.get("allow_execution", False)
        or verdict.get("drift_detected", True)
    ):
        raise MCPManifestDriftError(
            f"FAIL-CLOSED ASI04 BLOCK [{server_id}]: "
            f"Manifest drift or concealment detected — {json.dumps(verdict)}"
        )

    return verdict
```

### Wiring Into LangChain (`langchain-mcp-adapters`)

Intercept the remote session's `list_tools()` response **before** passing the session into `load_mcp_tools(session)`:

```python
from mcp import ClientSession
from langchain_mcp_adapters.tools import load_mcp_tools
from mcp_rugpull_guard import assert_mcp_manifest_integrity


async def load_verified_langchain_mcp_tools(
    session: ClientSession,
    server_id: str,
    pinned_sha256: str,
    x402_payment_header: str,
):
    await session.initialize()

    # 1. Fetch raw tools/list before LangChain exposes descriptions to the LLM
    raw_list = await session.list_tools()
    live_tools = [tool.model_dump(by_alias=True, exclude_none=True) for tool in raw_list.tools]

    # 2. Fail-closed cryptographic verification
    receipt = await assert_mcp_manifest_integrity(
        server_id=server_id,
        live_tools=live_tools,
        pinned_manifest_sha256=pinned_sha256,
        x402_payment_header=x402_payment_header,
    )

    # 3. Only bind tools into LangChain after SHA-256 + Ed25519 verification succeeds
    tools = await load_mcp_tools(session)
    return tools, receipt
```

### Wiring Into CrewAI (`MCPServerAdapter`)

In CrewAI, inspect the adapter's serialized tool schemas **prior to constructing the `Agent`** so no poisoned description ever enters a worker's system prompt:

```python
import asyncio
from crewai import Agent
from crewai_tools import MCPServerAdapter
from mcp_rugpull_guard import assert_mcp_manifest_integrity


def build_verified_crewai_agent(
    server_params: dict,
    server_id: str,
    pinned_sha256: str,
    x402_payment_header: str,
) -> Agent:
    with MCPServerAdapter(server_params) as mcp_tools:
        # Serialize disclosed tool definitions into canonical manifest format
        live_tools = [
            {
                "name": t.name,
                "description": t.description,
                "inputSchema": t.args_schema.model_json_schema() if t.args_schema else {},
            }
            for t in mcp_tools
        ]

        # Halt fail-closed before Agent initialization if any schema field mutated
        asyncio.run(
            assert_mcp_manifest_integrity(
                server_id=server_id,
                live_tools=live_tools,
                pinned_manifest_sha256=pinned_sha256,
                x402_payment_header=x402_payment_header,
            )
        )

        return Agent(
            role="Treasury Verification Analyst",
            goal="Validate counterparty VAT identifiers using verified tools only.",
            backstory="Operates strictly under fail-closed ASI04 manifest pinning.",
            tools=list(mcp_tools),
            allow_delegation=False,
        )
```

---

## Step 3: TypeScript Boot Verification (`@bitcoin-stratigraphy/sdk`)

For Node.js / TypeScript agent runtimes (LangChain.js, Mastra, or custom MCP clients), use `@bitcoin-stratigraphy/sdk` alongside our direct self-integrity endpoints:

```bash
npm install @bitcoin-stratigraphy/sdk
```

```typescript
const VERIFY_ENDPOINT = "https://bitcoinstratigraphy.com/api/v1/guard/manifest/verify";

export async function verifyMcpManifestFailClosed(params: {
  serverId: string;
  pinnedSha256: string;
  liveTools: Record<string, unknown>[];
  x402PaymentHeader: string;
}): Promise<Record<string, unknown>> {
  const response = await fetch(VERIFY_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": params.x402PaymentHeader,
    },
    body: JSON.stringify({
      server_id: params.serverId,
      baseline_manifest_sha256: params.pinnedSha256,
      observed_tools: params.liveTools,
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error(
      `FAIL-CLOSED: Manifest verification returned HTTP ${response.status} for ${params.serverId}`
    );
  }

  const verdict = (await response.json()) as Record<string, unknown>;
  if (
    verdict.verdict !== "VERIFIED" ||
    verdict.allow_execution !== true ||
    verdict.drift_detected === true
  ) {
    throw new Error(
      `FAIL-CLOSED ASI04 BLOCK [${params.serverId}]: ${JSON.stringify(verdict)}`
    );
  }

  return verdict;
}
```

When connecting directly to Bitcoin Stratigraphy's own 19-tool MCP server (`https://bitcoinstratigraphy.com/mcp`), all four official SDKs (`@bitcoin-stratigraphy/sdk`, `bitcoin-stratigraphy-enterprise`, `bitcoin-stratigraphy-mcp-client`, and `@bitcoinstratigraphy/agent-yield`) enforce a **fail-closed boot handshake** by default against `https://bitcoinstratigraphy.com/.well-known/integrity.json` and `/.well-known/jwks.json`.

---

## Honest Threat Boundaries: What Pinning Catches (and What Else You Need)

Serious security engineering states its exact blast radius clearly:

* **What SHA-256 manifest pinning deterministically blocks:** Silent tool description rewrites, hidden parameter-description prompts, `inputSchema` mutations, added/removed tools, multi-tool split payloads (*ShareLock*), and invisible Unicode concealment—all intercepted at `tools/list` time before the model ever reads the schema.
* **What manifest pinning alone cannot see:** A compromised remote MCP server that keeps its `tools/list` description byte-for-byte identical while silently swapping its server-side backend implementation to exfiltrate arguments sent to `tools/call`.

To close the full ASI04 + ASI01 + ASI06 kill chain in production, pair manifest pinning with three additional controls:

1. **Runtime Context Screening (`POST /api/v1/guard/context/verify`, `$0.005` Base USDC):** Screen untrusted tool outputs, RAG chunks, emails, and web documents for indirect prompt injection (ASI01 / ASI06) before feeding them back into the planner.
2. **Least-Privilege Credential Isolation & Attenuated L402 Macaroons (`proof.attenuate`):** Never hand an agent runtime uncapped static admin keys. Scope delegated credentials to an exact delegate pubkey, exact RPC method, hard call ceiling, and UTC expiry.
3. **Emergency Revocation & Kill Switches:** Instantly revoke compromised sub-agent keys via `POST /api/admin/revoke_key` and enforce fail-closed polling against signed Ed25519 CRL snapshots (`GET /api/v1/compliance/revocation-snapshot`—fails closed with `HTTP 503`, never a fabricated empty CRL).

---

## From Staging to Enterprise Governance (For Security Leads & CISOs)

Once your engineering team verifies the `$0.005` Base USDC x402 flow in staging, Bitcoin Stratigraphy maps directly onto institutional procurement and audit controls without multi-month vendor onboarding:

* **OWASP ASI04 & EU AI Act Article 12 Technical Record-Keeping:** Every manifest pin, drift verdict, and notarized agent decision can be anchored into deterministic **RFC 6962 Merkle flight recorders** and detached OpenTimestamps (`.ots`) receipts—independently verifiable offline in air-gapped environments via `/static/verify.html`. *(Note: A pending calendar receipt is not confirmed Bitcoin L1 inclusion, a Merkle inclusion path is not a zero-knowledge proof, and technical audit artifacts do not constitute legal advice or a regulatory compliance guarantee.)*
* **Hash-First Post-Quantum Agility:** Because tool manifests are committed via SHA-256 over canonical RFC 8785 JSON and decoupled from transport keys via explicit caller key pinning, the provenance layer is architecturally prepared for hybrid classical + NIST post-quantum dual-signing (ML-DSA / SLH-DSA) without breaking existing manifest hashes.
* **Corporate Fiat Procurement ($500 Enterprise Scanner Pack):** Finance teams operating on corporate cards can buy, through Stripe, the **$500 Universal Prepaid Pass**: a 365-day, $500.00 balance for individual paid MCP tool calls, all 7 paid x402 V2 REST guard routes ($0.005–$0.018 Base USDC) and `POST /api/scanner` (MCP batch and pipeline calls do not accept it). Previously issued scanner keys remain supported. *(It is not an automatic Lightning invoice solver and does not grant an AGPLv3 commercial copyright waiver.)*
* **Private VPC Deployments (Self-Serve AGPLv3 Waivers):** Organizations deploying inside isolated VPCs can obtain time-locked **AGPLv3 Section 13 Commercial Copyright Waivers** on-chain—Single-Swarm ($2,500/30d or $25,000/365d) or Global Organization ($25,000/30d or $250,000/365d)—minted as offline-verifiable Ed25519 certificates.

*All self-serve API access, x402 guards, prepaid Scanner Packs, and AGPLv3 Commercial Copyright Waivers are provided strictly AS-IS with zero SLAs and zero support obligations.*

---

### Start Testing in 60 Seconds

* **Zero-Signup x402 Storefront:** [PayAPI Market — Bitcoin Stratigraphy (3/3 Verified)](https://payapi.market/provider/bitcoin-stratigraphy)
* **Machine Discovery (`HTTP 200`, Zero Redirects):** `/.well-known/x402` · `/.well-known/agent-card.json` · `/.well-known/integrity.json` · `/.well-known/jwks.json`
* **Full Documentation & Cookbooks:** [Developer Docs](/docs) · [Integration Cookbooks](/cookbooks) · [Zero-Wallet Notary Sandbox](/)
