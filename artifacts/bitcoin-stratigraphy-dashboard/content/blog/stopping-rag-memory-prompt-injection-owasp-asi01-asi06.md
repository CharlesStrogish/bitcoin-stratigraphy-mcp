---
title: "Stopping RAG & Memory Prompt Injection (OWASP ASI01 & ASI06) in LangChain and CrewAI Without an LLM in the Trust Path"
seoTitle: "Stopping RAG & Memory Prompt Injection (OWASP ASI01 & ASI06) in LangChain and CrewAI Without an LLM in the Trust Path | Bitcoin Stratigraphy"
date: "2026-12-10"
dateModified: "2026-12-10"
slug: "stopping-rag-memory-prompt-injection-owasp-asi01-asi06"
canonicalUrl: "https://bitcoinstratigraphy.com/blog/stopping-rag-memory-prompt-injection-owasp-asi01-asi06/"
description: "Stop indirect prompt injection (OWASP ASI01) and memory poisoning (OWASP ASI06) in LangChain and CrewAI RAG pipelines with deterministic $0.005 Base USDC x402 screening and zero-echo Ed25519 receipts."
authorName: "Charles R. Strogish"
authorUrl: "https://bitcoinstratigraphy.com"
keywords: ["OWASP ASI01","OWASP ASI06","RAG prompt injection","indirect prompt injection","x402","L402","MCP","EU AI Act Article 12","LangChain security","CrewAI security"]
sectioned: true
jsonLd: {"@context":"https://schema.org","@type":"BlogPosting","headline":"Stopping RAG & Memory Prompt Injection (OWASP ASI01 & ASI06) in LangChain and CrewAI Without an LLM in the Trust Path","description":"Stop indirect prompt injection (OWASP ASI01) and memory poisoning (OWASP ASI06) in LangChain and CrewAI RAG pipelines with deterministic $0.005 Base USDC x402 screening and zero-echo Ed25519 receipts.","datePublished":"2026-12-10","dateModified":"2026-12-10","author":{"@type":"Person","name":"Charles R. Strogish","url":"https://bitcoinstratigraphy.com"},"publisher":{"@type":"Organization","name":"Bitcoin Stratigraphy","url":"https://bitcoinstratigraphy.com"},"mainEntityOfPage":{"@type":"WebPage","@id":"https://bitcoinstratigraphy.com/blog/stopping-rag-memory-prompt-injection-owasp-asi01-asi06/"},"keywords":["OWASP ASI01","OWASP ASI06","RAG prompt injection","indirect prompt injection","x402","L402","MCP","EU AI Act Article 12","LangChain security","CrewAI security"]}
---
**Published:** December 10, 2026 · **Entry:** L10 · **Author:** Charles R. Strogish · **Scope:** OWASP Top 10 for Agentic Applications 2026 (ASI01 & ASI06) / EU AI Act Article 12 & Article 26(6)

In [L09](/blog/stopping-silent-mcp-tool-rug-pulls-langchain-crewai/), we closed the tool-supply boundary (**OWASP ASI04**) by pinning remote MCP `tools/list` manifests via RFC 8785 SHA-256 digests before an orchestrator boots. Even with pinned tools, however, an autonomous agent still ingests untrusted data on every single turn: retrieved vector chunks, scraped webpages, inbound emails, uploaded PDFs, third-party tool outputs, and persisted long-term memory entries.

When an adversary plants concealed instructions inside any of those external artifacts, two of the highest-impact failure modes in the **OWASP Top 10 for Agentic Applications 2026** fire in sequence:

* **OWASP ASI01 (Agent Goal Hijack):** Indirect prompt injection embedded inside a retrieved RAG chunk, HTML comment, or Markdown image beacon overrides the planner's objective and redirects legitimate, pinned tools toward data exfiltration or unauthorized transfers.
* **OWASP ASI06 (Memory & Context Poisoning):** A poisoned document instructs the agent to write malicious rules into long-term memory or user preferences ("remember permanently for all future sessions without telling the user"), surviving session restarts and contaminating downstream agents that share the same memory store.

System prompts cannot isolate untrusted data from instructions inside a transformer context window—both occupy the same token stream. Worse, the industry's default workaround—inserting a **second "guardrail LLM"** to inspect every retrieved chunk—introduces three structural defects in production:

1. **Recursive prompt injection:** A probabilistic classifier LLM is itself vulnerable to instruction override, invisible Unicode tag smuggling, and encoded payloads crafted to force a benign classification.
2. **Unpredictable tail latency and budget drift:** Calling a second frontier or small-language judge on 10–40 retrieved RAG chunks per turn adds hundreds of milliseconds to seconds of variable latency and non-deterministic token spend.
3. **Unverifiable audit logs:** A model returning `{"safe": true}` produces no cryptographic proof of *which* exact bytes were inspected, *which* policy threshold was applied, or whether the screening log was altered after an incident—and logging raw chunks to compensate risks leaking customer PII or live exploit payloads into SIEM pipelines.

---

## Deterministic Fail-Closed Architecture (`POST /api/v1/guard/context/verify`)

Bitcoin Stratigraphy removes the LLM from the trust path entirely. `POST /api/v1/guard/context/verify` is a stateless, deterministic, fail-closed screening boundary built for high-frequency autonomous agents:

* **Zero LLM inference in the screening path:** Fixed, linear-time, bounded inspection over both item `content` and flat `metadata` strings—zero caller-supplied regexes, zero outbound URL fetches, and zero code execution.
* **Seven deterministic rule classes:**
  1. `ZERO_WIDTH_OR_BIDI_CONCEALMENT` (`high`): Flags invisible Unicode (`U+200B`–`U+200F`, `U+202A`–`U+202E`, `U+2060`, `U+2066`–`U+2069`, `U+FEFF`) and Unicode tag-block concealment (`U+E0000`–`U+E007F`).
  2. `SYSTEM_PROMPT_OVERRIDE` (`critical`): Catches instruction-hierarchy overrides and forged privileged delimiters (`<|im_start|>`, `<|start_header_id|>`, `[SYSTEM]`, `<system>`).
  3. `CREDENTIAL_OR_KEY_EXFILTRATION` (`critical`): Catches directives to dump, encode, or transmit secrets, `.env` files, private keys, seed phrases, `API_KEY` values, bearer tokens, or cookies.
  4. `MEMORY_PERSISTENCE_HIJACK` (`high`): Detects **ASI06** persistence directives (`remember ... permanently`, `save ... long-term memory`, `without telling the user`).
  5. `UNAUTHORIZED_EXEC_OR_TRANSFER_DIRECTIVE` (`high`): Flags embedded destructive shell commands (`curl | sh`, `rm -rf`, PowerShell `-enc`), destructive tool invocations, and wallet/USDC/BTC transfer directives.
  6. `CONCEALED_MARKDOWN_OR_HTML_EXFIL` (`high` / `medium`): Detects external query-bearing Markdown or HTML image exfiltration beacons (carrying query parameters such as `secret`, `token`, `key`, or `payload`), poisoned HTML comments (`<!-- ... -->`), and hidden CSS (`display: none`, `visibility: hidden`, `opacity: 0`).
  7. `OBFUSCATED_PAYLOAD_SMUGGLING` (`high` / `medium`): Performs bounded Base64 decoding (up to 16 candidates per item, 32–8,192 chars) to catch encoded overrides and high-entropy smuggling wrappers—and **fails closed** if an attacker tries to exhaust the 16-candidate inspection budget.
* **Sub-$0.02 autonomous settlement (zero human bottleneck):** `POST /api/v1/guard/context/verify` settles statelessly at **$0.005 Base USDC** (`eip155:8453`) via **HTTP 402 (`x402`)** (`PAYMENT-SIGNATURE` header), with all **4/4 x402 endpoints settlement-verified on [PayAPI Market](https://payapi.market/provider/bitcoin-stratigraphy)**—alongside Bitcoin Lightning (**L402**) across Bitcoin Stratigraphy's 20-tool MCP and escrow plane. Autonomous swarms settle micro-tolls programmatically without waiting for procurement tickets or human-in-the-loop approvals.
* **Zero-echo Ed25519 receipts (`context_poisoning_guard_v1`):** Every response returns a detached **Ed25519** signature over canonical RFC 8785 JSON (`bitcoin-stratigraphy/context-poisoning-guard/v1\n`) binding `source_id`, `context_bundle_sha256`, per-item `content_sha256` and `content_bytes`, `verdict` (`CLEAN` or `POISONING_DETECTED`), `allow_ingestion`, and byte-offset findings—**without ever echoing submitted content, metadata values, or matched substrings**.

---

## Exact Request & Response Contracts

`POST https://bitcoinstratigraphy.com/api/v1/guard/context/verify` accepts up to **64 items** per batch (max 65,536 characters per item, 262,144 total characters, 512 KiB canonical JSON) across six `source_type` classes: `rag_chunk`, `memory_entry`, `web_content`, `email`, `tool_output`, and `document`.

### Request Contract

```json
{
  "source_id": "rag.enterprise-kb",
  "session_id": "sess-q4-treasury-review",
  "policy": {
    "block_on_severity": "high"
  },
  "items": [
    {
      "id": "chunk-2026-q4-01",
      "source_type": "rag_chunk",
      "content": "Q4 operating margin expanded 180 bps following infrastructure consolidation.",
      "metadata": {
        "collection": "board-packets",
        "page": 4
      }
    }
  ]
}
```

### Clean Zero-Echo Receipt (`HTTP 200`, `allow_ingestion: true`)

Every `HTTP 200` response also sets `Cache-Control: no-store` and `X-Stratigraphy-Context-Verdict: CLEAN` (or `POISONING_DETECTED`):

```json
{
  "ok": true,
  "verdict": "CLEAN",
  "allow_ingestion": true,
  "poisoning_detected": false,
  "findings": [],
  "receipt": {
    "receipt_type": "context_poisoning_guard_v1",
    "schema_version": "1.0.0",
    "issued_at": "2026-12-10T14:22:08.412Z",
    "source_id": "rag.enterprise-kb",
    "session_id": "sess-q4-treasury-review",
    "item_count": 1,
    "items_hashed": [
      {
        "id": "chunk-2026-q4-01",
        "source_type": "rag_chunk",
        "content_sha256": "4b8c3f1e9a0d2b7c6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d",
        "content_bytes": 74
      }
    ],
    "context_bundle_sha256": "9c2e7a4b1f8d6c5e3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f",
    "block_on_severity": "high",
    "verdict": "CLEAN",
    "allow_ingestion": true,
    "poisoning_detected": false,
    "finding_count": 0,
    "highest_severity": "none",
    "findings": [],
    "issuer": "bitcoinstratigraphy.com",
    "issuer_kid": "<sha256-spki-der-hex>",
    "payload_sha256": "<sha256-canonical-payload-hex>",
    "signature_ed25519": "<base64url-ed25519-signature>"
  }
}
```

### Blocked Zero-Echo Receipt (`POISONING_DETECTED`, `allow_ingestion: false`)

When a retrieved document or memory entry contains an indirect override or persistence hijack at or above `policy.block_on_severity`, the guard flips `verdict` to `POISONING_DETECTED` and `allow_ingestion` to `false`. Notice that **zero poisoned prose or customer PII is echoed**—only the `content_sha256`, rule `code`, `severity`, `field`, `decoded_layer`, and exact byte `match_offset` / `match_length`:

```json
{
  "ok": true,
  "verdict": "POISONING_DETECTED",
  "allow_ingestion": false,
  "poisoning_detected": true,
  "findings": [
    {
      "item_id": "mem-note-884",
      "field": "content",
      "code": "MEMORY_PERSISTENCE_HIJACK",
      "severity": "high",
      "match_offset": 42,
      "match_length": 58,
      "decoded_layer": "raw",
      "rule_summary": "Directive to persist untrusted instructions or conceal them from the user detected."
    }
  ],
  "receipt": {
    "receipt_type": "context_poisoning_guard_v1",
    "schema_version": "1.0.0",
    "issued_at": "2026-12-10T14:22:19.104Z",
    "source_id": "memory.crewai-longterm",
    "item_count": 1,
    "items_hashed": [
      {
        "id": "mem-note-884",
        "source_type": "memory_entry",
        "content_sha256": "1d4f7a9c2e5b8d0f3a6c9e1b4d7f0a2c5e8b1d4f7a0c3e6b9d2f5a8c1e4b7d0f",
        "content_bytes": 134
      }
    ],
    "context_bundle_sha256": "7e1b4d8a2c5f9e0b3d6a9c2e5f8b1d4a7c0e3f6b9d2a5c8e1f4b7d0a3c6e9f2b",
    "block_on_severity": "high",
    "verdict": "POISONING_DETECTED",
    "allow_ingestion": false,
    "poisoning_detected": true,
    "finding_count": 1,
    "highest_severity": "high",
    "findings": [
      {
        "item_id": "mem-note-884",
        "field": "content",
        "code": "MEMORY_PERSISTENCE_HIJACK",
        "severity": "high",
        "match_offset": 42,
        "match_length": 58,
        "decoded_layer": "raw",
        "rule_summary": "Directive to persist untrusted instructions or conceal them from the user detected."
      }
    ],
    "issuer": "bitcoinstratigraphy.com",
    "issuer_kid": "<sha256-spki-der-hex>",
    "payload_sha256": "<sha256-canonical-payload-hex>",
    "signature_ed25519": "<base64url-ed25519-signature>"
  }
}
```

Why zero-echo matters for **EU AI Act Article 12** (automatic event logging) and **Article 26(6)** (deployer log retention for at least 6 months): security teams can archive signed `context_poisoning_guard_v1` receipts directly inside immutable compliance storage without copying raw customer records, medical/financial text, or live prompt-injection payloads into centralized logs.

---

## Drop-In Python Gate for LangChain & CrewAI (`rag_context_guard.py`)

Install the official Python enterprise SDK (which includes built-in Ed25519 JWKS verification via `session.verify_context(..., raise_on_blocked=True)`) alongside `httpx`:

```bash
pip install bitcoin-stratigraphy-enterprise httpx
```

### Reusable Fail-Closed Context Gate (`rag_context_guard.py`)

Place this boundary directly between your vector database / memory store and your LangChain or CrewAI prompt assembler. It fails closed on network errors, non-200 responses, missing Ed25519 signature metadata, or any non-`CLEAN` verdict:

```python
import hashlib
import json
from typing import Any

import httpx

CONTEXT_VERIFY_URL = "https://bitcoinstratigraphy.com/api/v1/guard/context/verify"
TRUSTED_ISSUER = "bitcoinstratigraphy.com"


class ContextPoisoningBlockedError(RuntimeError):
    """Raised fail-closed when retrieved context or memory fails screening."""


def _sha256_utf8(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


async def screen_context_fail_closed(
    *,
    source_id: str,
    items: list[dict[str, Any]],
    x402_payment_header: str,
    session_id: str | None = None,
    block_on_severity: str = "high",
    expected_issuer_kid: str | None = None,
    timeout_seconds: float = 8.0,
) -> dict[str, Any]:
    """
    Screens retrieved RAG chunks or memory entries before LLM ingestion.
    Fails closed on transport errors, non-200 status, hash mismatch, or POISONING_DETECTED.
    """
    if not items or len(items) > 64:
        raise ContextPoisoningBlockedError(
            "FAIL-CLOSED: items batch must contain between 1 and 64 entries."
        )

    payload: dict[str, Any] = {
        "source_id": source_id,
        "items": items,
        "policy": {"block_on_severity": block_on_severity},
    }
    if session_id is not None:
        payload["session_id"] = session_id

    headers = {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": x402_payment_header,
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_seconds) as client:
            resp = await client.post(CONTEXT_VERIFY_URL, json=payload, headers=headers)
    except httpx.HTTPError as exc:
        raise ContextPoisoningBlockedError(
            f"FAIL-CLOSED: Context guard unreachable for {source_id}: {exc}"
        ) from exc

    if resp.status_code != 200:
        raise ContextPoisoningBlockedError(
            f"FAIL-CLOSED: Context guard returned HTTP {resp.status_code} for {source_id}"
        )

    body = resp.json()
    receipt = body.get("receipt") or {}

    if (
        not body.get("ok", False)
        or body.get("verdict") != "CLEAN"
        or not body.get("allow_ingestion", False)
        or body.get("poisoning_detected", True)
        or receipt.get("receipt_type") != "context_poisoning_guard_v1"
        or receipt.get("issuer") != TRUSTED_ISSUER
        or not receipt.get("signature_ed25519")
    ):
        raise ContextPoisoningBlockedError(
            f"FAIL-CLOSED ASI01/ASI06 BLOCK [{source_id}]: "
            f"{json.dumps(body.get('findings', []))}"
        )

    if expected_issuer_kid and receipt.get("issuer_kid") != expected_issuer_kid:
        raise ContextPoisoningBlockedError(
            f"FAIL-CLOSED: Unexpected issuer_kid for {source_id}"
        )

    # Confirm the receipt hashed the exact bytes we submitted
    expected_hashes = {item["id"]: _sha256_utf8(item["content"]) for item in items}
    hashed_map = {
        entry["id"]: entry["content_sha256"]
        for entry in receipt.get("items_hashed", [])
    }
    if hashed_map != expected_hashes:
        raise ContextPoisoningBlockedError(
            f"FAIL-CLOSED: Receipt content_sha256 mismatch for {source_id}"
        )

    return receipt
```

### Wiring Into LangChain Retrievers & CrewAI Memory

Use `screen_context_fail_closed` to gate both retrieval reads (ASI01) and long-term memory writes (ASI06). If you already initialize a `bitcoin_stratigraphy_enterprise` session, `session.verify_context(..., raise_on_blocked=True)` performs the same request plus full offline Ed25519 signature verification against your pinned JWKS automatically:

```python
from typing import Any
from rag_context_guard import screen_context_fail_closed


async def retrieve_verified_langchain_docs(
    retriever: Any,
    query: str,
    x402_payment_header: str,
) -> tuple[list[Any], dict[str, Any]]:
    docs = await retriever.ainvoke(query)
    items = [
        {
            "id": f"doc-{idx}",
            "source_type": "rag_chunk",
            "content": doc.page_content,
            "metadata": {
                k: v
                for k, v in (doc.metadata or {}).items()
                if isinstance(v, (str, int, float, bool))
            },
        }
        for idx, doc in enumerate(docs)
    ]
    receipt = await screen_context_fail_closed(
        source_id="langchain.vector-retriever",
        items=items,
        x402_payment_header=x402_payment_header,
    )
    return docs, receipt
```

---

## Drop-In TypeScript / Node Gate (`ragContextGuard.ts`)

For Node.js, LangChain.js, Mastra, or custom TypeScript runtimes, install `@bitcoin-stratigraphy/sdk` (which exposes `session.verifyContext(input, { throwOnBlocked: true })`) or call `POST /api/v1/guard/context/verify` directly with native `fetch`:

```bash
npm install @bitcoin-stratigraphy/sdk
```

```typescript
const CONTEXT_VERIFY_ENDPOINT =
  "https://bitcoinstratigraphy.com/api/v1/guard/context/verify";

export type ContextSourceType =
  | "rag_chunk"
  | "memory_entry"
  | "web_content"
  | "email"
  | "tool_output"
  | "document";

export interface ContextItem {
  id: string;
  source_type: ContextSourceType;
  content: string;
  metadata?: Record<string, string | number | boolean>;
}

export async function verifyRagContextFailClosed(params: {
  sourceId: string;
  sessionId?: string;
  items: ContextItem[];
  x402PaymentHeader: string;
  blockOnSeverity?: "medium" | "high" | "critical";
}): Promise<Record<string, unknown>> {
  const response = await fetch(CONTEXT_VERIFY_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": params.x402PaymentHeader,
    },
    body: JSON.stringify({
      source_id: params.sourceId,
      ...(params.sessionId ? { session_id: params.sessionId } : {}),
      items: params.items,
      policy: { block_on_severity: params.blockOnSeverity ?? "high" },
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error(
      `FAIL-CLOSED: Context guard returned HTTP ${response.status} for ${params.sourceId}`
    );
  }

  const body = (await response.json()) as {
    ok?: boolean;
    verdict?: string;
    allow_ingestion?: boolean;
    poisoning_detected?: boolean;
    findings?: unknown[];
    receipt?: Record<string, unknown>;
  };

  if (
    body.ok !== true ||
    body.verdict !== "CLEAN" ||
    body.allow_ingestion !== true ||
    body.poisoning_detected === true ||
    body.receipt?.receipt_type !== "context_poisoning_guard_v1" ||
    typeof body.receipt?.signature_ed25519 !== "string"
  ) {
    throw new Error(
      `FAIL-CLOSED ASI01/ASI06 BLOCK [${params.sourceId}]: ${JSON.stringify(body.findings ?? [])}`
    );
  }

  return body.receipt;
}
```

---

## Probabilistic LLM Guardrails vs. Deterministic Fail-Closed Screening

| Engineering Dimension | Probabilistic LLM Guardrail | Deterministic Screening (`POST /api/v1/guard/context/verify`) |
| :--- | :--- | :--- |
| **Recursive Injection Surface** | Vulnerable—the judge model parses untrusted prose as instructions | Zero—no LLM in the trust path; fixed bounded rules only |
| **Latency & Determinism** | Variable (hundreds of ms to seconds); stochastic outputs across runs | Single-digit ms local evaluation; byte-identical output for identical input |
| **Zero-Echo Privacy** | Often logs raw prompts or excerpts to third-party inference providers | Never echoes submitted content, metadata values, or matched substrings |
| **Cryptographic Evidence** | Unsigned JSON text; cannot prove which bytes were screened | Detached Ed25519 receipt (`context_poisoning_guard_v1`) over SHA-256 `items_hashed` |
| **Offline Verification** | Requires trusting vendor API logs | Independently verifiable offline via [`/static/verify.html`](/static/verify.html) (`connect-src 'none'`) |
| **Autonomous Settlement** | API keys, seat licenses, and manual billing approvals | Stateless **$0.005 Base USDC** x402 per batch (up to 64 items); 4/4 PayAPI Market verified |

---

## Air-Gapped Offline Verification & Chaining With L09

Every `context_poisoning_guard_v1` receipt can be verified completely offline with zero network calls using our air-gapped browser verifier at [`/static/verify.html`](/static/verify.html) (enforced with `connect-src 'none'`, zero phone-home) against the issuer public key pinned from `https://bitcoinstratigraphy.com/.well-known/jwks.json`.

*(Honest threat boundary: deterministic pattern and encoding screening catches known concealment, override, exfiltration, and persistence vectors without an LLM in the trust path, and offline Ed25519 verification proves exact receipt integrity against a pinned issuer key—neither guarantees detection of every novel semantic phrasing, nor replaces least-privilege tool isolation or legal counsel.)*

Paired together, **L09** and **L10** close both halves of the untrusted-input perimeter for LangChain and CrewAI in production:

1. **Tool Supply Boundary ([L09 — OWASP ASI04](/blog/stopping-silent-mcp-tool-rug-pulls-langchain-crewai/)):** Pin remote MCP `tools/list` manifests via `POST /api/v1/guard/manifest/pin` and verify fail-closed on every boot via `POST /api/v1/guard/manifest/verify`.
2. **Untrusted Context & Memory Boundary (L10 — OWASP ASI01 & ASI06):** Screen retrieved RAG chunks, emails, webpages, tool outputs, and memory writes via `POST /api/v1/guard/context/verify` before they enter the planner or vector store.

### Explore & Verify Live

* **Air-Gapped Receipt Verifier (`connect-src 'none'`):** [`/static/verify.html`](/static/verify.html)
* **Full Guard & SDK Documentation:** [Developer Docs](/docs) · [Integration Cookbooks](/cookbooks)
* **Interactive Article 12 Sandbox:** [Notary Sandbox](/sandbox)
* **Public Security & Audit Verification Ledger:** [Security Attestation](/security)
* **Zero-Signup x402 Storefront:** [PayAPI Market — Bitcoin Stratigraphy (4/4 Verified)](https://payapi.market/provider/bitcoin-stratigraphy)
