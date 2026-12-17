// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";

export const stratumDriftQueryDescription =
  "Query the Global Public MCP Drift Stratum (RFC 6962 Bitcoin-anchored SHA-256 tools/list drift history) for Call-0 stability and rug-pull signals ($0.005). Dual-signed Ed25519 + NIST FIPS 205 with PB-2 causal_chain + 2100 bps yield_receipt. Zero private URLs or payload custody.";

const exampleInput = {
  public_server_id: "com.bitcoinstratigraphy/mcp",
};

const inputSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    public_server_id: { type: "string" },
    server_key_sha256: { type: "string" },
    current_manifest_sha256: { type: "string" },
    tools: { type: "array" },
    tool_count: { type: "integer" },
    contribute_observation: { type: "boolean" },
    parent_receipt_hash: { type: "string" },
    chain_depth: { type: "integer" },
    yield_beneficiary_sha256: { type: "string" },
  },
};

const exampleOutput = {
  ok: true,
  status: "STABLE_SINGLE_HASH",
  call_0_safe_signal: true,
};

const outputSchema = {
  type: "object",
  required: ["ok", "status", "call_0_safe_signal"],
  properties: {
    ok: { type: "boolean" },
    status: { type: "string" },
    call_0_safe_signal: { type: "boolean" },
  },
};

export function stratumDriftQueryDiscovery() {
  return declareDiscoveryExtension({
    input: exampleInput,
    inputSchema,
    bodyType: "json",
    output: { example: exampleOutput, schema: outputSchema },
  });
}
