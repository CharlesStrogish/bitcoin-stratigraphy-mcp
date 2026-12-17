# @bitcoinstratigraphy/verify

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)

Zero-dependency, zero-network offline cryptographic verifier for Bitcoin Stratigraphy receipts, PB-2 causal trajectories & 2100 bps yield receipts, PB-3 `bs.mandate.v1` commerce witnesses, and `covenant.json` / `covenant-rules.json` pins.

## Properties

- **Zero runtime dependencies** (`"dependencies": {}`)
- **Zero network calls** in `@bitcoinstratigraphy/verify` (`connect-src 'none'` safe)
- **Zero API keys** and **zero payload custody**
- **Portable across runtimes**: Node 22+, Deno, Bun, Cloudflare Workers, and Browsers (WebCrypto Ed25519 + self-contained NIST FIPS 205 `SLH-DSA-SHA2-128s` + RFC 8785 JCS + RFC 6962 leaf commitments)
- **Browser/Edge ESM bundle**: `https://bitcoinstratigraphy.com/static/bs-verify.mjs`

## Offline Verification Usage

```js
import {
  verifyGuardReceipt,
  verifyCausalChain,
  verifyMandateWitness,
  verifyCovenantPin,
  verifyAnyArtifact,
} from "@bitcoinstratigraphy/verify";

const report = await verifyMandateWitness(witnessJson, {
  jwks: jwksJson,
  pqcJwks: pqcJwksJson,
});
console.log(report.valid, report.ed25519_valid, report.fips_205_valid);
```

## Offline CLI (`bs-verify`)

```bash
bs-verify receipt  preflight.json --jwks jwks.json --pqc-jwks jwks-pqc.json
bs-verify chain    trajectory.json --jwks jwks.json
bs-verify mandate  witness.json --jwks jwks.json --pqc-jwks jwks-pqc.json
bs-verify covenant covenant.json --rules covenant-rules.json --jwks jwks.json
bs-verify inspect manifest.json --type auto
bs-verify inspect agent-card.json --type a2a
```

## Public Deterministic Manifest & Receipt Inspector

Run the same zero-network `@bitcoinstratigraphy/verify` engine directly in any browser with zero server uploads (`connect-src 'none'`) at `https://bitcoinstratigraphy.com/static/verify.html#inspector`. Supports `verifyStratumHead()` (`bs.drift.stratum.head.v1`) and `verifyStratumReport()` (`bs.drift.stratum.v1`) for the Global Public MCP Drift Stratum (`GET /api/v1/stratum/head` & `POST /api/v1/stratum/drift/query`).

Exits `0` when `valid: true`, `1` on any verification failure or tamper.

## Optional Opt-In Live x402 Witness Hook

Isolated under `@bitcoinstratigraphy/verify/live` so offline verification stays 100% network-free:

```js
import { invokeLiveWitness } from "@bitcoinstratigraphy/verify/live";

const res = await invokeLiveWitness({
  endpoint: "/api/v1/witness/mandate/seal",
  payload: mandateBody,
  paymentSignature: x402PaymentHeader,
  verificationKeys: { jwks: jwksJson, pqcJwks: pqcJwksJson },
});
```
