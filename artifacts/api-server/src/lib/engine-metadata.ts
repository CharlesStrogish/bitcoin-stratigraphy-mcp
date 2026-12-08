import { AS_IS_TERMS } from "./as-is-terms";
/** Discovery text only; this module does not configure or enable engine features. */
export const ENGINE_SUMMARY =
  "Enterprise-grade L402 data vending engine serving real-time thermodynamic Bitcoin telemetry, cryptographic proof verification, and P2P mesh consensus to autonomous AI agents and LLM swarms.";

export const ENGINE_CAPABILITIES = [
  "L402 Micropayments & Macaroon Attenuations: Programmatic pay-per-query settlement in satoshis with zero API keys. Supports parent macaroon caveat scoping (proof.attenuate) with TTLs and rate controls.",
  "Multi-Asset Settlement Router: Native payment support across Base-layer Lightning (btc-lightning), Liquid Bitcoin (l-btc), Taproot Assets (taproot-assets), and Base USDC (x402).",
  "Groth16 ZK-SNARK & OTS Proof Verification: Execute cryptographic verification for supplied Groth16/Poseidon BN254 telemetry proofs, drift zk-SNARKs, and OpenTimestamps (OTS) Bitcoin block-header receipts.",
  "Agent Context State Grounding: Anchor autonomous agent prompt executions, CIDs, and dataset context hashes directly into signed Bitcoin-tip receipts (proof.ground).",
  "Autonomous P2P Mesh Network: Nostr-backed (NIP-01/78) peer topology broadcasting with automated quorum validation, cross-validation metrics, and node public-key provenance.",
  "Stratigraphy Strata Analytics: High-speed differential comparisons (stratigraphy.get_diff) and compressed record digests designed specifically for LLM context window efficiency.",
  "Real-Time SSE Streaming: Live Server-Sent Events (/api/v1/stratigraphy/stream) for continuous telemetry feeds.",
] as const;

export const ENGINE_OPERATIONAL_NOTES = [
  "The three-asset L402 router serves supported REST surfaces; Liquid and Taproot Assets require configured providers. Check /api/v1/cost for supported versus currently available assets. Lightning is Bitcoin's payment-channel layer; Base USDC is a separate EVM x402 rail.",
  "MCP paid tools accept Lightning L402 and, only when configured, Base USDC x402. GET/POST /api/v1/cost or stratigraphy://catalog/overview provide invoice-free price discovery. payment.get_info costs 250 sats in both query and settle modes; settle additionally requires authenticated payment evidence. Wallet authorization and payment proofs are still required even though no API key is needed.",
  "MCP uses Streamable HTTP at /mcp. The paid REST SSE feed at /api/v1/stratigraphy/stream is separate, refreshes snapshots on a 30-second cadence, and supports the three configured L402 router assets, not a promised Base USDC SSE payment path. Historical strata remain indexed daily data, not native block provenance.",
  "Grounding receipts are off-chain, Schnorr-signed Bitcoin-tip attestations, not on-chain transactions, Groth16 proofs, or Bitcoin proof-of-work validity proofs. Groth16 verifies a defined statement bound to exact evidence; OTS verification requires an actual receipt and matching target digest, with Bitcoin attestation checked separately from calendar acceptance.",
  "Mesh broadcasts and quorum checks use configured, pinned peers; agreement does not establish source truth or unrestricted inbound peer discovery. Macaroon request budgets and expiry are distinct from HTTP rate limits and wallet-enforced spending caps. Enterprise deployment still requires organizational governance and records retention.",
] as const;

export const ENGINE_DESCRIPTION = [
  ENGINE_SUMMARY,
  "",
  "Key Capabilities:",
  ...ENGINE_CAPABILITIES.map((capability) => `- ${capability}`),
  "",
  "Operational Boundaries:",
  ...ENGINE_OPERATIONAL_NOTES.map((note) => `- ${note}`),
  "",
  AS_IS_TERMS,
].join("\n");

/** Namespace labels for discovery surfaces, not new MCP protocol capabilities. */
export const MCP_TOOL_GROUPS = {
  stratigraphy: {
    description:
      "Indexed telemetry discovery, records, differences, digests, and bounded ranges.",
    tools: [
      "stratigraphy.list",
      "stratigraphy.get",
      "stratigraphy.get_digest",
      "stratigraphy.get_diff",
      "stratigraphy.get_range",
    ],
  },
  proof: {
    description:
      "Macaroon attenuation, Groth16/OTS verification, retained evidence, and signed tip receipts.",
    tools: [
      "proof.attenuate",
      "proof.verify",
      "proof.get_by_hash",
      "proof.list",
      "proof.submit",
      "proof.notarize",
      "proof.ground",
      "proof.attest_pqc",
    ],
  },
  mesh: {
    description:
      "Configured peer health, quorum status, and outbound signed snapshot distribution.",
    tools: ["mesh.get_status", "mesh.broadcast"],
  },
  payment: {
    description:
      "MCP price discovery and authenticated Lightning or configured Base USDC settlement checks.",
    tools: ["payment.get_info", "payment.get_escrow"],
  },
  workflow: {
    description: "Deterministic composite thermodynamic trajectory audits with compact boundary proof receipts.",
    tools: ["workflow.audit_trajectory"],
  },
} as const;
