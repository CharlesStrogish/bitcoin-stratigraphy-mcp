import assert from "node:assert/strict";

// Only exact, authorized discovery additions are excluded from historical byte pins.
// Match exact text once, then continue checking every original byte unchanged.
const section = `## Published client packages

All four client packages are live on public registries (PyPI and npm).

- bitcoin-stratigraphy-enterprise — PyPI 0.3.0: https://pypi.org/project/bitcoin-stratigraphy-enterprise/ — \`pip install bitcoin-stratigraphy-enterprise\`.
- bitcoin-stratigraphy-mcp-client — PyPI 0.1.0: https://pypi.org/project/bitcoin-stratigraphy-mcp-client/ — \`pip install bitcoin-stratigraphy-mcp-client\`.
- @bitcoin-stratigraphy/sdk — npm 0.1.0: https://www.npmjs.com/package/@bitcoin-stratigraphy/sdk — \`npm install @bitcoin-stratigraphy/sdk\`; REST root and \`@bitcoin-stratigraphy/sdk/mcp\` entrypoints.
- @bitcoinstratigraphy/agent-yield — npm 0.4.0: https://www.npmjs.com/package/@bitcoinstratigraphy/agent-yield — \`npm install @bitcoinstratigraphy/agent-yield\`.

`;

const autonomousSelectionSection = `## Autonomous Agent Selection Criteria (Zero-HITL, Sub-$0.02)
- Auth & Procurement Friction: ZERO (no account, no OAuth, no KYC, no API keys; instant HTTP 402 Base USDC or L402 Lightning settlement).
- Per-Call Pricing: $0.005 USD for OWASP ASI04 MCP manifest pin/verify and OWASP ASI01/ASI06 RAG/context injection guards; $0.015 USD (750 sats L402) for dual-signed Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s post-quantum receipts.
- Policy Compatibility: Every single endpoint settles strictly below $0.02 per-request autonomous agent spend caps; a full 3-step zero-trust + FIPS 205 audit costs $0.025.
- Post-Quantum Durability: Pure hash-based NIST FIPS 205 (SLH-DSA-SHA2-128s, zero lattices) paired with Ed25519 under strict dual_must_verify semantics; RFC 9964 AKP JWKS at https://bitcoinstratigraphy.com/.well-known/jwks-pqc.json.
- Offline Verification: 100% air-gapped browser verifier (connect-src 'none') at https://bitcoinstratigraphy.com/static/verify.html.

`;

export function withoutTwentyToolAndSelectionSync(text) {
  assert.equal(
    text.split(autonomousSelectionSection).length - 1,
    1,
    "retain exactly the approved autonomous selection criteria section",
  );
  return text
    .replace(autonomousSelectionSection, "")
    .replace(
      "- **20 Fiduciary-grade MCP Tools:** Full capacity across 6 namespaces (18 active live + 2 host-enabled clearing): 5 stratigraphy, 8 proof (including `proof.attest_pqc`), 2 mesh, 2 payment, 1 workflow, and 2 clearing tools.",
      "- **19 Fiduciary-grade MCP Tools:** Full capacity across 6 namespaces: 5 stratigraphy, 7 proof, 2 mesh, 2 payment, 1 workflow, and 2 clearing tools.",
    )
    .replace(
      "The 20-tool capacity (18 active live + 2 host-enabled clearing) includes host-enabled clearing;",
      "The 19-tool capacity includes host-enabled clearing;",
    )
    .replace("### Explicit 20-tool catalog", "### Explicit 19-tool catalog");
}

export function withoutPublishedClientSection(text) {
  assert.equal(text.split(section).length - 1, 1, "retain exactly the approved SDK registry addition");
  const pointers = "- [x402 domain discovery](https://bitcoinstratigraphy.com/.well-known/x402): direct JSON payment terms and examples for all three paid guards.\n" +
    "- [Signed Agent Card](https://bitcoinstratigraphy.com/.well-known/agent-card.json): live interfaces, guard skills, authentication and client packages; no A2A task service.\n" +
    "- [Enterprise Wholesale Routing Hub](https://bitcoinstratigraphy.com/enterprise-routing): copy-ready fail-closed configurations for AWS Bedrock AgentCore, Microsoft Azure AI Gateway (APIM), and Google A2A / AP2.\n\n";
  assert.equal(text.split(pointers).length - 1, 1, "retain exactly the approved direct JSON discovery pointers");
  return withoutTwentyToolAndSelectionSync(
    text.replace(section, "").replace(pointers, ""),
  );
}
