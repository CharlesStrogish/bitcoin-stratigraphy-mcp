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

export const pqcAttestDescription =
  "Issue a fail-closed hybrid Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s cryptographic attestation receipt over any SHA-256 agent artifact digest (MCP manifest, RAG context, Merkle root, or decision hash).";

export const pqcAttestDiscoveryInput = {
  artifact_sha256: "a".repeat(64),
  artifact_type: "mcp_manifest",
  subject_id: "example-mcp-server",
  metadata: {
    framework: "langchain",
    environment: "production",
  },
};

const pqcAttestExampleOutput = {
  ok: true,
  receipt: {
    schema_version: "pqc-hybrid-attestation.v1",
    receipt_type: "pqc_hybrid_attestation",
    verdict: "ATTESTED_HYBRID_PQC",
    artifact_sha256: pqcAttestDiscoveryInput.artifact_sha256,
    artifact_type: "mcp_manifest",
    subject_id: "example-mcp-server",
    metadata: pqcAttestDiscoveryInput.metadata,
    issued_at: "2026-12-08T00:00:00.000Z",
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

export function pqcAttestDiscovery(): Record<string, unknown> {
  return declareDiscoveryExtension({
    input: pqcAttestDiscoveryInput,
    bodyType: "json",
    inputSchema: {
      ...draft,
      type: "object",
      additionalProperties: false,
      required: ["artifact_sha256", "artifact_type"],
      properties: {
        artifact_sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
        artifact_type: {
          type: "string",
          enum: [
            "mcp_manifest",
            "rag_context",
            "merkle_root",
            "agent_decision",
            "custom_digest",
          ],
        },
        subject_id: { type: "string", minLength: 1, maxLength: 128 },
        metadata: {
          type: "object",
          maxProperties: 8,
          additionalProperties: {
            type: ["string", "number", "boolean"],
          },
        },
      },
    },
    output: {
      example: pqcAttestExampleOutput,
      schema: {
        ...draft,
        type: "object",
        required: ["ok", "receipt", "verification"],
        properties: {
          ok: { type: "boolean", const: true },
          receipt: { type: "object" },
          verification: { type: "object" },
        },
      },
    },
  });
}
