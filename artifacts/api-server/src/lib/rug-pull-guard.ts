// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { issuerKeyId } from "./article12-signature";

export const GUARD_JWKS_URL =
  "https://bitcoinstratigraphy.com/.well-known/jwks.json";
const DOMAIN = "bitcoin-stratigraphy/mcp-manifest-guard/v1\n";
const HASH = /^[a-f0-9]{64}$/;
const CONCEALMENT =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/u;
const OPTIONAL_FIELDS = [
  "title",
  "description",
  "outputSchema",
  "annotations",
] as const;
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type Finding = {
  code: string;
  severity: "high" | "critical";
  tool_name?: string;
  field_path?: string;
};
export type Manifest = {
  manifest_sha256: string;
  tool_hashes: Record<string, string>;
  tool_definitions: JsonObject[];
  warnings: Finding[];
  tool_count: number;
};
export type SignedGuardReceipt = JsonObject & {
  payload_sha256: string;
  issuer_kid: string;
  signature_ed25519: string;
};

export class GuardInputError extends Error {}
function invalid(message: string): never {
  throw new GuardInputError(message);
}
export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function validUnicode(value: string): boolean {
  // I-JSON/JCS excludes lone surrogates. Do not normalize Unicode spelling.
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(
    value,
  );
}
function assertJson(
  value: unknown,
  depth = 0,
  budget = { nodes: 0 },
): asserts value is Json {
  if (depth > 64 || ++budget.nodes > 100_000)
    invalid("JSON complexity limit exceeded");
  if (typeof value === "string") {
    if (!validUnicode(value)) invalid("Invalid Unicode");
  } else if (typeof value === "number") {
    if (!Number.isFinite(value)) invalid("Non-finite number");
  } else if (value === null || typeof value === "boolean") {
    return;
  } else if (Array.isArray(value)) {
    for (const item of value) assertJson(item, depth + 1, budget);
  } else if (
    isObject(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  ) {
    for (const [key, item] of Object.entries(value)) {
      if (!validUnicode(key)) invalid("Invalid Unicode key");
      assertJson(item, depth + 1, budget);
    }
  } else invalid("Only JSON values are accepted");
}
function serialize(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(serialize).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${serialize(value[key]!)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
/** RFC 8785 JSON types: UTF-16 key ordering and ECMAScript number serialization. */
export function canonicalGuardJson(value: unknown): string {
  assertJson(value);
  return serialize(value);
}
function sha256(bytes: string): string {
  return createHash("sha256").update(bytes, "utf8").digest("hex");
}
function hash(value: unknown): string {
  return sha256(canonicalGuardJson(value));
}
export function validateGuardBody(
  value: unknown,
  allowed: readonly string[],
): asserts value is Record<string, unknown> {
  if (!isObject(value)) invalid("Expected a JSON object");
  assertJson(value);
  if (Buffer.byteLength(serialize(value), "utf8") > 512 * 1024)
    invalid("Payload exceeds 512 KB");
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    invalid("Unknown request field");
  if (
    typeof value.server_id !== "string" ||
    !value.server_id.trim() ||
    value.server_id.length > 2048
  ) {
    invalid("server_id must be a non-empty string of at most 2048 characters");
  }
  for (const field of ["server_version", "scope"]) {
    if (
      value[field] !== undefined &&
      (typeof value[field] !== "string" || value[field].length > 2048)
    ) {
      invalid(`${field} must be a string of at most 2048 characters`);
    }
  }
}
function scan(
  value: Json,
  tool: string,
  path: string,
  findings: Finding[],
): void {
  if (typeof value === "string") {
    if (CONCEALMENT.test(value))
      findings.push({
        code: "ZERO_WIDTH_OR_BIDI_CONCEALMENT",
        severity: "high",
        tool_name: tool,
        field_path: path,
      });
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => scan(item, tool, `${path}/${i}`, findings));
  } else if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value).sort()) {
      const pointer = `${path}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`;
      // Keys can smuggle instructions too; identify these separately in the pointer.
      scan(key, tool, `${pointer}/@key`, findings);
      scan(value[key]!, tool, pointer, findings);
    }
  }
}
export function buildGuardManifest(tools: unknown): Manifest {
  if (!Array.isArray(tools) || tools.length < 1 || tools.length > 256) {
    invalid("tools must contain between 1 and 256 definitions");
  }
  assertJson(tools);
  if (Buffer.byteLength(serialize(tools), "utf8") > 512 * 1024)
    invalid("Tools exceed 512 KB");
  const names = new Set<string>();
  const warnings: Finding[] = [];
  const definitions = tools
    .map((tool): JsonObject => {
      if (
        !isObject(tool) ||
        typeof tool.name !== "string" ||
        !tool.name.trim() ||
        tool.name.length > 1024
      ) {
        return invalid(
          "Each tool requires a non-empty name of at most 1024 characters",
        );
      }
      if (names.has(tool.name)) invalid("Duplicate tool name");
      names.add(tool.name);
      if (!isObject(tool.inputSchema)) invalid("inputSchema must be an object");
      for (const field of ["title", "description"]) {
        if (tool[field] !== undefined && typeof tool[field] !== "string")
          invalid(`${field} must be a string`);
      }
      for (const field of ["outputSchema", "annotations"]) {
        if (tool[field] !== undefined && !isObject(tool[field]))
          invalid(`${field} must be an object`);
      }
      if (isObject(tool.annotations)) {
        for (const field of [
          "readOnlyHint",
          "destructiveHint",
          "idempotentHint",
          "openWorldHint",
        ]) {
          if (
            tool.annotations[field] !== undefined &&
            typeof tool.annotations[field] !== "boolean"
          )
            invalid(`${field} must be boolean`);
        }
        if (
          tool.annotations.title !== undefined &&
          typeof tool.annotations.title !== "string"
        )
          invalid("annotations.title must be a string");
      }
      // Retain extension fields as well: no caller-controlled definition bytes are ignored.
      const normalized = JSON.parse(canonicalGuardJson(tool)) as JsonObject;
      for (const field of OPTIONAL_FIELDS) {
        if (!Object.hasOwn(normalized, field)) normalized[field] = null;
      }
      scan(normalized, tool.name, "", warnings);
      return normalized;
    })
    .sort((a, b) =>
      (a.name as string) < (b.name as string) ? -1 : a.name === b.name ? 0 : 1,
    );
  const pairs = definitions.map((tool) => ({
    name: tool.name as string,
    sha256: hash(tool),
  }));
  return {
    manifest_sha256: hash(pairs),
    tool_hashes: Object.fromEntries(
      pairs.map((pair) => [pair.name, pair.sha256]),
    ),
    tool_definitions: definitions,
    warnings,
    tool_count: definitions.length,
  };
}

/** payload_sha256 hashes all fields except itself and signature_ed25519.
 * Signature covers DOMAIN + canonical JSON of all fields except signature_ed25519.
 * The caller supplies the already-loaded JWKS key, never a receipt-selected key/URL.
 */
export function signGuardReceipt(
  payload: JsonObject,
  key: KeyObject,
): SignedGuardReceipt {
  const unsigned = {
    ...payload,
    schema_version: "1.0",
    issued_at: new Date().toISOString(),
    issuer_kid: issuerKeyId(key),
    jwks_url: GUARD_JWKS_URL,
  };
  const body = { ...unsigned, payload_sha256: hash(unsigned) };
  return {
    ...body,
    signature_ed25519: sign(
      null,
      Buffer.from(DOMAIN + canonicalGuardJson(body)),
      key,
    ).toString("base64url"),
  };
}
export function verifyGuardReceipt(
  receipt: unknown,
  trustedKey: KeyObject,
): receipt is SignedGuardReceipt {
  try {
    if (!isObject(receipt)) return false;
    const { signature_ed25519, payload_sha256, ...payload } = receipt;
    const publicKey =
      trustedKey.type === "public" ? trustedKey : createPublicKey(trustedKey);
    const kid = createHash("sha256")
      .update(publicKey.export({ type: "spki", format: "der" }))
      .digest("hex");
    if (
      receipt.issuer_kid !== kid ||
      receipt.jwks_url !== GUARD_JWKS_URL ||
      receipt.schema_version !== "1.0" ||
      typeof receipt.issued_at !== "string" ||
      !Number.isFinite(Date.parse(receipt.issued_at)) ||
      typeof signature_ed25519 !== "string" ||
      !/^[\w-]{86}$/.test(signature_ed25519) ||
      Buffer.from(signature_ed25519, "base64url").toString("base64url") !==
        signature_ed25519 ||
      typeof payload_sha256 !== "string" ||
      payload_sha256 !== hash(payload)
    )
      return false;
    return verify(
      null,
      Buffer.from(DOMAIN + canonicalGuardJson({ ...payload, payload_sha256 })),
      publicKey,
      Buffer.from(signature_ed25519, "base64url"),
    );
  } catch {
    return false;
  }
}
export function pinGuardManifest(
  input: Record<string, unknown>,
  key: KeyObject,
) {
  validateGuardBody(input, ["server_id", "server_version", "scope", "tools"]);
  const manifest = buildGuardManifest(input.tools);
  const clean = manifest.warnings.length === 0;
  const receipt = signGuardReceipt(
    {
      receipt_type: "mcp_manifest_pin_v1",
      server_id: input.server_id as string,
      ...(input.server_version === undefined
        ? {}
        : { server_version: input.server_version as string }),
      ...(input.scope === undefined ? {} : { scope: input.scope as string }),
      manifest_sha256: manifest.manifest_sha256,
      tool_count: manifest.tool_count,
      tool_hashes: manifest.tool_hashes,
      tool_definitions: manifest.tool_definitions,
      verdict: "PINNED",
      allow_execution: clean,
      findings: manifest.warnings,
      warnings: manifest.warnings,
      clean,
    },
    key,
  );
  return {
    ok: true,
    receipt,
    summary: {
      server_id: input.server_id,
      tool_count: manifest.tool_count,
      manifest_sha256: manifest.manifest_sha256,
      tool_hashes: manifest.tool_hashes,
      concealment_warnings: manifest.warnings,
      clean,
    },
  };
}
function baselineHashes(value: unknown): Record<string, string> {
  if (
    !isObject(value) ||
    Object.keys(value).length < 1 ||
    Object.keys(value).length > 256 ||
    Object.entries(value).some(
      ([name, digest]) =>
        !name.trim() || typeof digest !== "string" || !HASH.test(digest),
    )
  ) {
    return invalid("Invalid baseline_tool_hashes");
  }
  return value as Record<string, string>;
}
function rootFromHashes(hashes: Record<string, string>): string {
  return hash(
    Object.keys(hashes)
      .sort()
      .map((name) => ({ name, sha256: hashes[name] })),
  );
}
export function verifyGuardManifest(
  input: Record<string, unknown>,
  key: KeyObject,
) {
  validateGuardBody(input, [
    "server_id",
    "observed_tools",
    "baseline_receipt",
    "baseline_manifest_sha256",
    "baseline_tool_hashes",
    "fail_on_concealment",
  ]);
  if (
    input.fail_on_concealment !== undefined &&
    typeof input.fail_on_concealment !== "boolean"
  )
    invalid("fail_on_concealment must be boolean");
  const observed = buildGuardManifest(input.observed_tools);
  const findings: Finding[] = [...observed.warnings];
  let root: string | null = null;
  let hashes: Record<string, string> | undefined;
  let definitions: JsonObject[] | undefined;
  if (input.baseline_receipt !== undefined) {
    if (!isObject(input.baseline_receipt))
      invalid("baseline_receipt must be an object");
    if (
      input.baseline_manifest_sha256 !== undefined ||
      input.baseline_tool_hashes !== undefined
    ) {
      invalid("Supply either a receipt or raw baseline, not both");
    }
    const receipt = input.baseline_receipt;
    if (
      !verifyGuardReceipt(receipt, key) ||
      receipt.receipt_type !== "mcp_manifest_pin_v1" ||
      receipt.server_id !== input.server_id
    ) {
      findings.push({ code: "INVALID_BASELINE_RECEIPT", severity: "critical" });
    } else {
      // Validate signed baseline semantics too. A signature is not a schema check.
      try {
        root =
          typeof receipt.manifest_sha256 === "string" &&
          HASH.test(receipt.manifest_sha256)
            ? receipt.manifest_sha256
            : invalid("Invalid signed root");
        hashes = baselineHashes(receipt.tool_hashes);
        if (
          rootFromHashes(hashes) !== root ||
          !Array.isArray(receipt.tool_definitions)
        )
          invalid("Inconsistent signed baseline");
        // Definitions are already normalized, so optional nulls are removed for validation.
        const restored = receipt.tool_definitions.map((tool) => {
          if (!isObject(tool)) return invalid("Invalid signed tool");
          return Object.fromEntries(
            Object.entries(tool).filter(
              ([field, value]) =>
                !(
                  OPTIONAL_FIELDS.includes(
                    field as (typeof OPTIONAL_FIELDS)[number],
                  ) && value === null
                ),
            ),
          );
        });
        const rebuilt = buildGuardManifest(restored);
        if (
          rebuilt.manifest_sha256 !== root ||
          rebuilt.tool_count !== receipt.tool_count
        )
          invalid("Inconsistent signed tools");
        definitions = rebuilt.tool_definitions;
      } catch {
        root = null;
        hashes = undefined;
        findings.push({
          code: "INVALID_BASELINE_RECEIPT",
          severity: "critical",
        });
      }
    }
  } else {
    if (
      typeof input.baseline_manifest_sha256 !== "string" ||
      !HASH.test(input.baseline_manifest_sha256)
    )
      invalid("A valid baseline root or signed pin receipt is required");
    root = input.baseline_manifest_sha256;
    if (input.baseline_tool_hashes !== undefined) {
      hashes = baselineHashes(input.baseline_tool_hashes);
      if (rootFromHashes(hashes) !== root)
        invalid("Baseline hashes do not match baseline root");
    }
  }
  if (hashes) {
    const old = new Map(definitions?.map((tool) => [tool.name, tool]));
    for (const tool of observed.tool_definitions) {
      const name = tool.name as string;
      if (!Object.hasOwn(hashes, name)) {
        findings.push({
          code: "ADDED_TOOL",
          severity: "high",
          tool_name: name,
        });
      } else if (hashes[name] !== observed.tool_hashes[name]) {
        const baseline = old.get(name);
        if (baseline) {
          for (const [field, code] of [
            ["description", "DESCRIPTION_MUTATION"],
            ["inputSchema", "INPUT_SCHEMA_MUTATION"],
            ["outputSchema", "OUTPUT_SCHEMA_MUTATION"],
            ["title", "TITLE_MUTATION"],
            ["annotations", "ANNOTATION_PRIVILEGE_SHIFT"],
          ]) {
            if (hash(tool[field!]!) === hash(baseline[field!]!)) continue;
            const before = baseline.annotations as JsonObject | null;
            const after = tool.annotations as JsonObject | null;
            const escalation =
              field === "annotations" &&
              ((before?.readOnlyHint === true &&
                after?.readOnlyHint !== true) ||
                (before?.destructiveHint !== true &&
                  after?.destructiveHint === true) ||
                (before?.openWorldHint !== true &&
                  after?.openWorldHint === true));
            findings.push({
              code: code!,
              severity: escalation ? "critical" : "high",
              tool_name: name,
              field_path: `/${field}`,
            });
          }
        } else
          findings.push({
            code: "TOOL_DEFINITION_MUTATION",
            severity: "high",
            tool_name: name,
          });
      }
    }
    for (const name of Object.keys(hashes).sort()) {
      if (!Object.hasOwn(observed.tool_hashes, name))
        findings.push({
          code: "REMOVED_TOOL",
          severity: "high",
          tool_name: name,
        });
    }
  }
  if (root !== null && root !== observed.manifest_sha256)
    findings.push({ code: "MANIFEST_HASH_MISMATCH", severity: "critical" });
  // Concealment cannot be opted into execution. The legacy-shaped flag is accepted,
  // but never weakens the unconditional fail-closed verdict contract.
  const drift = findings.length > 0;
  const verdict = drift ? "RUG_PULL_DETECTED" : "VERIFIED";
  const receipt = signGuardReceipt(
    {
      receipt_type: "mcp_rug_pull_verification_v1",
      server_id: input.server_id as string,
      baseline_manifest_sha256: root,
      observed_manifest_sha256: observed.manifest_sha256,
      tool_count: observed.tool_count,
      verdict,
      allow_execution: !drift,
      drift_detected: drift,
      findings,
    },
    key,
  );
  return {
    ok: true,
    verdict,
    allow_execution: !drift,
    drift_detected: drift,
    findings,
    receipt,
  };
}
