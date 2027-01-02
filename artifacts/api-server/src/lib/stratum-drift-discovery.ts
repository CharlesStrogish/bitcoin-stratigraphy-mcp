// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";

export const stratumDriftQueryDescription =
  "Query the Global Public MCP Drift Stratum (RFC 6962 Bitcoin-anchored SHA-256 tools/list drift history) for Call-0 stability and rug-pull signals ($0.005). Dual-signed Ed25519 + NIST FIPS 205 with PB-2 causal_chain + 2100 bps yield_receipt. Zero private URLs or payload custody.";

const exampleInput = {
  public_server_id: "com.bitcoinstratigraphy/mcp",
};

const hex64 = { type: "string", pattern: "^[0-9a-f]{64}$" };
const inputSchema = {
  type: "object",
  additionalProperties: false,
  anyOf: [{ required: ["public_server_id"] }, { required: ["server_key_sha256"] }],
  properties: {
    public_server_id: {
      type: "string",
      maxLength: 256,
      description: "Public MCP identifier or HTTPS URL; private endpoints are rejected.",
    },
    server_key_sha256: { ...hex64, description: "SHA-256 of the public identifier." },
    current_manifest_sha256: hex64,
    tools: { type: "array", minItems: 1, maxItems: 256 },
    tool_count: { type: "integer", minimum: 1, maximum: 256 },
    contribute_observation: {
      type: "boolean",
      description: "If true, also send tools, or current_manifest_sha256 with tool_count.",
    },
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
