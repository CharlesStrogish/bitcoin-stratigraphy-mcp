// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import {
  MANDATE_CURRENCIES,
  MANDATE_PROTOCOLS,
  MANDATE_SCHEMA_VERSION,
} from "./mandate-witness";

export const mandateWitnessDescription =
  "Neutral dual-signature commerce witness (bs.mandate.v1, $0.015 Base USDC / micro-USD): Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s + RFC 6962 Bitcoin anchor, MIT schema.";

export const mandateWitnessDiscoveryInput = {
  schema_version: MANDATE_SCHEMA_VERSION,
  mandate_id: "mnd_2030_demo_0001",
  protocol: "x402",
  buyer_ref_sha256: "a".repeat(64),
  seller_ref_sha256: "b".repeat(64),
  terms_sha256: "c".repeat(64),
  spend_cap: {
    max_amount_micro_usd: 250000,
    currency: "USDC",
    expires_at: "2030-01-01T00:00:00.000Z",
  },
  privacy_bounds: {
    zero_pii: true,
    payload_custody: "none",
    allowed_retention_seconds: 0,
  },
};

const draft = { $schema: "https://json-schema.org/draft/2020-12/schema" };

export function mandateWitnessDiscovery(): Record<string, unknown> {
  return declareDiscoveryExtension({
    input: mandateWitnessDiscoveryInput,
    bodyType: "json",
    inputSchema: {
      ...draft,
      type: "object",
      additionalProperties: false,
      required: [
        "mandate_id",
        "protocol",
        "buyer_ref_sha256",
        "seller_ref_sha256",
        "terms_sha256",
        "spend_cap",
        "privacy_bounds",
      ],
      properties: {
        schema_version: { type: "string", const: MANDATE_SCHEMA_VERSION },
        mandate_id: { type: "string" },
        protocol: { type: "string", enum: [...MANDATE_PROTOCOLS] },
        buyer_ref_sha256: { type: "string" },
        seller_ref_sha256: { type: "string" },
        terms_sha256: { type: "string" },
        spend_cap: {
          type: "object",
          required: ["max_amount_micro_usd", "currency", "expires_at"],
          properties: {
            max_amount_micro_usd: { type: "integer", minimum: 1 },
            currency: { type: "string", enum: [...MANDATE_CURRENCIES] },
            expires_at: { type: "string" },
          },
        },
        privacy_bounds: {
          type: "object",
          required: ["zero_pii", "payload_custody", "allowed_retention_seconds"],
          properties: {
            zero_pii: { type: "boolean", const: true },
            payload_custody: { type: "string", const: "none" },
            allowed_retention_seconds: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    output: {
      example: { ok: true, verdict: "SEALED", allow_execution: true },
      schema: {
        ...draft,
        type: "object",
        required: ["ok", "verdict", "allow_execution", "witness", "signatures"],
        properties: {
          ok: { type: "boolean", const: true },
          verdict: { type: "string", const: "SEALED" },
          allow_execution: { type: "boolean", const: true },
          witness: { type: "object" },
          signatures: { type: "object" },
        },
      },
    },
  });
}
