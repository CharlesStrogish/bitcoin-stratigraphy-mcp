// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import type { ContextGuardInput } from "@workspace/api-zod";
import { AGENT_YIELD_COVENANT } from "./agent-yield-invariant";
import { issuerKeyId } from "./article12-signature";
import {
  ContextGuardInputError,
  evaluateContextPoisoning,
  validateContextGuardInput,
} from "./context-poisoning-guard";
import { jcs } from "./jcs";
import {
  PQC_ALGORITHM,
  PQC_JWKS_URL,
  PQC_SIGNATURE_BYTES,
  PQC_STANDARD,
  signSlhDsaSha2128s,
  verifySlhDsaSha2128s,
  type PqcKeyMaterial,
} from "./pqc-slh-dsa";
import {
  GUARD_JWKS_URL,
  GuardInputError,
  canonicalGuardJson,
  isObject,
  pinGuardManifest,
  verifyGuardManifest,
  type Finding as ManifestFinding,
} from "./rug-pull-guard";

export const PREFLIGHT_RECEIPT_TYPE = "preflight_seal_v1" as const;
export const PREFLIGHT_SCHEMA_VERSION = "1.0.0" as const;

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const ALLOWED_TOP_FIELDS = new Set(["manifest", "context", "agent_ref_sha256"]);
const ALLOWED_MANIFEST_FIELDS = new Set([
  "server_id",
  "tools",
  "expected_manifest_sha256",
]);

export const MANIFEST_THREAT_TAXONOMY = [
  "OWASP-ASI04",
  "MITRE-ATLAS-AML.T0109",
  "MITRE-ATLAS-AML.T0110",
] as const;

export const CONTEXT_THREAT_TAXONOMY = [
  "OWASP-ASI01",
  "OWASP-ASI06",
  "MITRE-ATLAS-AML.T0080",
] as const;

export class PreflightSealInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PreflightSealInputError";
  }
}

export type ValidatedPreflightManifest = Readonly<{
  server_id: string;
  tools: unknown[];
  expected_manifest_sha256?: string;
}>;

export type ValidatedPreflightSealInput = Readonly<{
  manifest?: ValidatedPreflightManifest;
  context?: ContextGuardInput;
  agent_ref_sha256: string | null;
}>;

export type PreflightManifestSummary = Readonly<{
  evaluated: boolean;
  mode: "pin" | "verify" | null;
  manifest_sha256: string | null;
  expected_manifest_sha256: string | null;
  drift_detected: boolean;
  allow_execution: boolean;
  tool_count: number;
  finding_count: number;
  warning_count: number;
  finding_codes: string[];
  warning_codes: string[];
}>;

export type PreflightContextSummary = Readonly<{
  evaluated: boolean;
  context_items_sha256: string | null;
  verdict: string | null;
  allow_ingestion: boolean;
  poisoning_detected: boolean;
  item_count: number;
  finding_count: number;
  finding_codes: string[];
}>;

export type PreflightSealReceiptBody = Readonly<{
  receipt_type: typeof PREFLIGHT_RECEIPT_TYPE;
  schema_version: typeof PREFLIGHT_SCHEMA_VERSION;
  issued_at: string;
  verdict: "CLEAN" | "BLOCKED";
  allow_execution: boolean;
  agent_ref_sha256: string | null;
  manifest_sha256: string | null;
  context_items_sha256: string | null;
  preflight_bundle_sha256: string;
  manifest_result: PreflightManifestSummary;
  context_result: PreflightContextSummary;
  threat_taxonomy: string[];
  yield_floor_bps: number;
  classical_alg: "Ed25519";
  classical_kid: string;
  classical_jwks_url: string;
  pqc_alg: typeof PQC_ALGORITHM;
  pqc_standard: typeof PQC_STANDARD;
  pqc_kid: string;
  pqc_jwks_url: string;
}>;

export type SignedPreflightSealReceipt = PreflightSealReceiptBody &
  Readonly<{
    payload_sha256: string;
    signature_ed25519: string;
    signature_slh_dsa_sha2_128s: string;
  }>;

export type PreflightSealResponse = Readonly<{
  ok: true;
  verdict: "CLEAN" | "BLOCKED";
  allow_execution: boolean;
  receipt: SignedPreflightSealReceipt;
  verification: Readonly<{
    hybrid_mode: "dual_must_verify";
    classical_alg: "Ed25519";
    pqc_alg: typeof PQC_ALGORITHM;
    pqc_signature_bytes: typeof PQC_SIGNATURE_BYTES;
    jwks_classical: string;
    jwks_pqc: string;
  }>;
}>;

function sha256Hex(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Strict fail-closed validation BEFORE payment challenge/settlement.
 * Errors never echo raw payload values.
 */
export function validatePreflightSealInput(
  input: unknown,
): ValidatedPreflightSealInput {
  if (
    !isObject(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input))
  ) {
    throw new PreflightSealInputError("Request body must be a JSON object");
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED_TOP_FIELDS.has(key)) {
      throw new PreflightSealInputError("Unknown request field");
    }
  }
  if (input.manifest === undefined && input.context === undefined) {
    throw new PreflightSealInputError(
      "At least one of manifest or context is required",
    );
  }

  let agentRefSha256: string | null = null;
  if (input.agent_ref_sha256 !== undefined) {
    if (
      typeof input.agent_ref_sha256 !== "string" ||
      !SHA256_HEX_RE.test(input.agent_ref_sha256)
    ) {
      throw new PreflightSealInputError(
        "agent_ref_sha256 must be a 64-character hex SHA-256 digest",
      );
    }
    agentRefSha256 = input.agent_ref_sha256.toLowerCase();
  }

  let validatedManifest: ValidatedPreflightManifest | undefined;
  if (input.manifest !== undefined) {
    if (
      !isObject(input.manifest) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input.manifest))
    ) {
      throw new PreflightSealInputError("manifest must be a JSON object");
    }
    for (const key of Object.keys(input.manifest)) {
      if (!ALLOWED_MANIFEST_FIELDS.has(key)) {
        throw new PreflightSealInputError("Unknown manifest field");
      }
    }
    if (
      typeof input.manifest.server_id !== "string" ||
      !input.manifest.server_id.trim() ||
      input.manifest.server_id.length > 2048
    ) {
      throw new PreflightSealInputError(
        "manifest.server_id must be a non-empty string",
      );
    }
    if (!Array.isArray(input.manifest.tools)) {
      throw new PreflightSealInputError("manifest.tools must be an array");
    }
    let expectedHash: string | undefined;
    if (input.manifest.expected_manifest_sha256 !== undefined) {
      if (
        typeof input.manifest.expected_manifest_sha256 !== "string" ||
        !SHA256_HEX_RE.test(input.manifest.expected_manifest_sha256)
      ) {
        throw new PreflightSealInputError(
          "manifest.expected_manifest_sha256 must be a 64-character hex SHA-256 digest",
        );
      }
      expectedHash = input.manifest.expected_manifest_sha256.toLowerCase();
    }
    // Validate JSON safety & tool shapes via canonicalGuardJson before settlement.
    try {
      canonicalGuardJson(input.manifest);
    } catch {
      throw new PreflightSealInputError("Invalid manifest JSON payload");
    }
    validatedManifest = {
      server_id: input.manifest.server_id,
      tools: input.manifest.tools,
      ...(expectedHash ? { expected_manifest_sha256: expectedHash } : {}),
    };
  }

  let validatedContext: ContextGuardInput | undefined;
  if (input.context !== undefined) {
    if (
      !isObject(input.context) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input.context))
    ) {
      throw new PreflightSealInputError("context must be a JSON object");
    }
    const normalizedContext: Record<string, unknown> = {
      ...input.context,
      source_id:
        input.context.source_id === undefined
          ? "preflight-context"
          : input.context.source_id,
    };
    try {
      validatedContext = validateContextGuardInput(normalizedContext);
    } catch (error) {
      if (error instanceof ContextGuardInputError) {
        throw new PreflightSealInputError("Invalid context payload");
      }
      throw new PreflightSealInputError("Invalid context payload");
    }
  }

  return {
    manifest: validatedManifest,
    context: validatedContext,
    agent_ref_sha256: agentRefSha256,
  };
}

/**
 * Execute manifest and/or context evaluation deterministically and issue a
 * zero-echo hybrid Ed25519 + NIST FIPS 205 (SLH-DSA-SHA2-128s) receipt.
 */
export function executePreflightSeal(
  validated: ValidatedPreflightSealInput,
  issuerKey: KeyObject,
  pqcKey: PqcKeyMaterial,
  now: Date = new Date(),
): PreflightSealResponse {
  let manifestSha256: string | null = null;
  let manifestClean = true;
  let manifestSummary: PreflightManifestSummary = {
    evaluated: false,
    mode: null,
    manifest_sha256: null,
    expected_manifest_sha256: null,
    drift_detected: false,
    allow_execution: true,
    tool_count: 0,
    finding_count: 0,
    warning_count: 0,
    finding_codes: [],
    warning_codes: [],
  };

  const taxonomy: string[] = [];

  if (validated.manifest) {
    taxonomy.push(...MANIFEST_THREAT_TAXONOMY);
    try {
      if (validated.manifest.expected_manifest_sha256) {
        const verified = verifyGuardManifest(
          {
            server_id: validated.manifest.server_id,
            observed_tools: validated.manifest.tools,
            baseline_manifest_sha256: validated.manifest.expected_manifest_sha256,
          },
          issuerKey,
        );
        const findings: ManifestFinding[] = Array.isArray(verified.findings)
          ? (verified.findings as ManifestFinding[])
          : [];
        const drift =
          verified.verdict !== "VERIFIED" ||
          verified.drift_detected === true ||
          !verified.allow_execution;
        manifestSha256 = String(verified.receipt.observed_manifest_sha256);
        manifestClean = !drift && findings.length === 0;
        manifestSummary = {
          evaluated: true,
          mode: "verify",
          manifest_sha256: manifestSha256,
          expected_manifest_sha256: validated.manifest.expected_manifest_sha256,
          drift_detected: drift,
          allow_execution: manifestClean,
          tool_count: Number(
            verified.receipt.tool_count ?? validated.manifest.tools.length,
          ),
          finding_count: findings.length,
          warning_count: 0,
          finding_codes: [...new Set(findings.map((f) => f.code))].sort(),
          warning_codes: [],
        };
      } else {
        const pinned = pinGuardManifest(
          {
            server_id: validated.manifest.server_id,
            tools: validated.manifest.tools,
          },
          issuerKey,
        );
        const warnings: ManifestFinding[] = Array.isArray(
          pinned.summary.concealment_warnings,
        )
          ? (pinned.summary.concealment_warnings as ManifestFinding[])
          : [];
        manifestSha256 = String(pinned.summary.manifest_sha256);
        manifestClean = pinned.summary.clean === true && warnings.length === 0;
        manifestSummary = {
          evaluated: true,
          mode: "pin",
          manifest_sha256: manifestSha256,
          expected_manifest_sha256: null,
          drift_detected: false,
          allow_execution: manifestClean,
          tool_count: Number(
            pinned.summary.tool_count ?? validated.manifest.tools.length,
          ),
          finding_count: 0,
          warning_count: warnings.length,
          finding_codes: [],
          warning_codes: [...new Set(warnings.map((w) => w.code))].sort(),
        };
      }
    } catch (error) {
      if (error instanceof GuardInputError) {
        throw new PreflightSealInputError("Invalid manifest payload");
      }
      throw error;
    }
  }

  let contextItemsSha256: string | null = null;
  let contextClean = true;
  let contextSummary: PreflightContextSummary = {
    evaluated: false,
    context_items_sha256: null,
    verdict: null,
    allow_ingestion: true,
    poisoning_detected: false,
    item_count: 0,
    finding_count: 0,
    finding_codes: [],
  };

  if (validated.context) {
    taxonomy.push(...CONTEXT_THREAT_TAXONOMY);
    const contextReceipt = evaluateContextPoisoning(
      validated.context,
      issuerKey,
      now.getTime(),
    );
    contextItemsSha256 = sha256Hex(canonicalGuardJson(validated.context.items));
    contextClean =
      contextReceipt.verdict === "CLEAN" &&
      contextReceipt.allow_ingestion === true &&
      !contextReceipt.poisoning_detected &&
      contextReceipt.findings.length === 0;
    contextSummary = {
      evaluated: true,
      context_items_sha256: contextItemsSha256,
      verdict: contextReceipt.verdict,
      allow_ingestion: contextReceipt.allow_ingestion,
      poisoning_detected: contextReceipt.poisoning_detected,
      item_count: validated.context.items.length,
      finding_count: contextReceipt.findings.length,
      finding_codes: [
        ...new Set(contextReceipt.findings.map((f) => f.code)),
      ].sort(),
    };
  }

  const verdict: "CLEAN" | "BLOCKED" =
    manifestClean && contextClean ? "CLEAN" : "BLOCKED";
  const allowExecution = verdict === "CLEAN";

  const preflightBundleSha256 = sha256Hex(
    jcs({
      agent_ref_sha256: validated.agent_ref_sha256,
      context_items_sha256: contextItemsSha256,
      manifest_sha256: manifestSha256,
      verdict,
    }),
  );

  const body: PreflightSealReceiptBody = {
    receipt_type: PREFLIGHT_RECEIPT_TYPE,
    schema_version: PREFLIGHT_SCHEMA_VERSION,
    issued_at: now.toISOString(),
    verdict,
    allow_execution: allowExecution,
    agent_ref_sha256: validated.agent_ref_sha256,
    manifest_sha256: manifestSha256,
    context_items_sha256: contextItemsSha256,
    preflight_bundle_sha256: preflightBundleSha256,
    manifest_result: manifestSummary,
    context_result: contextSummary,
    threat_taxonomy: taxonomy,
    yield_floor_bps: AGENT_YIELD_COVENANT.min_yield_bps,
    classical_alg: "Ed25519",
    classical_kid: issuerKeyId(issuerKey),
    classical_jwks_url: GUARD_JWKS_URL,
    pqc_alg: PQC_ALGORITHM,
    pqc_standard: PQC_STANDARD,
    pqc_kid: pqcKey.kid,
    pqc_jwks_url: PQC_JWKS_URL,
  };

  const canonical = jcs(body);
  const messageBytes = Buffer.from(canonical, "utf8");
  const payloadSha256 = sha256Hex(messageBytes);
  const signatureEd25519 = sign(null, messageBytes, issuerKey).toString(
    "base64url",
  );
  const signatureSlhDsa = Buffer.from(
    signSlhDsaSha2128s(messageBytes, pqcKey.secretKey),
  ).toString("base64url");

  return {
    ok: true,
    verdict,
    allow_execution: allowExecution,
    receipt: {
      ...body,
      payload_sha256: payloadSha256,
      signature_ed25519: signatureEd25519,
      signature_slh_dsa_sha2_128s: signatureSlhDsa,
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
}

/** Independent dual-must-verify helper matching offline verifier semantics. */
export function verifyPreflightSealReceipt(
  receipt: SignedPreflightSealReceipt,
  classicalPublicKey: KeyObject,
  pqcPublicKeyBytes: Uint8Array,
): { ok: boolean; ed25519Valid: boolean; pqcValid: boolean; payloadMatches: boolean } {
  const {
    payload_sha256,
    signature_ed25519,
    signature_slh_dsa_sha2_128s,
    ...body
  } = receipt;
  const canonical = jcs(body);
  const messageBytes = Buffer.from(canonical, "utf8");
  const expectedPayloadHash = sha256Hex(messageBytes);
  const payloadMatches = expectedPayloadHash === payload_sha256;
  const pub =
    classicalPublicKey.type === "private"
      ? createPublicKey(classicalPublicKey)
      : classicalPublicKey;
  const ed25519Valid = verify(
    null,
    messageBytes,
    pub,
    Buffer.from(signature_ed25519, "base64url"),
  );
  const pqcValid = verifySlhDsaSha2128s(
    Buffer.from(signature_slh_dsa_sha2_128s, "base64url"),
    messageBytes,
    pqcPublicKeyBytes,
  );
  return {
    ok: payloadMatches && ed25519Valid && pqcValid,
    ed25519Valid,
    pqcValid,
    payloadMatches,
  };
}
