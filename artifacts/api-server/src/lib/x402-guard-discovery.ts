// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { buildGuardManifest, GUARD_JWKS_URL } from "./rug-pull-guard";

const text = { type: "string" };
const bool = { type: "boolean" };
const digest = { type: "string", pattern: "^[a-f0-9]{64}$" };
const hashes = { type: "object", additionalProperties: digest };
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({ type: "object", properties, required });
const array = (items: unknown) => ({ type: "array", items });
const toolSchema = {
  ...object(
    {
      name: { type: "string", minLength: 1, maxLength: 1024, pattern: "\\S" },
      title: text,
      description: text,
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      annotations: { type: "object" },
    },
    ["name", "inputSchema"],
  ),
  additionalProperties: true,
};
const toolsSchema = { ...array(toolSchema), minItems: 1, maxItems: 256 };
const finding = object(
  {
    code: text,
    severity: { type: "string", enum: ["high", "critical"] },
    tool_name: text,
    field_path: text,
  },
  ["code", "severity"],
);
const findings = array(finding);
const receiptFields = {
  schema_version: { type: "string", const: "1.0" },
  receipt_type: text,
  server_id: text,
  issued_at: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}T" },
  issuer_kid: text,
  jwks_url: text,
  payload_sha256: digest,
  signature_ed25519: {
    type: "string",
    description:
      "Unpadded base64url signature; discovery examples use an invalid all-zero placeholder, not a signed receipt.",
  },
};
const pinFields = {
  manifest_sha256: digest,
  tool_count: { type: "integer" },
  tool_hashes: hashes,
  tool_definitions: array({ type: "object" }),
  verdict: { type: "string", const: "PINNED" },
  allow_execution: bool,
  findings,
  warnings: findings,
  clean: bool,
};
const verificationFields = {
  baseline_manifest_sha256: {
    type: ["string", "null"],
    pattern: digest.pattern,
  },
  observed_manifest_sha256: digest,
  tool_count: { type: "integer" },
  verdict: { type: "string", enum: ["VERIFIED", "RUG_PULL_DETECTED"] },
  allow_execution: bool,
  drift_detected: bool,
  findings,
};
const pinReceipt = object({
  ...receiptFields,
  ...pinFields,
  receipt_type: { type: "string", const: "mcp_manifest_pin_v1" },
});
const verifyReceipt = object({
  ...receiptFields,
  ...verificationFields,
  receipt_type: { type: "string", const: "mcp_rug_pull_verification_v1" },
});
const serverId = { type: "string", minLength: 1, maxLength: 2048 };
const draft = { $schema: "https://json-schema.org/draft/2020-12/schema" };

export const guardDiscoveryTool = {
  name: "files.read",
  description: "Read one file by path.",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  },
};

export const guardDescriptions = {
  pin: "Pin any third-party MCP server tools/list manifest into a deterministic SHA-256 baseline with Ed25519-signed provenance receipt and invisible Unicode concealment scan.",
  verify:
    "Verify an observed MCP server tools/list manifest against a pinned baseline to detect silent rug pulls, tool poisoning, schema tampering, and annotation privilege shifts with an Ed25519-signed receipt.",
};

const exampleManifest = buildGuardManifest([guardDiscoveryTool]);
export const guardDiscoveryInputs = {
  pin: { server_id: "example-mcp-server", tools: [guardDiscoveryTool] },
  verify: {
    server_id: "example-mcp-server",
    baseline_manifest_sha256: exampleManifest.manifest_sha256,
    observed_tools: [guardDiscoveryTool],
  },
};
const exampleReceiptFields = {
  schema_version: "1.0",
  server_id: "example-mcp-server",
  issued_at: "2026-11-30T00:00:00.000Z",
  issuer_kid: "0".repeat(64),
  jwks_url: GUARD_JWKS_URL,
  payload_sha256: "0".repeat(64),
  signature_ed25519: "A".repeat(86),
  tool_count: 1,
  allow_execution: true,
  findings: [],
};
const exampleVerification = {
  baseline_manifest_sha256: exampleManifest.manifest_sha256,
  observed_manifest_sha256: exampleManifest.manifest_sha256,
  verdict: "VERIFIED",
  allow_execution: true,
  drift_detected: false,
  findings: [],
};
const examples = {
  pin: {
    ok: true,
    receipt: {
      ...exampleReceiptFields,
      receipt_type: "mcp_manifest_pin_v1",
      manifest_sha256: exampleManifest.manifest_sha256,
      tool_hashes: exampleManifest.tool_hashes,
      tool_definitions: exampleManifest.tool_definitions,
      verdict: "PINNED",
      warnings: [],
      clean: true,
    },
    summary: {
      server_id: "example-mcp-server",
      tool_count: 1,
      manifest_sha256: exampleManifest.manifest_sha256,
      tool_hashes: exampleManifest.tool_hashes,
      concealment_warnings: [],
      clean: true,
    },
  },
  verify: {
    ok: true,
    ...exampleVerification,
    receipt: {
      ...exampleReceiptFields,
      ...exampleVerification,
      receipt_type: "mcp_rug_pull_verification_v1",
      tool_count: 1,
    },
  },
};

/** Discovery is public documentation. Never mint a genuine signed receipt here. */
export function guardDiscovery(
  mode: "pin" | "verify",
): Record<string, unknown> {
  const inputSchema =
    mode === "pin"
      ? {
          ...object(
            {
              server_id: serverId,
              server_version: { type: "string", maxLength: 2048 },
              scope: { type: "string", maxLength: 2048 },
              tools: toolsSchema,
            },
            ["server_id", "tools"],
          ),
          additionalProperties: false,
        }
      : {
          ...object(
            {
              server_id: serverId,
              observed_tools: toolsSchema,
              baseline_receipt: pinReceipt,
              baseline_manifest_sha256: digest,
              baseline_tool_hashes: hashes,
              fail_on_concealment: bool,
            },
            ["server_id", "observed_tools"],
          ),
          oneOf: [
            {
              required: ["baseline_receipt"],
              not: {
                anyOf: [
                  { required: ["baseline_manifest_sha256"] },
                  { required: ["baseline_tool_hashes"] },
                ],
              },
            },
            {
              required: ["baseline_manifest_sha256"],
              not: { required: ["baseline_receipt"] },
            },
          ],
          additionalProperties: false,
        };
  const outputSchema =
    mode === "pin"
      ? object({
          ok: { type: "boolean", const: true },
          receipt: pinReceipt,
          summary: object({
            server_id: text,
            tool_count: { type: "integer" },
            manifest_sha256: digest,
            tool_hashes: hashes,
            concealment_warnings: findings,
            clean: bool,
          }),
        })
      : object({
          ok: { type: "boolean", const: true },
          verdict: verificationFields.verdict,
          allow_execution: bool,
          drift_detected: bool,
          findings,
          receipt: verifyReceipt,
        });
  return declareDiscoveryExtension({
    bodyType: "json",
    input: guardDiscoveryInputs[mode],
    inputSchema: { ...draft, ...inputSchema },
    output: { example: examples[mode], schema: { ...draft, ...outputSchema } },
  });
}
