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
import { jcs } from "./jcs";
import { GUARD_JWKS_URL, isObject } from "./rug-pull-guard";
import {
  PQC_ALGORITHM,
  PQC_JWKS_URL,
  PQC_SIGNATURE_BYTES,
  PQC_STANDARD,
  signSlhDsaSha2128s,
  verifySlhDsaSha2128s,
  type PqcKeyMaterial,
} from "./pqc-slh-dsa";

export const PQC_ATTEST_SCHEMA_VERSION = "pqc-hybrid-attestation.v1" as const;
export const PQC_ATTEST_RECEIPT_TYPE = "pqc_hybrid_attestation" as const;
export const PQC_ATTEST_VERDICT = "ATTESTED_HYBRID_PQC" as const;

export const PQC_ARTIFACT_TYPES = [
  "mcp_manifest",
  "rag_context",
  "merkle_root",
  "agent_decision",
  "custom_digest",
] as const;

export type PqcArtifactType = (typeof PQC_ARTIFACT_TYPES)[number];
export type PqcMetadataValue = string | number | boolean;
export type PqcMetadata = Record<string, PqcMetadataValue>;

export type ValidatedPqcAttestRequest = Readonly<{
  artifact_sha256: string;
  artifact_type: PqcArtifactType;
  subject_id?: string;
  metadata?: PqcMetadata;
}>;

export type PqcHybridReceiptBody = Readonly<{
  schema_version: typeof PQC_ATTEST_SCHEMA_VERSION;
  receipt_type: typeof PQC_ATTEST_RECEIPT_TYPE;
  verdict: typeof PQC_ATTEST_VERDICT;
  artifact_sha256: string;
  artifact_type: PqcArtifactType;
  subject_id?: string;
  metadata?: PqcMetadata;
  issued_at: string;
  classical_alg: "Ed25519";
  classical_kid: string;
  classical_jwks_url: string;
  pqc_alg: typeof PQC_ALGORITHM;
  pqc_standard: typeof PQC_STANDARD;
  pqc_kid: string;
  pqc_jwks_url: string;
}>;

export type SignedPqcHybridReceipt = PqcHybridReceiptBody &
  Readonly<{
    payload_sha256: string;
    signature_ed25519: string;
    signature_slh_dsa_sha2_128s: string;
  }>;

export type PqcAttestResponse = Readonly<{
  ok: true;
  receipt: SignedPqcHybridReceipt;
  verification: Readonly<{
    hybrid_mode: "dual_must_verify";
    classical_alg: "Ed25519";
    pqc_alg: typeof PQC_ALGORITHM;
    pqc_signature_bytes: typeof PQC_SIGNATURE_BYTES;
    jwks_classical: string;
    jwks_pqc: string;
  }>;
}>;

export class PqcAttestInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PqcAttestInputError";
  }
}

const ALLOWED_FIELDS = new Set([
  "artifact_sha256",
  "artifact_type",
  "subject_id",
  "metadata",
]);
const SHA256_LOWER_HEX = /^[a-f0-9]{64}$/;
const UNPAIRED_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

function assertValidString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new PqcAttestInputError(
      `${field} must be a non-empty string of at most ${maxLength} characters`,
    );
  }
  if (UNPAIRED_SURROGATE.test(value)) {
    throw new PqcAttestInputError(`${field} contains invalid Unicode`);
  }
  return value;
}

/** Strict input validator: rejects unknown top-level fields and invalid types with HTTP 400. */
export function validatePqcAttestRequest(input: unknown): ValidatedPqcAttestRequest {
  if (
    !isObject(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input))
  ) {
    throw new PqcAttestInputError("Expected a JSON object");
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED_FIELDS.has(key)) {
      throw new PqcAttestInputError("Unknown request field");
    }
  }
  if (
    typeof input.artifact_sha256 !== "string" ||
    !SHA256_LOWER_HEX.test(input.artifact_sha256)
  ) {
    throw new PqcAttestInputError(
      "artifact_sha256 must be a lowercase 64-character hex SHA-256 digest",
    );
  }
  if (
    typeof input.artifact_type !== "string" ||
    !(PQC_ARTIFACT_TYPES as readonly string[]).includes(input.artifact_type)
  ) {
    throw new PqcAttestInputError("Invalid artifact_type");
  }
  let subjectId: string | undefined;
  if (input.subject_id !== undefined) {
    subjectId = assertValidString(input.subject_id, "subject_id", 128);
  }
  let metadata: PqcMetadata | undefined;
  if (input.metadata !== undefined) {
    if (
      !isObject(input.metadata) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input.metadata))
    ) {
      throw new PqcAttestInputError("metadata must be a flat JSON object");
    }
    const entries = Object.entries(input.metadata);
    if (entries.length > 8) {
      throw new PqcAttestInputError("metadata supports at most 8 keys");
    }
    const clean: PqcMetadata = {};
    for (const [k, v] of entries) {
      if (!k || k.length > 64 || UNPAIRED_SURROGATE.test(k)) {
        throw new PqcAttestInputError("Invalid metadata key");
      }
      if (typeof v === "string") {
        if (UNPAIRED_SURROGATE.test(v)) {
          throw new PqcAttestInputError("Invalid metadata string value");
        }
        clean[k] = v;
      } else if (typeof v === "number") {
        if (!Number.isFinite(v)) {
          throw new PqcAttestInputError("metadata numbers must be finite");
        }
        clean[k] = v;
      } else if (typeof v === "boolean") {
        clean[k] = v;
      } else {
        throw new PqcAttestInputError(
          "metadata values must be string, finite number, or boolean",
        );
      }
    }
    if (Buffer.byteLength(jcs(clean), "utf8") > 1024) {
      throw new PqcAttestInputError("metadata exceeds 1 KB serialized limit");
    }
    metadata = clean;
  }
  return {
    artifact_sha256: input.artifact_sha256,
    artifact_type: input.artifact_type as PqcArtifactType,
    ...(subjectId !== undefined ? { subject_id: subjectId } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

/**
 * Build RFC 8785 canonical receipt bytes and sign the EXACT SAME canonical bytes
 * with both classical Ed25519 and NIST FIPS 205 SLH-DSA-SHA2-128s.
 */
export function attestHybridPqc(
  request: ValidatedPqcAttestRequest,
  ed25519Key: KeyObject,
  pqcKey: PqcKeyMaterial,
  issuedAt: string = new Date().toISOString(),
): PqcAttestResponse {
  if (
    ed25519Key.type !== "private" ||
    ed25519Key.asymmetricKeyType !== "ed25519"
  ) {
    throw new Error("Ed25519 private key required for hybrid PQC attestation");
  }
  const canonicalBody: PqcHybridReceiptBody = {
    schema_version: PQC_ATTEST_SCHEMA_VERSION,
    receipt_type: PQC_ATTEST_RECEIPT_TYPE,
    verdict: PQC_ATTEST_VERDICT,
    artifact_sha256: request.artifact_sha256,
    artifact_type: request.artifact_type,
    ...(request.subject_id !== undefined ? { subject_id: request.subject_id } : {}),
    ...(request.metadata !== undefined ? { metadata: request.metadata } : {}),
    issued_at: issuedAt,
    classical_alg: "Ed25519",
    classical_kid: issuerKeyId(ed25519Key),
    classical_jwks_url: GUARD_JWKS_URL,
    pqc_alg: PQC_ALGORITHM,
    pqc_standard: PQC_STANDARD,
    pqc_kid: pqcKey.kid,
    pqc_jwks_url: PQC_JWKS_URL,
  };
  const canonicalBytes = Buffer.from(jcs(canonicalBody), "utf8");
  const payloadSha256 = createHash("sha256").update(canonicalBytes).digest("hex");
  const signatureEd25519 = sign(null, canonicalBytes, ed25519Key).toString("base64url");
  const signatureSlhDsa = Buffer.from(
    signSlhDsaSha2128s(canonicalBytes, pqcKey.secretKey),
  ).toString("base64url");

  return {
    ok: true,
    receipt: {
      ...canonicalBody,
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

/** Independent dual-must-verify offline checker over exact RFC 8785 canonical bytes. */
export function verifyHybridPqcReceipt(
  receipt: unknown,
  ed25519PublicKey: KeyObject,
  slhDsaPublicKey: Uint8Array,
): { ok: boolean; ed25519Valid: boolean; pqcValid: boolean; payloadHashValid: boolean } {
  if (!isObject(receipt)) {
    return { ok: false, ed25519Valid: false, pqcValid: false, payloadHashValid: false };
  }
  const {
    payload_sha256,
    signature_ed25519,
    signature_slh_dsa_sha2_128s,
    ...canonicalBody
  } = receipt;
  if (
    typeof payload_sha256 !== "string" ||
    typeof signature_ed25519 !== "string" ||
    typeof signature_slh_dsa_sha2_128s !== "string"
  ) {
    return { ok: false, ed25519Valid: false, pqcValid: false, payloadHashValid: false };
  }
  try {
    const canonicalBytes = Buffer.from(jcs(canonicalBody), "utf8");
    const expectedHash = createHash("sha256").update(canonicalBytes).digest("hex");
    const payloadHashValid = payload_sha256 === expectedHash;

    const edPub =
      ed25519PublicKey.type === "public"
        ? ed25519PublicKey
        : createPublicKey(ed25519PublicKey);
    const edSigBytes = Buffer.from(signature_ed25519, "base64url");
    const ed25519Valid =
      edSigBytes.length === 64 &&
      edSigBytes.toString("base64url") === signature_ed25519 &&
      verify(null, canonicalBytes, edPub, edSigBytes);

    const pqcSigBytes = new Uint8Array(
      Buffer.from(signature_slh_dsa_sha2_128s, "base64url"),
    );
    const pqcValid =
      pqcSigBytes.length === PQC_SIGNATURE_BYTES &&
      Buffer.from(pqcSigBytes).toString("base64url") === signature_slh_dsa_sha2_128s &&
      verifySlhDsaSha2128s(pqcSigBytes, canonicalBytes, slhDsaPublicKey);

    return {
      ok: payloadHashValid && ed25519Valid && pqcValid,
      ed25519Valid,
      pqcValid,
      payloadHashValid,
    };
  } catch {
    return { ok: false, ed25519Valid: false, pqcValid: false, payloadHashValid: false };
  }
}
