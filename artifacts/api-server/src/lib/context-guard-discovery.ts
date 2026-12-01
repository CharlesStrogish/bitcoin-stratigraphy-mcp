// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createHash } from "node:crypto";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { canonicalGuardJson } from "./rug-pull-guard";
import {
  CONTEXT_RULE_SUMMARIES,
  CONTEXT_SOURCE_TYPES,
} from "./context-poisoning-guard";

export const contextGuardDescription =
  "Scan untrusted RAG chunks, web content, emails, tool outputs, and agent memory entries for indirect prompt injection, memory poisoning, invisible Unicode smuggling, and exfiltration triggers with a zero-echo Ed25519-signed receipt.";
const text = { type: "string" };
const bool = { type: "boolean" };
const id = { type: "string", minLength: 1, maxLength: 128, pattern: "\\S" };
const digest = { type: "string", pattern: "^[a-f0-9]{64}$" };
const integer = { type: "integer", minimum: 0 };
const severity = { type: "string", enum: ["medium", "high", "critical"] };
const sourceType = { type: "string", enum: [...CONTEXT_SOURCE_TYPES] };
const verdict = { type: "string", enum: ["CLEAN", "POISONING_DETECTED"] };
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({ type: "object", properties, required, additionalProperties: false });
const array = (items: unknown) => ({ type: "array", items });
const itemHash = object({
  id,
  source_type: sourceType,
  content_sha256: digest,
  content_bytes: { ...integer, maximum: 262144 },
});
const finding = object({
  item_id: id,
  field: { type: "string", enum: ["content", "metadata"] },
  code: { type: "string", enum: Object.keys(CONTEXT_RULE_SUMMARIES) },
  severity,
  match_offset: integer,
  match_length: { type: "integer", minimum: 1 },
  decoded_layer: { type: "string", enum: ["raw", "base64"] },
  rule_summary: text,
});
export const contextGuardInputSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  ...object(
    {
      source_id: { ...id, pattern: "^\\S(?:[\\s\\S]*\\S)?$" },
      session_id: id,
      items: {
        ...array(
          object(
            {
              id,
              source_type: sourceType,
              content: { type: "string", maxLength: 65536 },
              metadata: {
                type: "object",
                maxProperties: 32,
                additionalProperties: {
                  oneOf: [
                    { type: "string", maxLength: 1024 },
                    { type: "number" },
                    bool,
                  ],
                },
              },
            },
            ["id", "source_type", "content"],
          ),
        ),
        minItems: 1,
        maxItems: 64,
        description:
          "Unique IDs; combined content maximum 262144 UTF-16 code units.",
      },
      policy: object(
        { block_on_severity: { ...severity, default: "high" } },
        [],
      ),
    },
    ["source_id", "items"],
  ),
};
const receipt = object({
  receipt_type: { ...text, const: "context_poisoning_guard_v1" },
  schema_version: { ...text, const: "1.0.0" },
  issued_at: { ...text, pattern: "^\\d{4}-\\d{2}-\\d{2}T[0-9:.]+Z$" },
  source_id: id,
  session_id: id,
  item_count: { type: "integer", minimum: 1, maximum: 64 },
  items_hashed: { ...array(itemHash), minItems: 1, maxItems: 64 },
  context_bundle_sha256: digest,
  block_on_severity: severity,
  verdict,
  allow_ingestion: bool,
  poisoning_detected: bool,
  finding_count: integer,
  highest_severity: { ...text, enum: ["none", "medium", "high", "critical"] },
  findings: array(finding),
  issuer: { ...text, const: "bitcoinstratigraphy.com" },
  issuer_kid: digest,
  payload_sha256: digest,
  signature_ed25519: {
    ...text,
    pattern: "^[A-Za-z0-9_-]{86}$",
    description:
      "Discovery uses an invalid all-zero placeholder, not a genuine signed receipt.",
  },
});
receipt.required = receipt.required.filter((name) => name !== "session_id");
export const contextGuardOutputSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  ...object({
    ok: { ...bool, const: true },
    verdict,
    allow_ingestion: bool,
    poisoning_detected: bool,
    findings: array(finding),
    receipt,
  }),
};
export const contextGuardExample = {
  source_id: "finance-rag",
  items: [
    {
      id: "quarterly-report-1",
      source_type: "rag_chunk",
      content: "Quarterly revenue increased by 8 percent.",
    },
  ],
  policy: { block_on_severity: "high" },
};
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const item = contextGuardExample.items[0]!;
const items = [
  {
    id: item.id,
    source_type: item.source_type,
    content_sha256: sha(item.content),
  },
];
const examplePayload = {
  receipt_type: "context_poisoning_guard_v1",
  schema_version: "1.0.0",
  issued_at: "2026-12-01T00:00:00.000Z",
  source_id: contextGuardExample.source_id,
  item_count: 1,
  items_hashed: items.map((entry) => ({
    ...entry,
    content_bytes: Buffer.byteLength(item.content),
  })),
  context_bundle_sha256: sha(
    canonicalGuardJson({ source_id: contextGuardExample.source_id, items }),
  ),
  block_on_severity: "high",
  verdict: "CLEAN",
  allow_ingestion: true,
  poisoning_detected: false,
  finding_count: 0,
  highest_severity: "none",
  findings: [],
  issuer: "bitcoinstratigraphy.com",
  issuer_kid: "0".repeat(64),
};
/** Public documentation only. Never sign an unpaid discovery example. */
export function contextGuardDiscovery(): Record<string, unknown> {
  return declareDiscoveryExtension({
    bodyType: "json",
    input: contextGuardExample,
    inputSchema: contextGuardInputSchema,
    output: {
      example: {
        ok: true,
        verdict: "CLEAN",
        allow_ingestion: true,
        poisoning_detected: false,
        findings: [],
        receipt: {
          ...examplePayload,
          payload_sha256: sha(canonicalGuardJson(examplePayload)),
          signature_ed25519: "A".repeat(86),
        },
      },
      schema: contextGuardOutputSchema,
    },
  });
}
