// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { GUARD_JWKS_URL } from "./rug-pull-guard";
import {
  PQC_ALGORITHM,
  PQC_DEFAULT_KID,
  PQC_JWKS_URL,
  PQC_SIGNATURE_BYTES,
  PQC_STANDARD,
} from "./pqc-slh-dsa";

export const preflightSealDescription =
  "Atomic fail-closed pre-flight seal ($0.018 Base USDC / micro-USD) combining MCP manifest pin/verify (OWASP ASI04), RAG/context poisoning screen (OWASP ASI01/ASI06), and dual Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s zero-echo receipt.";

export const preflightSealDiscoveryInput = {
  manifest: {
    server_id: "example-mcp-server",
    tools: [
      {
        name: "stratigraphy.list",
        description: "List archived Bitcoin stratigraphy snapshots.",
        inputSchema: { type: "object", properties: {} },
      },
    ],
  },
  context: {
    source_id: "preflight-rag",
    items: [
      {
        id: "chunk-1",
        source_type: "rag_chunk",
        content: "Quarterly treasury reconciliation completed with zero variance.",
      },
    ],
  },
  agent_ref_sha256: "a".repeat(64),
};

const preflightSealExampleOutput = {
  ok: true,
  verdict: "CLEAN",
  allow_execution: true,
  receipt: {
    receipt_type: "preflight_seal_v1",
    schema_version: "1.0.0",
    issued_at: "2026-12-16T00:00:00.000Z",
    verdict: "CLEAN",
    allow_execution: true,
    agent_ref_sha256: "a".repeat(64),
    manifest_sha256: "0".repeat(64),
    context_items_sha256: "0".repeat(64),
    preflight_bundle_sha256: "0".repeat(64),
    threat_taxonomy: [
      "OWASP-ASI04",
      "MITRE-ATLAS-AML.T0109",
      "MITRE-ATLAS-AML.T0110",
      "OWASP-ASI01",
      "OWASP-ASI06",
      "MITRE-ATLAS-AML.T0080",
    ],
    yield_floor_bps: 2100,
    classical_alg: "Ed25519",
    classical_kid: "0".repeat(64),
    classical_jwks_url: GUARD_JWKS_URL,
    pqc_alg: PQC_ALGORITHM,
    pqc_standard: PQC_STANDARD,
    pqc_kid: PQC_DEFAULT_KID,
    pqc_jwks_url: PQC_JWKS_URL,
    payload_sha256: "0".repeat(64),
    signature_ed25519: "A".repeat(86),
    signature_slh_dsa_sha2_128s: "<base64url-7856-byte-slh-dsa-sha2-128s-signature>",
  },
  verification: {
    hybrid_mode: "dual_must_verify",
    classical_alg: "Ed25519",
    pqc_alg: PQC_ALGORITHM,
    pqc_signature_bytes: PQC_SIGNATURE_BYTES,
    jwks_classical: GUARD_JWKS_URL,
    jwks_pqc: PQC_JWKS_URL,
  },
};

const draft = { $schema: "https://json-schema.org/draft/2020-12/schema" };

export function preflightSealDiscovery(): Record<string, unknown> {
  return declareDiscoveryExtension({
    input: preflightSealDiscoveryInput,
    bodyType: "json",
    inputSchema: {
      ...draft,
      type: "object",
      additionalProperties: false,
      anyOf: [{ required: ["manifest"] }, { required: ["context"] }],
      properties: {
        manifest: {
          type: "object",
          required: ["server_id", "tools"],
          properties: {
            server_id: { type: "string", minLength: 1, maxLength: 2048 },
            tools: { type: "array", items: { type: "object" } },
            expected_manifest_sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
          },
        },
        context: {
          type: "object",
          required: ["items"],
          properties: {
            source_id: { type: "string", minLength: 1, maxLength: 128 },
            items: { type: "array", minItems: 1, maxItems: 64, items: { type: "object" } },
          },
        },
        agent_ref_sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
      },
    },
    output: {
      example: preflightSealExampleOutput,
      schema: {
        ...draft,
        type: "object",
        required: ["ok", "verdict", "allow_execution", "receipt", "verification"],
        properties: {
          ok: { type: "boolean", const: true },
          verdict: { type: "string", enum: ["CLEAN", "BLOCKED"] },
          allow_execution: { type: "boolean" },
          receipt: { type: "object" },
          verification: { type: "object" },
        },
      },
    },
  });
}
