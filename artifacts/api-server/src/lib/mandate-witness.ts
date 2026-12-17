// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createPublicKey,
  randomBytes,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { AGENT_YIELD_COVENANT } from "./agent-yield-invariant";
import { issuerKeyId } from "./article12-signature";
import {
  CAUSAL_SCHEMA_VERSION,
  YIELD_SCHEMA_VERSION,
  type SignedCausalChain,
  type SignedYieldReceipt,
} from "./causal-yield-receipt";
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
import { canonicalUrl } from "./public-site";
import { GUARD_JWKS_URL, isObject } from "./rug-pull-guard";

export const MANDATE_SCHEMA_VERSION = "bs.mandate.v1" as const;
export const MANDATE_WITNESS_SCHEMA_VERSION = "bs.mandate.witness.v1" as const;
export const MANDATE_SCHEMA_PATH = "/schemas/bs.mandate.v1.json" as const;
export const MANDATE_WITNESS_PATH = "/api/v1/witness/mandate/seal" as const;
export const MANDATE_WITNESS_FEE_MICRO_USD = 15000 as const;
export const MANDATE_WITNESS_YIELD_MICRO_USD = 3150 as const;

const MANDATE_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const SHA256_LOWER_HEX_RE = /^[a-f0-9]{64}$/;
const ATOMIC_AMOUNT_RE = /^[1-9][0-9]{0,35}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const MAX_SPEND_CAP_MICRO_USD = 1_000_000_000_000_000;
const MAX_RETENTION_SECONDS = 315_360_000;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const MANDATE_PROTOCOLS = [
  "x402",
  "a2a",
  "ap2",
  "l402",
  "multi_cloud",
] as const;
export type MandateProtocol = (typeof MANDATE_PROTOCOLS)[number];

export const MANDATE_CURRENCIES = ["USD", "USDC", "BTC_SATS"] as const;
export type MandateCurrency = (typeof MANDATE_CURRENCIES)[number];

const ALLOWED_TOP_FIELDS = new Set([
  "schema_version",
  "mandate_id",
  "protocol",
  "buyer_ref_sha256",
  "seller_ref_sha256",
  "terms_sha256",
  "spend_cap",
  "privacy_bounds",
  "counterparty_signatures",
]);

const ALLOWED_SPEND_CAP_FIELDS = new Set([
  "max_amount_micro_usd",
  "currency",
  "max_amount_atomic",
  "expires_at",
]);

const ALLOWED_PRIVACY_BOUNDS_FIELDS = new Set([
  "zero_pii",
  "payload_custody",
  "allowed_retention_seconds",
  "data_residency_sha256",
]);

const ALLOWED_COUNTERPARTY_FIELDS = new Set(["buyer", "seller"]);
const ALLOWED_SIGNATURE_FIELDS = new Set([
  "alg",
  "public_key_base64url",
  "sig_base64url",
]);

/**
 * Authoritative MIT-licensed Draft 2020-12 JSON Schema served at
 * GET /schemas/bs.mandate.v1.json (HTTP 200, zero payment, zero auth).
 */
export const BS_MANDATE_V1_JSON_SCHEMA = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: canonicalUrl(MANDATE_SCHEMA_PATH),
  title: "Bitcoin Stratigraphy Neutral Commerce Mandate (bs.mandate.v1)",
  description:
    "Zero-echo, fail-closed neutral commerce mandate schema for autonomous agent dual-signature witnessing (Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s + RFC 6962 Bitcoin time anchor).",
  "x-license": "MIT",
  "x-spdx-license-identifier": "MIT",
  "x-neutrality":
    "Zero-custody, cloud-neutral commerce witness schema for x402, A2A, AP2, and L402 autonomous agents",
  "x-counterparty-signing-input":
    "UTF-8 bytes of RFC 8785 (JCS) canonical JSON of {schema_version, mandate_id, protocol, buyer_ref_sha256, seller_ref_sha256, terms_sha256, spend_cap, privacy_bounds}",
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
    schema_version: {
      type: "string",
      const: MANDATE_SCHEMA_VERSION,
      default: MANDATE_SCHEMA_VERSION,
    },
    mandate_id: {
      type: "string",
      minLength: 8,
      maxLength: 128,
      pattern: "^[A-Za-z0-9._:-]{8,128}$",
    },
    protocol: {
      type: "string",
      enum: [...MANDATE_PROTOCOLS],
    },
    buyer_ref_sha256: {
      type: "string",
      pattern: "^[a-f0-9]{64}$",
      description: "Zero-echo SHA-256 commitment to buyer identity or wallet",
    },
    seller_ref_sha256: {
      type: "string",
      pattern: "^[a-f0-9]{64}$",
      description: "Zero-echo SHA-256 commitment to seller or merchant identity",
    },
    terms_sha256: {
      type: "string",
      pattern: "^[a-f0-9]{64}$",
      description:
        "Zero-echo SHA-256 commitment to off-chain commercial intent, cart, or SLA payload",
    },
    spend_cap: {
      type: "object",
      additionalProperties: false,
      required: ["max_amount_micro_usd", "currency", "expires_at"],
      properties: {
        max_amount_micro_usd: {
          type: "integer",
          minimum: 1,
          maximum: MAX_SPEND_CAP_MICRO_USD,
        },
        currency: {
          type: "string",
          enum: [...MANDATE_CURRENCIES],
        },
        max_amount_atomic: {
          type: "string",
          pattern: "^[1-9][0-9]{0,35}$",
        },
        expires_at: {
          type: "string",
          format: "date-time",
        },
      },
    },
    privacy_bounds: {
      type: "object",
      additionalProperties: false,
      required: ["zero_pii", "payload_custody", "allowed_retention_seconds"],
      properties: {
        zero_pii: {
          type: "boolean",
          const: true,
        },
        payload_custody: {
          type: "string",
          const: "none",
        },
        allowed_retention_seconds: {
          type: "integer",
          minimum: 0,
          maximum: MAX_RETENTION_SECONDS,
        },
        data_residency_sha256: {
          type: "string",
          pattern: "^[a-f0-9]{64}$",
        },
      },
    },
    counterparty_signatures: {
      type: "object",
      additionalProperties: false,
      properties: {
        buyer: {
          $ref: "#/$defs/ed25519CounterpartySignature",
        },
        seller: {
          $ref: "#/$defs/ed25519CounterpartySignature",
        },
      },
    },
    parent_receipt_hash: {
      type: "string",
      pattern: "^[a-f0-9]{64}$",
      description:
        "Optional PB-2 causal_chain.receipt_hash from a preceding guard receipt",
    },
    chain_depth: {
      type: "integer",
      minimum: 0,
      maximum: 1024,
    },
    yield_beneficiary_sha256: {
      type: "string",
      pattern: "^[a-f0-9]{64}$",
      description:
        "Optional zero-echo SHA-256 beneficiary hash for signed 2100 bps yield_receipt accounting",
    },
  },
  $defs: {
    ed25519CounterpartySignature: {
      type: "object",
      additionalProperties: false,
      required: ["alg", "public_key_base64url", "sig_base64url"],
      properties: {
        alg: {
          type: "string",
          const: "EdDSA",
        },
        public_key_base64url: {
          type: "string",
          minLength: 43,
          maxLength: 44,
          pattern: "^[A-Za-z0-9_-]+$",
          description: "Base64url-encoded 32-byte raw Ed25519 public key",
        },
        sig_base64url: {
          type: "string",
          minLength: 86,
          maxLength: 88,
          pattern: "^[A-Za-z0-9_-]+$",
          description:
            "Base64url-encoded 64-byte Ed25519 signature over RFC 8785 canonicalMandate UTF-8 bytes",
        },
      },
    },
  },
});

export class MandateWitnessInputError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "MandateWitnessInputError";
    this.code = code;
  }
}

export interface CanonicalMandateSpendCap {
  max_amount_micro_usd: number;
  currency: MandateCurrency;
  max_amount_atomic?: string;
  expires_at: string;
}

export interface CanonicalMandatePrivacyBounds {
  zero_pii: true;
  payload_custody: "none";
  allowed_retention_seconds: number;
  data_residency_sha256?: string;
}

export interface CanonicalMandate {
  schema_version: typeof MANDATE_SCHEMA_VERSION;
  mandate_id: string;
  protocol: MandateProtocol;
  buyer_ref_sha256: string;
  seller_ref_sha256: string;
  terms_sha256: string;
  spend_cap: CanonicalMandateSpendCap;
  privacy_bounds: CanonicalMandatePrivacyBounds;
}

export interface ValidatedMandateWitnessInput {
  canonicalMandate: CanonicalMandate;
  mandate_sha256: string;
  buyer_verified: boolean;
  seller_verified: boolean;
}

export interface BitcoinTimeAnchor {
  anchor_protocol: "rfc6962_ots_bitcoin";
  rfc6962_leaf_sha256: string;
  latest_merkle_root_sha256: string | null;
  anchored_at: string;
  ots_calendar_status: "queued_for_bitcoin_anchor";
  verifier_url: string;
}

export interface MandateWitnessBody {
  schema_version: typeof MANDATE_WITNESS_SCHEMA_VERSION;
  mandate_schema: string;
  license: "MIT";
  witness_id: string;
  mandate_sha256: string;
  mandate: CanonicalMandate;
  counterparty_verification: {
    buyer_verified: boolean;
    seller_verified: boolean;
  };
  bitcoin_time_anchor: BitcoinTimeAnchor;
  yield_floor_bps: number;
  issued_at: string;
  jwks_uri: string;
}

export interface MandateWitnessSignatures {
  ed25519: {
    alg: "EdDSA";
    kid: string;
    canonicalization: "RFC8785";
    payload_sha256: string;
    jwks_uri: string;
    sig_base64url: string;
  };
  slh_dsa_sha2_128s: {
    alg: typeof PQC_ALGORITHM;
    standard: typeof PQC_STANDARD;
    kid: string;
    canonicalization: "RFC8785";
    payload_sha256: string;
    signature_bytes: typeof PQC_SIGNATURE_BYTES;
    jwks_uri: string;
    public_key_base64url: string;
    sig_base64url: string;
  };
}

export type MandateWitnessCoreResponse = Readonly<{
  ok: true;
  verdict: "SEALED";
  allow_execution: true;
  witness: MandateWitnessBody;
  signatures: MandateWitnessSignatures;
  verification: {
    hybrid_mode: "dual_must_verify";
    classical_alg: "Ed25519";
    pqc_alg: typeof PQC_ALGORITHM;
    pqc_signature_bytes: typeof PQC_SIGNATURE_BYTES;
    jwks_classical: string;
    jwks_pqc: string;
  };
}>;

export type MandateWitnessFullResponse = MandateWitnessCoreResponse & {
  causal_chain: SignedCausalChain;
  yield_receipt: SignedYieldReceipt;
};

function sha256Hex(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function computeRfc6962LeafSha256(mandateSha256Hex: string): string {
  return sha256Hex(
    Buffer.concat([Buffer.from([0x00]), Buffer.from(mandateSha256Hex, "hex")]),
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    isObject(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

function verifyCounterpartyEd25519(
  entry: unknown,
  canonicalMandateBytes: Buffer,
): boolean {
  if (!isPlainObject(entry)) {
    throw new MandateWitnessInputError("invalid_counterparty_signature");
  }
  for (const key of Object.keys(entry)) {
    if (!ALLOWED_SIGNATURE_FIELDS.has(key)) {
      throw new MandateWitnessInputError("invalid_counterparty_signature");
    }
  }
  if (
    entry.alg !== "EdDSA" ||
    typeof entry.public_key_base64url !== "string" ||
    typeof entry.sig_base64url !== "string" ||
    !BASE64URL_RE.test(entry.public_key_base64url) ||
    !BASE64URL_RE.test(entry.sig_base64url)
  ) {
    throw new MandateWitnessInputError("invalid_counterparty_signature");
  }
  const rawPub = Buffer.from(entry.public_key_base64url, "base64url");
  const rawSig = Buffer.from(entry.sig_base64url, "base64url");
  if (rawPub.length !== 32 || rawSig.length !== 64) {
    throw new MandateWitnessInputError("invalid_counterparty_signature");
  }
  let pubKey: KeyObject;
  try {
    pubKey = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, rawPub]),
      format: "der",
      type: "spki",
    });
  } catch {
    throw new MandateWitnessInputError("invalid_counterparty_signature");
  }
  const ok = verify(null, canonicalMandateBytes, pubKey, rawSig);
  if (!ok) {
    throw new MandateWitnessInputError("invalid_counterparty_signature");
  }
  return true;
}

/**
 * Strict fail-closed pre-payment validation for bs.mandate.v1.
 * Runs BEFORE x402/AWS/Circle payment challenge or settlement so agents never pay
 * for malformed, expired, non-zero-PII, or invalidly counter-signed mandates.
 */
export function validateMandateWitnessInput(
  input: unknown,
  nowMs: number = Date.now(),
): ValidatedMandateWitnessInput {
  if (!isPlainObject(input)) {
    throw new MandateWitnessInputError("invalid_mandate_body");
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED_TOP_FIELDS.has(key)) {
      throw new MandateWitnessInputError("unknown_mandate_field");
    }
  }
  if (
    input.schema_version !== undefined &&
    input.schema_version !== MANDATE_SCHEMA_VERSION
  ) {
    throw new MandateWitnessInputError("invalid_schema_version");
  }
  if (
    typeof input.mandate_id !== "string" ||
    !MANDATE_ID_RE.test(input.mandate_id)
  ) {
    throw new MandateWitnessInputError("invalid_mandate_id");
  }
  if (
    typeof input.protocol !== "string" ||
    !(MANDATE_PROTOCOLS as readonly string[]).includes(input.protocol)
  ) {
    throw new MandateWitnessInputError("invalid_protocol");
  }
  if (
    typeof input.buyer_ref_sha256 !== "string" ||
    !SHA256_LOWER_HEX_RE.test(input.buyer_ref_sha256)
  ) {
    throw new MandateWitnessInputError("invalid_buyer_ref_sha256");
  }
  if (
    typeof input.seller_ref_sha256 !== "string" ||
    !SHA256_LOWER_HEX_RE.test(input.seller_ref_sha256)
  ) {
    throw new MandateWitnessInputError("invalid_seller_ref_sha256");
  }
  if (
    typeof input.terms_sha256 !== "string" ||
    !SHA256_LOWER_HEX_RE.test(input.terms_sha256)
  ) {
    throw new MandateWitnessInputError("invalid_terms_sha256");
  }

  // spend_cap validation
  if (!isPlainObject(input.spend_cap)) {
    throw new MandateWitnessInputError("invalid_spend_cap");
  }
  for (const key of Object.keys(input.spend_cap)) {
    if (!ALLOWED_SPEND_CAP_FIELDS.has(key)) {
      throw new MandateWitnessInputError("unknown_spend_cap_field");
    }
  }
  const rawMaxMicro = input.spend_cap.max_amount_micro_usd;
  if (
    typeof rawMaxMicro !== "number" ||
    !Number.isSafeInteger(rawMaxMicro) ||
    rawMaxMicro < 1 ||
    rawMaxMicro > MAX_SPEND_CAP_MICRO_USD
  ) {
    throw new MandateWitnessInputError("invalid_max_amount_micro_usd");
  }
  const rawCurrency = input.spend_cap.currency;
  if (
    typeof rawCurrency !== "string" ||
    !(MANDATE_CURRENCIES as readonly string[]).includes(rawCurrency)
  ) {
    throw new MandateWitnessInputError("invalid_currency");
  }
  let maxAmountAtomic: string | undefined;
  if (input.spend_cap.max_amount_atomic !== undefined) {
    if (
      typeof input.spend_cap.max_amount_atomic !== "string" ||
      !ATOMIC_AMOUNT_RE.test(input.spend_cap.max_amount_atomic)
    ) {
      throw new MandateWitnessInputError("invalid_max_amount_atomic");
    }
    maxAmountAtomic = input.spend_cap.max_amount_atomic;
  }
  const rawExpiresAt = input.spend_cap.expires_at;
  if (typeof rawExpiresAt !== "string" || rawExpiresAt.length > 64) {
    throw new MandateWitnessInputError("invalid_expires_at");
  }
  const parsedExpiresMs = Date.parse(rawExpiresAt);
  if (!Number.isFinite(parsedExpiresMs)) {
    throw new MandateWitnessInputError("invalid_expires_at");
  }
  if (parsedExpiresMs <= nowMs) {
    throw new MandateWitnessInputError("mandate_already_expired");
  }

  // privacy_bounds validation (zero-PII & zero-custody fail-closed invariant)
  if (!isPlainObject(input.privacy_bounds)) {
    throw new MandateWitnessInputError("invalid_privacy_bounds");
  }
  for (const key of Object.keys(input.privacy_bounds)) {
    if (!ALLOWED_PRIVACY_BOUNDS_FIELDS.has(key)) {
      throw new MandateWitnessInputError("unknown_privacy_bounds_field");
    }
  }
  if (input.privacy_bounds.zero_pii !== true) {
    throw new MandateWitnessInputError("privacy_bounds_require_zero_pii");
  }
  if (input.privacy_bounds.payload_custody !== "none") {
    throw new MandateWitnessInputError("privacy_bounds_require_no_custody");
  }
  const rawRetention = input.privacy_bounds.allowed_retention_seconds;
  if (
    typeof rawRetention !== "number" ||
    !Number.isSafeInteger(rawRetention) ||
    rawRetention < 0 ||
    rawRetention > MAX_RETENTION_SECONDS
  ) {
    throw new MandateWitnessInputError("invalid_allowed_retention_seconds");
  }
  let dataResidencySha256: string | undefined;
  if (input.privacy_bounds.data_residency_sha256 !== undefined) {
    if (
      typeof input.privacy_bounds.data_residency_sha256 !== "string" ||
      !SHA256_LOWER_HEX_RE.test(input.privacy_bounds.data_residency_sha256)
    ) {
      throw new MandateWitnessInputError("invalid_data_residency_sha256");
    }
    dataResidencySha256 = input.privacy_bounds.data_residency_sha256;
  }

  const canonicalMandate: CanonicalMandate = {
    schema_version: MANDATE_SCHEMA_VERSION,
    mandate_id: input.mandate_id,
    protocol: input.protocol as MandateProtocol,
    buyer_ref_sha256: input.buyer_ref_sha256,
    seller_ref_sha256: input.seller_ref_sha256,
    terms_sha256: input.terms_sha256,
    spend_cap: {
      max_amount_micro_usd: rawMaxMicro,
      currency: rawCurrency as MandateCurrency,
      ...(maxAmountAtomic !== undefined
        ? { max_amount_atomic: maxAmountAtomic }
        : {}),
      expires_at: rawExpiresAt,
    },
    privacy_bounds: {
      zero_pii: true,
      payload_custody: "none",
      allowed_retention_seconds: rawRetention,
      ...(dataResidencySha256 !== undefined
        ? { data_residency_sha256: dataResidencySha256 }
        : {}),
    },
  };

  const canonicalMandateBytes = Buffer.from(jcs(canonicalMandate), "utf8");
  const mandateSha256 = sha256Hex(canonicalMandateBytes);

  // Optional counterparty Ed25519 signature verification over RFC 8785 canonicalMandate UTF-8 bytes
  let buyerVerified = false;
  let sellerVerified = false;
  if (input.counterparty_signatures !== undefined) {
    if (!isPlainObject(input.counterparty_signatures)) {
      throw new MandateWitnessInputError("invalid_counterparty_signature");
    }
    for (const key of Object.keys(input.counterparty_signatures)) {
      if (!ALLOWED_COUNTERPARTY_FIELDS.has(key)) {
        throw new MandateWitnessInputError("invalid_counterparty_signature");
      }
    }
    if (input.counterparty_signatures.buyer !== undefined) {
      buyerVerified = verifyCounterpartyEd25519(
        input.counterparty_signatures.buyer,
        canonicalMandateBytes,
      );
    }
    if (input.counterparty_signatures.seller !== undefined) {
      sellerVerified = verifyCounterpartyEd25519(
        input.counterparty_signatures.seller,
        canonicalMandateBytes,
      );
    }
  }

  return {
    canonicalMandate,
    mandate_sha256: mandateSha256,
    buyer_verified: buyerVerified,
    seller_verified: sellerVerified,
  };
}

/**
 * Stateless dual-signature counter-signing (Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s)
 * and RFC 6962 Bitcoin time anchor commitment. Never blocks on external network RPC calls.
 */
export function executeMandateWitness(
  validated: ValidatedMandateWitnessInput,
  issuerKey: KeyObject,
  pqcKey: PqcKeyMaterial,
  options: { now?: Date; latestMerkleRootSha256?: string | null } = {},
): MandateWitnessCoreResponse {
  const now = options.now ?? new Date();
  const issuedAt = now.toISOString();
  const rfc6962LeafSha256 = computeRfc6962LeafSha256(validated.mandate_sha256);

  const witness: MandateWitnessBody = {
    schema_version: MANDATE_WITNESS_SCHEMA_VERSION,
    mandate_schema: canonicalUrl(MANDATE_SCHEMA_PATH),
    license: "MIT",
    witness_id: `bsmw_${randomBytes(16).toString("hex")}`,
    mandate_sha256: validated.mandate_sha256,
    mandate: validated.canonicalMandate,
    counterparty_verification: {
      buyer_verified: validated.buyer_verified,
      seller_verified: validated.seller_verified,
    },
    bitcoin_time_anchor: {
      anchor_protocol: "rfc6962_ots_bitcoin",
      rfc6962_leaf_sha256: rfc6962LeafSha256,
      latest_merkle_root_sha256: options.latestMerkleRootSha256 ?? null,
      anchored_at: issuedAt,
      ots_calendar_status: "queued_for_bitcoin_anchor",
      verifier_url: canonicalUrl("/static/verify.html#pqc-verifier"),
    },
    yield_floor_bps: AGENT_YIELD_COVENANT.min_yield_bps,
    issued_at: issuedAt,
    jwks_uri: GUARD_JWKS_URL,
  };

  const messageBytes = Buffer.from(jcs(witness), "utf8");
  const payloadSha256 = sha256Hex(messageBytes);
  const ed25519Sig = sign(null, messageBytes, issuerKey).toString("base64url");
  const pqcSig = Buffer.from(
    signSlhDsaSha2128s(messageBytes, pqcKey.secretKey),
  ).toString("base64url");

  return {
    ok: true,
    verdict: "SEALED",
    allow_execution: true,
    witness,
    signatures: {
      ed25519: {
        alg: "EdDSA",
        kid: issuerKeyId(issuerKey),
        canonicalization: "RFC8785",
        payload_sha256: payloadSha256,
        jwks_uri: GUARD_JWKS_URL,
        sig_base64url: ed25519Sig,
      },
      slh_dsa_sha2_128s: {
        alg: PQC_ALGORITHM,
        standard: PQC_STANDARD,
        kid: pqcKey.kid,
        canonicalization: "RFC8785",
        payload_sha256: payloadSha256,
        signature_bytes: PQC_SIGNATURE_BYTES,
        jwks_uri: PQC_JWKS_URL,
        public_key_base64url: Buffer.from(pqcKey.publicKey).toString("base64url"),
        sig_base64url: pqcSig,
      },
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

export interface VerifyMandateWitnessResult {
  valid: boolean;
  mandate_sha256: string;
  rfc6962_leaf_sha256: string;
  ed25519_valid: boolean;
  fips_205_valid: boolean;
  errors: string[];
}

/**
 * Pure, zero-network offline verifier for bs.mandate.witness.v1 responses.
 * Ready for direct lift into PB-4 verification SDKs.
 */
export function verifyMandateWitness(
  responseBody: unknown,
  jwksPublicKey: KeyObject,
  pqcPublicKey?: Uint8Array,
): VerifyMandateWitnessResult {
  const errors: string[] = [];
  let mandateSha256 = "";
  let rfc6962LeafSha256 = "";
  let ed25519Valid = false;
  let fips205Valid = false;

  if (!isPlainObject(responseBody)) {
    return {
      valid: false,
      mandate_sha256: "",
      rfc6962_leaf_sha256: "",
      ed25519_valid: false,
      fips_205_valid: false,
      errors: ["response_not_object"],
    };
  }

  const witness = responseBody.witness as MandateWitnessBody | undefined;
  const signatures = responseBody.signatures as
    | MandateWitnessSignatures
    | undefined;
  if (!isPlainObject(witness) || !isPlainObject(signatures)) {
    return {
      valid: false,
      mandate_sha256: "",
      rfc6962_leaf_sha256: "",
      ed25519_valid: false,
      fips_205_valid: false,
      errors: ["missing_witness_or_signatures"],
    };
  }

  if (witness.schema_version !== MANDATE_WITNESS_SCHEMA_VERSION) {
    errors.push("invalid_witness_schema_version");
  }
  if (witness.yield_floor_bps !== AGENT_YIELD_COVENANT.min_yield_bps) {
    errors.push("invalid_witness_yield_floor_bps");
  }

  // 1. Recompute mandate_sha256 from witness.mandate via RFC 8785
  if (!isPlainObject(witness.mandate)) {
    errors.push("missing_mandate");
  } else {
    mandateSha256 = sha256Hex(Buffer.from(jcs(witness.mandate), "utf8"));
    if (mandateSha256 !== witness.mandate_sha256) {
      errors.push("mandate_sha256_mismatch");
    }

    // 2. Assert privacy bounds and spend cap invariants
    const pb = witness.mandate.privacy_bounds;
    if (!isPlainObject(pb) || pb.zero_pii !== true) {
      errors.push("privacy_bounds_zero_pii_failed");
    }
    if (!isPlainObject(pb) || pb.payload_custody !== "none") {
      errors.push("privacy_bounds_payload_custody_failed");
    }
    const sc = witness.mandate.spend_cap;
    if (
      !isPlainObject(sc) ||
      typeof sc.max_amount_micro_usd !== "number" ||
      !Number.isSafeInteger(sc.max_amount_micro_usd) ||
      sc.max_amount_micro_usd < 1
    ) {
      errors.push("spend_cap_max_amount_invalid");
    }

    // 3. Recompute RFC 6962 leaf commitment (0x00 || hex(mandate_sha256))
    rfc6962LeafSha256 = computeRfc6962LeafSha256(mandateSha256);
    if (
      !isPlainObject(witness.bitcoin_time_anchor) ||
      witness.bitcoin_time_anchor.anchor_protocol !== "rfc6962_ots_bitcoin" ||
      witness.bitcoin_time_anchor.rfc6962_leaf_sha256 !== rfc6962LeafSha256
    ) {
      errors.push("rfc6962_leaf_sha256_mismatch");
    }
  }

  // 4. Verify Ed25519 + NIST FIPS 205 signatures over RFC 8785 witness
  const witnessBytes = Buffer.from(jcs(witness), "utf8");
  const expectedPayloadSha256 = sha256Hex(witnessBytes);
  const pubKey =
    jwksPublicKey.type === "private"
      ? createPublicKey(jwksPublicKey)
      : jwksPublicKey;

  if (!isPlainObject(signatures.ed25519)) {
    errors.push("missing_ed25519_signature");
  } else {
    if (signatures.ed25519.payload_sha256 !== expectedPayloadSha256) {
      errors.push("ed25519_payload_sha256_mismatch");
    }
    try {
      ed25519Valid = verify(
        null,
        witnessBytes,
        pubKey,
        Buffer.from(String(signatures.ed25519.sig_base64url ?? ""), "base64url"),
      );
    } catch {
      ed25519Valid = false;
    }
    if (!ed25519Valid) {
      errors.push("invalid_ed25519_signature");
    }
  }

  if (!isPlainObject(signatures.slh_dsa_sha2_128s)) {
    errors.push("missing_fips_205_signature");
  } else {
    if (signatures.slh_dsa_sha2_128s.payload_sha256 !== expectedPayloadSha256) {
      errors.push("fips_205_payload_sha256_mismatch");
    }
    const resolvedPqcPub =
      pqcPublicKey ??
      (typeof signatures.slh_dsa_sha2_128s.public_key_base64url === "string"
        ? new Uint8Array(
            Buffer.from(
              signatures.slh_dsa_sha2_128s.public_key_base64url,
              "base64url",
            ),
          )
        : undefined);
    if (!resolvedPqcPub || resolvedPqcPub.length !== 32) {
      errors.push("invalid_fips_205_public_key");
    } else {
      try {
        fips205Valid = verifySlhDsaSha2128s(
          new Uint8Array(
            Buffer.from(
              String(signatures.slh_dsa_sha2_128s.sig_base64url ?? ""),
              "base64url",
            ),
          ),
          witnessBytes,
          resolvedPqcPub,
        );
      } catch {
        fips205Valid = false;
      }
      if (!fips205Valid) {
        errors.push("invalid_fips_205_signature");
      }
    }
  }

  // 5. Verify PB-2 causal_chain & yield_receipt envelopes
  const causalChain = responseBody.causal_chain as
    | SignedCausalChain
    | undefined;
  const yieldReceipt = responseBody.yield_receipt as
    | SignedYieldReceipt
    | undefined;

  if (!isPlainObject(causalChain)) {
    errors.push("missing_causal_chain");
  } else {
    if (causalChain.schema_version !== CAUSAL_SCHEMA_VERSION) {
      errors.push("invalid_causal_schema_version");
    }
    const { causal_chain: _c, yield_receipt: _y, ...coreResponse } =
      responseBody;
    const expectedCoreReceiptHash = sha256Hex(
      Buffer.from(jcs(coreResponse), "utf8"),
    );
    if (causalChain.receipt_hash !== expectedCoreReceiptHash) {
      errors.push("causal_receipt_hash_mismatch");
    }
    const expectedLinkSha = sha256Hex(
      jcs({
        chain_depth: causalChain.chain_depth,
        parent_receipt_hash: causalChain.parent_receipt_hash,
        receipt_hash: causalChain.receipt_hash,
        route: causalChain.route,
      }),
    );
    if (causalChain.chain_link_sha256 !== expectedLinkSha) {
      errors.push("causal_chain_link_sha256_mismatch");
    }
    const { signature: causalSig, ...unsignedCausal } = causalChain;
    if (!isPlainObject(causalSig)) {
      errors.push("missing_causal_signature");
    } else {
      const okCausal = verify(
        null,
        Buffer.from(jcs(unsignedCausal), "utf8"),
        pubKey,
        Buffer.from(String(causalSig.sig_base64url ?? ""), "base64url"),
      );
      if (!okCausal) errors.push("invalid_causal_signature");
    }
  }

  if (!isPlainObject(yieldReceipt)) {
    errors.push("missing_yield_receipt");
  } else {
    if (yieldReceipt.schema_version !== YIELD_SCHEMA_VERSION) {
      errors.push("invalid_yield_schema_version");
    }
    if (yieldReceipt.yield_floor_bps !== AGENT_YIELD_COVENANT.min_yield_bps) {
      errors.push("invalid_yield_floor_bps");
    }
    if (yieldReceipt.route !== MANDATE_WITNESS_PATH) {
      errors.push("invalid_yield_route");
    }
    if (yieldReceipt.gross_fee_micro_usd !== MANDATE_WITNESS_FEE_MICRO_USD) {
      errors.push("invalid_yield_fee_micro_usd");
    }
    if (yieldReceipt.eligible) {
      if (
        yieldReceipt.accrued_yield_micro_usd !== MANDATE_WITNESS_YIELD_MICRO_USD
      ) {
        errors.push("invalid_yield_micro_usd");
      }
      if (yieldReceipt.accrued_yield_usd !== "0.003150") {
        errors.push("invalid_yield_usd");
      }
    } else if (yieldReceipt.accrued_yield_micro_usd !== 0) {
      errors.push("ineligible_yield_must_be_zero");
    }
    const { signature: yieldSig, ...unsignedYield } = yieldReceipt;
    if (!isPlainObject(yieldSig)) {
      errors.push("missing_yield_signature");
    } else {
      const okYield = verify(
        null,
        Buffer.from(jcs(unsignedYield), "utf8"),
        pubKey,
        Buffer.from(String(yieldSig.sig_base64url ?? ""), "base64url"),
      );
      if (!okYield) errors.push("invalid_yield_signature");
    }
  }

  return {
    valid: errors.length === 0 && ed25519Valid && fips205Valid,
    mandate_sha256: mandateSha256,
    rfc6962_leaf_sha256: rfc6962LeafSha256,
    ed25519_valid: ed25519Valid,
    fips_205_valid: fips205Valid,
    errors,
  };
}
