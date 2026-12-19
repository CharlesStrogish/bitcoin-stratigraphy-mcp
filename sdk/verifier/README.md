# @bitcoinstratigraphy/verify

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)

Zero-dependency, zero-network, MIT-licensed offline cryptographic verifier for [Bitcoin Stratigraphy](https://bitcoinstratigraphy.com) receipts, PB-2 causal receipt chains & `2100 bps` yield receipts, PB-3 `bs.mandate.v1` commerce witnesses, PB-6 **Global Public MCP Drift Stratum** heads & reports (51 live-verified public MCP servers), and `covenant.json` pins.

- **Zero runtime dependencies** (`"dependencies": {}`)
- **Zero network calls** (`0` `fetch(` calls, `connect-src 'none'` safe)
- **Zero API keys** and **zero payload custody**
- **Portable across runtimes:** Node 22+, Deno, Bun, Cloudflare Workers, and Browsers (WebCrypto Ed25519 + pure-JS NIST FIPS 205 `SLH-DSA-SHA2-128s` + RFC 8785 JCS + RFC 6962 Merkle leaf commitments)
- **Browser/Edge ESM bundle:** [https://bitcoinstratigraphy.com/static/bs-verify.mjs](https://bitcoinstratigraphy.com/static/bs-verify.mjs)

## 30-Second Offline CLI Audit

Fetch the live signed Stratum Tree Head (51 live-verified public MCP servers), the public JWKS, and the A2A agent card once, then verify and inspect everything 100% offline:

```bash
curl -sS https://bitcoinstratigraphy.com/api/v1/stratum/head > stratum-head.json
curl -sS https://bitcoinstratigraphy.com/.well-known/jwks.json > jwks.json
curl -sS https://bitcoinstratigraphy.com/.well-known/agent-card.json > agent-card.json

# 1. Verify the signed RFC 6962 Global Public MCP Drift Stratum Tree Head offline
npx @bitcoinstratigraphy/verify stratum-head stratum-head.json --jwks jwks.json

# 2. Inspect the A2A agent card offline for invisible Unicode smuggling & schema drift
npx @bitcoinstratigraphy/verify inspect agent-card.json --type a2a
```

Every `bs-verify` command exits `0` when `valid: true` (or `pass: true`) and `1` on any signature mismatch, hash drift, or tamper.

## Daily Autonomous Agent Guard + 21% Yield Middleware (Node.js ESM)

Query the live 51-server Global Public MCP Drift Stratum (`$0.005`) before tool Call-0, run the atomic `$0.018` NIST FIPS 205 pre-flight seal with optional `yield_beneficiary_sha256` (`2100 bps` / 21% yield covenant) and `parent_receipt_hash` causal chaining, and verify the returned receipt 100% offline:

```js
import { verifyAnyArtifact } from "@bitcoinstratigraphy/verify";

const jwks = await (await fetch("https://bitcoinstratigraphy.com/.well-known/jwks.json")).json();
const pqcJwks = await (await fetch("https://bitcoinstratigraphy.com/.well-known/jwks-pqc.json")).json();

// 1. Call-0 Global Public MCP Drift Stratum query ($0.005 via x402 V2 / L402 / AWS Billing USD)
const stratumRes = await fetch("https://bitcoinstratigraphy.com/api/v1/stratum/drift/query", {
  method: "POST",
  headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": x402PaymentHeader },
  body: JSON.stringify({ public_server_id: "com.deepwiki/mcp" }),
});
const stratumReport = await stratumRes.json();
const stratumCheck = await verifyAnyArtifact(stratumReport, { jwks, pqcJwks });
if (!stratumCheck.valid || !stratumReport.call_0_safe_signal) {
  throw new Error("Stratum Call-0 gate failed closed");
}

// 2. Atomic $0.018 Pre-Flight Seal (Ed25519 + NIST FIPS 205 + causal chain + 2100 bps yield receipt)
const sealRes = await fetch("https://bitcoinstratigraphy.com/api/v1/guard/preflight/seal", {
  method: "POST",
  headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": x402SealHeader },
  body: JSON.stringify({
    server_id: "com.deepwiki/mcp",
    tools: fetchedToolsList,
    context_items: untrustedRagChunks,
    parent_receipt_hash: stratumReport.signatures.ed25519.payload_sha256,
    yield_beneficiary_sha256: operatorBeneficiarySha256,
  }),
});
const sealReceipt = await sealRes.json();
const verified = await verifyAnyArtifact(sealReceipt, { jwks, pqcJwks });
if (!verified.valid) {
  throw new Error(`Offline verification failed: ${verified.errors.join(", ")}`);
}
```

## Exported Functions & CLI Subcommands

| Export / CLI Command | Purpose |
| :--- | :--- |
| `verifyAnyArtifact(artifact, keys)` / `bs-verify verify` | Auto-detect and verify any supported Bitcoin Stratigraphy signed artifact offline. |
| `verifyGuardReceipt(receipt, keys)` / `bs-verify receipt` | Verify Ed25519 + NIST FIPS 205 (`SLH-DSA-SHA2-128s`) guard & pre-flight receipts. |
| `verifyCausalChain(chain, keys)` / `bs-verify chain` | Verify PB-2 `bs.causal.v1` linked trajectories and `2100 bps` `bs.yield.v1` receipts. |
| `verifyMandateWitness(witness, keys)` / `bs-verify mandate` | Verify PB-3 `bs.mandate.v1` / `bs.mandate.witness.v1` dual-signed commerce witnesses. |
| `verifyStratumHead(head, { jwks })` / `bs-verify stratum-head` | Verify PB-6 `bs.drift.stratum.head.v1` signed RFC 6962 tree heads. |
| `verifyStratumReport(report, keys)` / `bs-verify stratum` | Verify PB-6 `bs.drift.stratum.v1` Call-0 drift reports (Ed25519 + FIPS 205). |
| `verifyCovenantPin(covenant, opts)` / `bs-verify covenant` | Verify `covenant.json` + `covenant-rules.json` `2100 bps` yield floor pins. |
| `inspectMcpManifest` / `inspectA2aAgentCard` / `bs-verify inspect` | Deterministic offline Unicode smuggling, OWASP ASI01/ASI04/ASI06, and SHA-256 inspection. |

## Links

- **Browser Offline Inspector (`connect-src 'none'`):** [https://bitcoinstratigraphy.com/static/verify.html#inspector](https://bitcoinstratigraphy.com/static/verify.html#inspector)
- **Live 51-Server Public MCP Stratum Directory:** `https://bitcoinstratigraphy.com/api/v1/stratum/servers`
- **Enterprise Routing & 5 Settlement Rails:** [https://bitcoinstratigraphy.com/enterprise-routing](https://bitcoinstratigraphy.com/enterprise-routing)
- **Architecture Audit Guide (PB-1–PB-6):** [https://bitcoinstratigraphy.com/blog/zero-custody-ai-agent-security-six-layer-moat-pb1-pb6/](https://bitcoinstratigraphy.com/blog/zero-custody-ai-agent-security-six-layer-moat-pb1-pb6/)
- **Developer Documentation:** [https://bitcoinstratigraphy.com/docs](https://bitcoinstratigraphy.com/docs)
