---
title: "The Six-Layer Zero-Custody Stack: Auditing AI Agents Offline from Pre-Flight Seals to MCP Drift Memory"
seoTitle: "The Six-Layer Zero-Custody Stack: Auditing AI Agents Offline from Pre-Flight Seals to MCP Drift Memory | Bitcoin Stratigraphy"
date: "2026-12-18"
dateModified: "2026-12-18"
slug: "zero-custody-ai-agent-security-six-layer-moat-pb1-pb6"
canonicalUrl: "https://bitcoinstratigraphy.com/blog/zero-custody-ai-agent-security-six-layer-moat-pb1-pb6/"
description: "How to verify AI agent execution offline in 30 seconds: $0.018 atomic NIST FIPS 205 pre-flight seals, causal 2100 bps yield chains, MIT bs.mandate.v1 witnesses, and the Global Public MCP Drift Stratum."
authorName: "Charles R. Strogish"
authorUrl: "https://bitcoinstratigraphy.com"
keywords: ["AI agent security","MCP tool poisoning","OWASP ASI01","OWASP ASI04","NIST FIPS 205","x402 V2","EU AI Act Article 12","LangChain","CrewAI"]
sectioned: true
jsonLd: {"@context":"https://schema.org","@type":"BlogPosting","headline":"The Six-Layer Zero-Custody Stack: Auditing AI Agents Offline from Pre-Flight Seals to MCP Drift Memory","description":"How to verify AI agent execution offline in 30 seconds: $0.018 atomic NIST FIPS 205 pre-flight seals, causal 2100 bps yield chains, MIT bs.mandate.v1 witnesses, and the Global Public MCP Drift Stratum.","datePublished":"2026-12-18","dateModified":"2026-12-18","image":"https://bitcoinstratigraphy.com/og-image.png?v=20261218","author":{"@type":"Person","name":"Charles R. Strogish","url":"https://bitcoinstratigraphy.com"},"publisher":{"@type":"Organization","name":"Bitcoin Stratigraphy","url":"https://bitcoinstratigraphy.com","logo":{"@type":"ImageObject","url":"https://bitcoinstratigraphy.com/logo.png"}},"mainEntityOfPage":{"@type":"WebPage","@id":"https://bitcoinstratigraphy.com/blog/zero-custody-ai-agent-security-six-layer-moat-pb1-pb6/"},"keywords":["AI agent security","MCP tool poisoning","OWASP ASI01","OWASP ASI04","NIST FIPS 205","x402 V2","EU AI Act Article 12","LangChain","CrewAI"]}
---
**Published:** December 18, 2026 · **Entry:** L12 · **Author:** Charles R. Strogish · **Scope:** PB-1 through PB-6 / OWASP ASI01–ASI06 / NIST FIPS 205 / EU AI Act Article 12

## 1. Verifiable Math Over Trust-Me Security

Autonomous AI agents fail in production for three structural reasons: untrusted context hijacks tool execution (OWASP ASI01/ASI06), remote MCP servers silently mutate tool descriptions after Call 0 (OWASP ASI04 / MCP rug pulls), and mutable cloud logs cannot survive cross-vendor audits under EU AI Act Article 12. Across six consecutive production deployments (`PB-1` through `PB-6`) verified by `1,936` passing automated tests across 16 workspace packages on `BitcoinStratigraphy.com`, we replaced trust-me vendor claims with a zero-custody stack where every receipt, mandate, covenant, and drift head verifies 100% offline.

Every endpoint in this stack enforces strictly binary cryptographic facts, zero raw payload custody, and zero PII retention—never opaque heuristics or subjective trust scores.

## 2. The 30-Second Reproducible Terminal Audit (Run It Right Now)

You do not need an account, OAuth session, or API key to verify the live production guarantees. Run these four commands directly against `https://bitcoinstratigraphy.com`:

```bash
# 1. Fetch the free Ed25519-signed RFC 6962 Signed Tree Head (verify zero PII & zero private URLs)
curl -s https://bitcoinstratigraphy.com/api/v1/stratum/head | jq '{schema_version, stratum_log_length, stratum_merkle_root_sha256, pii_collected, payload_custody, private_urls_stored}'

# 2. Confirm the zero-network offline verifier ESM bundle contains 0 fetch( tokens
curl -s https://bitcoinstratigraphy.com/static/bs-verify.mjs | grep -c "fetch("

# 3. Audit the live A2A Agent Card completely offline with @bitcoinstratigraphy/verify
# (or paste it into https://bitcoinstratigraphy.com/static/verify.html#inspector under connect-src 'none')
curl -s https://bitcoinstratigraphy.com/.well-known/agent-card.json -o /tmp/agent-card.json
npx -y @bitcoinstratigraphy/verify inspect /tmp/agent-card.json --type a2a

# 4. Verify the pre-payment Private Endpoint Firewall (HTTP 400) vs public Call-0 x402 V2 challenge (HTTP 402, 5000 atomic USDC)
curl -i -s -X POST https://bitcoinstratigraphy.com/api/v1/stratum/drift/query \
  -H "Content-Type: application/json" \
  -d '{"public_server_id":"https://localhost:3000/mcp"}' | head -n 12

curl -i -s -X POST https://bitcoinstratigraphy.com/api/v1/stratum/drift/query \
  -H "Content-Type: application/json" \
  -d '{"public_server_id":"com.bitcoinstratigraphy/mcp"}' | grep -iE "^HTTP/|^payment-required:"
```

## 3. Architectural Breakdown: All Six Layers (PB-1 Through PB-6)

| Layer | Route / Surface | Atomic Price | Cryptographic Guarantee | Offline Verifier Function |
| :--- | :--- | :--- | :--- | :--- |
| **PB-1 — Atomic Pre-Flight Seal** | `POST /api/v1/guard/preflight/seal` | `$0.018` (`18000` micro-USD) | One-call MCP canonical manifest hash + OWASP ASI01/ASI04/ASI06 screening + dual Ed25519 & NIST FIPS 205 (`SLH-DSA-SHA2-128s`) seal | `verifyGuardReceipt` / `verifyAnyArtifact` |
| **PB-2 — Causal Receipt Chaining & 21% Yield** | All 7 paid routes (`bs.causal.v1` + `bs.yield.v1`) | `2100 bps` (`1050` / `3150` / `3780` micro-USD) | Optional `parent_receipt_hash` links multi-step runs into tamper-evident causal chains with signed `2100 bps` (`21%`) per-call yield accounting | `verifyCausalChain` / `verifyCovenantPin` |
| **PB-3 — Neutral Commerce Witness** | `POST /api/v1/witness/mandate/seal` & `GET /schemas/bs.mandate.v1.json` | `$0.015` (`15000` micro-USD) | MIT-licensed zero-PII cross-cloud commerce mandate witness anchored via RFC 6962 leaves `SHA-256(0x00 \|\| hex(mandate_sha256))` & OpenTimestamps | `verifyMandateWitness` / `verifyAnyArtifact` |
| **PB-4 — Zero-Dependency Offline Verifier** | `@bitcoinstratigraphy/verify`, `bs-verify` CLI, `sdk/python`, `/static/bs-verify.mjs` | Free (MIT) | Zero runtime dependencies, zero network calls; WebCrypto Ed25519 + pure-JS NIST FIPS 205 + RFC 8785 JCS + RFC 6962 across Node, edge, browser & Python | `verifyAnyArtifact`, `verifyCausalChain`, `verifyStratumHead`, `verifyStratumReport` |
| **PB-5 — Public Deterministic Inspector** | [`/static/verify.html#inspector`](/static/verify.html#inspector) | Free (MIT) | Paste-first, zero-SSRF, `connect-src 'none'` 3-mode browser workbench detecting invisible Unicode smuggling (`U+202E` Bidi, `U+E0000–U+E007F` Tags), A2A `a2a-x402` gaps & receipt tampering | `inspectMcpManifest`, `inspectA2aAgentCard`, `verifyAnyArtifact` |
| **PB-6 — Global Public MCP Drift Stratum** | `GET /api/v1/stratum/head` (free) & `POST /api/v1/stratum/drift/query` | `$0.005` (`5000` micro-USD) | Append-only RFC 6962 hash-chained `tools/list` history with MCP `2026-07-28` canonical tool sorting & pre-payment Private Endpoint Firewall (zero raw payloads, zero private URLs) | `verifyStratumHead`, `verifyStratumReport` |

## 4. Production Integration: Python (LangChain / CrewAI) & Node.js Pre-Flight Gate

### Python (LangChain / CrewAI Tool Pre-Flight Wrapper)

Query `POST /api/v1/stratum/drift/query` at Call 0 (`call_0_safe_signal`) and obtain an atomic dual-signed `POST /api/v1/guard/preflight/seal` receipt before executing a sensitive tool—failing closed if `call_0_safe_signal` is `false` or offline verification fails:

```python
import hashlib
import json
import urllib.request

BASE = "https://bitcoinstratigraphy.com"


def preflight_tool_gate(
    public_server_id: str,
    tools: list[dict],
    untrusted_context: str,
    aws_or_x402_headers: dict[str, str],
) -> dict:
    """Fail-closed Call-0 Drift Stratum check + PB-1 Atomic Pre-Flight Seal."""
    # 1. Call-0 Global Public MCP Drift Stratum query ($0.005 / 5000 micro-USD)
    stratum_req = urllib.request.Request(
        f"{BASE}/api/v1/stratum/drift/query",
        data=json.dumps({"public_server_id": public_server_id}).encode("utf-8"),
        headers={"Content-Type": "application/json", **aws_or_x402_headers},
        method="POST",
    )
    with urllib.request.urlopen(stratum_req, timeout=10) as resp:
        stratum = json.loads(resp.read().decode("utf-8"))

    if not stratum.get("call_0_safe_signal", False):
        raise RuntimeError(
            f"Call-0 blocked: server {public_server_id} flagged {stratum.get('status')}"
        )

    # 2. PB-1 Atomic Pre-Flight Seal ($0.018 / 18000 micro-USD)
    seal_payload = {
        "server_id": public_server_id,
        "tools": tools,
        "context": untrusted_context,
        "parent_receipt_hash": stratum["signatures"]["ed25519"]["payload_sha256"],
    }
    seal_req = urllib.request.Request(
        f"{BASE}/api/v1/guard/preflight/seal",
        data=json.dumps(seal_payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **aws_or_x402_headers},
        method="POST",
    )
    with urllib.request.urlopen(seal_req, timeout=15) as resp:
        seal = json.loads(resp.read().decode("utf-8"))

    if seal.get("verdict") != "CLEAN" or not seal.get("allow_execution", False):
        raise RuntimeError(f"Pre-flight seal blocked execution: {seal.get('verdict')}")
    return seal
```

### Node.js / CI Pipeline Gate (100% Offline, Zero Network Calls)

Fail CI builds immediately on invisible Unicode smuggling (`U+202E` Bidi overrides, `U+E0000–U+E007F` Tags) or unpinned MCP `tools/list` drift using `@bitcoinstratigraphy/verify` (zero runtime dependencies):

```javascript
import { readFileSync } from "node:fs";
import { inspectMcpManifest } from "@bitcoinstratigraphy/verify";

const manifest = JSON.parse(readFileSync("mcp-tools-list.json", "utf8"));
const expectedSha256 = process.env.PINNED_MCP_MANIFEST_SHA256;

const report = await inspectMcpManifest(manifest, { expectedSha256 });
if (!report.clean || (expectedSha256 && !report.pin_match)) {
  console.error("MCP CI gate failed:", report.threat_codes, report.manifest_sha256);
  process.exit(1);
}
console.log("MCP manifest verified offline:", report.manifest_sha256);
```

### Zero-PII `bs.mandate.v1` Commerce Witness Envelope (PB-3)

Cross-cloud agent commerce mandates commit solely SHA-256 hashes (never raw PII, emails, or card numbers) and anchor via RFC 6962 leaves (`SHA-256(0x00 || hex(mandate_sha256))`):

```json
{
  "schema_version": "bs.mandate.v1",
  "zero_pii": true,
  "buyer_agent_sha256": "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "seller_agent_sha256": "0f9e8d7c6b5a4938271605f4e3d2c1b00f9e8d7c6b5a4938271605f4e3d2c1b0",
  "intent_sha256": "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b",
  "max_amount_micro_usd": 18000,
  "settlement_rail": "aws_billing_x402",
  "expires_at": "2026-12-19T00:00:00.000Z"
}
```

## 5. Five Enterprise Settlement Rails (Zero Custody, USD or Crypto)

Both enterprise procurement teams and autonomous agents settle the exact same 7 paid routes (`$0.005`–`$0.018`) across five rails, all protected by `Idempotency-Key` (`200` cached replay / `409` payload mismatch) and pre-payment fail-closed `HTTP 400` validation:

- **Enterprise USD Rails:** `AWS_BILLING_X402` JWKS-signed micro-USD quotes (`POST /api/v1/billing/aws-x402/quote`) and Stripe fiat checkout (including the prepaid `$500` Enterprise API Block for corporate finance teams requiring credit-card billing without crypto custody).
- **Autonomous Machine Rails:** Base Mainnet USDC (`x402 V2`, `eip155:8453`), Circle batched USDC settlement (`POST /api/v1/settlement/circle-batch/quote`), and Bitcoin Lightning (`L402` Macaroons).

Inspect the copy-ready AWS Bedrock AgentCore, Azure APIM, and Google A2A/AP2 configurations at [`/enterprise-routing`](/enterprise-routing), test any MCP manifest or receipt offline at [`/static/verify.html#inspector`](/static/verify.html#inspector), review the full interactive API reference at [`/docs`](/docs), or fetch machine-readable payment terms directly from [`/.well-known/x402.json`](/.well-known/x402.json).
