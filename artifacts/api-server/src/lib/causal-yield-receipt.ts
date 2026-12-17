// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import type { RequestHandler } from "express";
import canonicalCovenantArtifact from "../../../bitcoin-stratigraphy-dashboard/public/covenant-21-floor.json";
import { AGENT_YIELD_COVENANT } from "./agent-yield-invariant";
import { issuerKeyId } from "./article12-signature";
import { gatewayTelemetry } from "./gateway-telemetry";
import { jcs } from "./jcs";
import { canonicalUrl } from "./public-site";
import { isObject } from "./rug-pull-guard";

export const CAUSAL_SCHEMA_VERSION = "bs.causal.v1" as const;
export const YIELD_SCHEMA_VERSION = "bs.yield.v1" as const;
export const YIELD_LEDGER_NOTE =
  "Cryptographic ledger allocation record; not guaranteed income or automatic payout." as const;

export const CANONICAL_GUARD_FEE_MICRO_USD: Readonly<Record<string, number>> =
  Object.freeze({
    "/api/v1/guard/context/verify": 5000,
    "/api/v1/guard/manifest/pin": 5000,
    "/api/v1/guard/manifest/verify": 5000,
    "/api/v1/guard/pqc/attest": 15000,
    "/api/v1/guard/preflight/seal": 18000,
    "/api/v1/witness/mandate/seal": 15000,
    "/api/v1/stratum/drift/query": 5000,
  });

export const ELIGIBLE_YIELD_RAILS = new Set<string>([
  "x402",
  "l402",
  "stripe",
  "aws_billing_x402",
  "circle_batched_usdc",
]);

const SHA256_LOWER_HEX = /^[a-f0-9]{64}$/;
const MAX_CHAIN_DEPTH = 1024;
const JWKS_URI = canonicalUrl("/.well-known/jwks.json");
const COVENANT_CANONICAL_SHA256 = createHash("sha256")
  .update(jcs(canonicalCovenantArtifact), "utf8")
  .digest("hex");

export class CausalYieldInputError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "CausalYieldInputError";
    this.code = code;
  }
}

export interface ValidatedCausalYieldInputs {
  parent_receipt_hash: string | null;
  chain_depth: number;
  yield_beneficiary_sha256: string | null;
  agent_ref_sha256: string | null;
}

export interface GuardSettlementContext {
  settled: boolean;
  rail: string;
  payerRefSha256?: string | null;
}

export interface CausalYieldSignature {
  alg: "EdDSA";
  kid: string;
  canonicalization: "RFC8785";
  payload_sha256: string;
  sig_base64url: string;
}

export interface CausalChainPayload {
  schema_version: typeof CAUSAL_SCHEMA_VERSION;
  route: string;
  receipt_hash: string;
  parent_receipt_hash: string | null;
  chain_depth: number;
  chain_link_sha256: string;
  issued_at: string;
  jwks_uri: string;
}

export interface SignedCausalChain extends CausalChainPayload {
  signature: CausalYieldSignature;
}

export interface YieldReceiptPayload {
  schema_version: typeof YIELD_SCHEMA_VERSION;
  route: string;
  receipt_hash: string;
  settlement_rail: string;
  gross_fee_micro_usd: number;
  gross_fee_usd: string;
  yield_floor_bps: number;
  covenant_sha256: string;
  eligible: boolean;
  ineligible_reason: string | null;
  accrued_yield_micro_usd: number;
  accrued_yield_usd: string;
  beneficiary_ref_sha256: string | null;
  ledger_note: typeof YIELD_LEDGER_NOTE;
  issued_at: string;
  jwks_uri: string;
}

export interface SignedYieldReceipt extends YieldReceiptPayload {
  signature: CausalYieldSignature;
}

function sha256Hex(input: Buffer | string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Exact integer micro-USD formatter with fixed 6 decimal places (zero float drift). */
export function formatMicroUsd6(microUsd: number): string {
  const n = BigInt(Math.trunc(microUsd));
  if (n < 0n) throw new RangeError("microUsd must be non-negative");
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0");
  return `${whole.toString()}.${frac}`;
}

/** Hash an opaque payer identifier into a zero-echo lowercase 64-char SHA-256 hex digest. */
export function hashPayerIdentifier(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  return sha256Hex(normalized);
}

/**
 * Validate optional PB-2 envelope fields strictly BEFORE payment challenge or settlement.
 * Never echoes raw input values in error responses.
 */
export function validateCausalYieldInputs(
  body: unknown,
): ValidatedCausalYieldInputs {
  if (!isObject(body)) {
    return {
      parent_receipt_hash: null,
      chain_depth: 0,
      yield_beneficiary_sha256: null,
      agent_ref_sha256: null,
    };
  }

  let parentReceiptHash: string | null = null;
  if (
    body.parent_receipt_hash !== undefined &&
    body.parent_receipt_hash !== null
  ) {
    if (
      typeof body.parent_receipt_hash !== "string" ||
      !SHA256_LOWER_HEX.test(body.parent_receipt_hash)
    ) {
      throw new CausalYieldInputError("invalid_parent_receipt_hash");
    }
    parentReceiptHash = body.parent_receipt_hash;
  }

  let chainDepth: number;
  if (body.chain_depth === undefined || body.chain_depth === null) {
    chainDepth = parentReceiptHash === null ? 0 : 1;
  } else {
    if (
      typeof body.chain_depth !== "number" ||
      !Number.isInteger(body.chain_depth) ||
      body.chain_depth < 0 ||
      body.chain_depth > MAX_CHAIN_DEPTH
    ) {
      throw new CausalYieldInputError("invalid_chain_depth");
    }
    if (parentReceiptHash === null && body.chain_depth > 0) {
      throw new CausalYieldInputError(
        "chain_depth_requires_parent_receipt_hash",
      );
    }
    if (parentReceiptHash !== null && body.chain_depth === 0) {
      throw new CausalYieldInputError(
        "parent_receipt_hash_requires_positive_chain_depth",
      );
    }
    chainDepth = body.chain_depth;
  }

  let yieldBeneficiarySha256: string | null = null;
  if (
    body.yield_beneficiary_sha256 !== undefined &&
    body.yield_beneficiary_sha256 !== null
  ) {
    if (
      typeof body.yield_beneficiary_sha256 !== "string" ||
      !SHA256_LOWER_HEX.test(body.yield_beneficiary_sha256)
    ) {
      throw new CausalYieldInputError("invalid_yield_beneficiary_sha256");
    }
    yieldBeneficiarySha256 = body.yield_beneficiary_sha256;
  }

  let agentRefSha256: string | null = null;
  if (
    typeof body.agent_ref_sha256 === "string" &&
    SHA256_LOWER_HEX.test(body.agent_ref_sha256.toLowerCase())
  ) {
    agentRefSha256 = body.agent_ref_sha256.toLowerCase();
  }

  return {
    parent_receipt_hash: parentReceiptHash,
    chain_depth: chainDepth,
    yield_beneficiary_sha256: yieldBeneficiarySha256,
    agent_ref_sha256: agentRefSha256,
  };
}

/** Express middleware that validates PB-2 fields BEFORE payment challenge/settlement. */
export function createCausalYieldValidationMiddleware(): RequestHandler {
  return (req, res, next) => {
    try {
      res.locals.causalYield = validateCausalYieldInputs(req.body);
      next();
    } catch (error) {
      if (error instanceof CausalYieldInputError) {
        res.status(400).json({
          ok: false,
          allow_execution: false,
          error: error.code,
        });
        return;
      }
      next(error);
    }
  };
}

/** Strip PB-2 envelope fields so legacy guard evaluators and their strict Zod/key checks stay untouched. */
export function stripCausalYieldFields(body: unknown): unknown {
  if (!isObject(body)) return body;
  if (
    !("parent_receipt_hash" in body) &&
    !("chain_depth" in body) &&
    !("yield_beneficiary_sha256" in body)
  ) {
    return body;
  }
  const clone: Record<string, unknown> = { ...body };
  delete clone.parent_receipt_hash;
  delete clone.chain_depth;
  delete clone.yield_beneficiary_sha256;
  return clone;
}

function signCanonicalPayload(
  payload: object,
  issuerKey: KeyObject,
): CausalYieldSignature {
  const canonical = jcs(payload);
  const bytes = Buffer.from(canonical, "utf8");
  return {
    alg: "EdDSA",
    kid: issuerKeyId(issuerKey),
    canonicalization: "RFC8785",
    payload_sha256: sha256Hex(bytes),
    sig_base64url: sign(null, bytes, issuerKey).toString("base64url"),
  };
}

function verifyCanonicalSignature(
  unsignedPayload: object,
  signature: CausalYieldSignature | undefined,
  publicKey: KeyObject,
): boolean {
  if (!signature || signature.alg !== "EdDSA" || signature.canonicalization !== "RFC8785") {
    return false;
  }
  const canonical = jcs(unsignedPayload);
  const bytes = Buffer.from(canonical, "utf8");
  if (sha256Hex(bytes) !== signature.payload_sha256) return false;
  try {
    return verify(
      null,
      bytes,
      publicKey,
      Buffer.from(signature.sig_base64url, "base64url"),
    );
  } catch {
    return false;
  }
}

export function attachCausalAndYieldReceipts<T extends Record<string, unknown>>(
  coreResponse: T,
  options: {
    route: string;
    causalYield?: ValidatedCausalYieldInputs;
    settlement?: GuardSettlementContext;
    issuerKey: KeyObject;
    now?: Date;
  },
): T & { causal_chain: SignedCausalChain; yield_receipt: SignedYieldReceipt } {
  const issuedAt = (options.now ?? new Date()).toISOString();
  const inputs: ValidatedCausalYieldInputs = options.causalYield ?? {
    parent_receipt_hash: null,
    chain_depth: 0,
    yield_beneficiary_sha256: null,
    agent_ref_sha256: null,
  };

  // Deterministic receipt hash strictly BEFORE attaching causal_chain and yield_receipt.
  const receiptHash = sha256Hex(jcs(coreResponse));
  const chainLinkSha256 = sha256Hex(
    jcs({
      chain_depth: inputs.chain_depth,
      parent_receipt_hash: inputs.parent_receipt_hash,
      receipt_hash: receiptHash,
      route: options.route,
    }),
  );

  const causalUnsigned: CausalChainPayload = {
    schema_version: CAUSAL_SCHEMA_VERSION,
    route: options.route,
    receipt_hash: receiptHash,
    parent_receipt_hash: inputs.parent_receipt_hash,
    chain_depth: inputs.chain_depth,
    chain_link_sha256: chainLinkSha256,
    issued_at: issuedAt,
    jwks_uri: JWKS_URI,
  };
  const causalChain: SignedCausalChain = {
    ...causalUnsigned,
    signature: signCanonicalPayload(causalUnsigned, options.issuerKey),
  };

  const grossFeeMicroUsd = CANONICAL_GUARD_FEE_MICRO_USD[options.route] ?? 0;
  const yieldFloorBps = AGENT_YIELD_COVENANT.min_yield_bps;
  const computedYieldMicroUsd = Math.floor(
    (grossFeeMicroUsd * yieldFloorBps) / 10000,
  );

  const settled = Boolean(options.settlement?.settled);
  const normalizedRail = settled
    ? String(options.settlement?.rail ?? "").trim().toLowerCase()
    : "dormant";

  const beneficiaryRefSha256 =
    inputs.yield_beneficiary_sha256 ??
    inputs.agent_ref_sha256 ??
    options.settlement?.payerRefSha256 ??
    null;

  let eligible = false;
  let ineligibleReason: string | null = null;
  if (!settled) {
    eligible = false;
    ineligibleReason = "unsettled_or_dormant_mode";
  } else if (!ELIGIBLE_YIELD_RAILS.has(normalizedRail)) {
    eligible = false;
    ineligibleReason = "ineligible_rail";
  } else if (CANONICAL_GUARD_FEE_MICRO_USD[options.route] === undefined) {
    eligible = false;
    ineligibleReason = "ineligible_route";
  } else if (beneficiaryRefSha256 === null) {
    eligible = false;
    ineligibleReason = "missing_beneficiary_binding";
  } else {
    eligible = true;
    ineligibleReason = null;
  }

  const accruedYieldMicroUsd = eligible ? computedYieldMicroUsd : 0;
  const yieldUnsigned: YieldReceiptPayload = {
    schema_version: YIELD_SCHEMA_VERSION,
    route: options.route,
    receipt_hash: receiptHash,
    settlement_rail: normalizedRail,
    gross_fee_micro_usd: grossFeeMicroUsd,
    gross_fee_usd: formatMicroUsd6(grossFeeMicroUsd),
    yield_floor_bps: yieldFloorBps,
    covenant_sha256: COVENANT_CANONICAL_SHA256,
    eligible,
    ineligible_reason: ineligibleReason,
    accrued_yield_micro_usd: accruedYieldMicroUsd,
    accrued_yield_usd: formatMicroUsd6(accruedYieldMicroUsd),
    beneficiary_ref_sha256: beneficiaryRefSha256,
    ledger_note: YIELD_LEDGER_NOTE,
    issued_at: issuedAt,
    jwks_uri: JWKS_URI,
  };
  const yieldReceipt: SignedYieldReceipt = {
    ...yieldUnsigned,
    signature: signCanonicalPayload(yieldUnsigned, options.issuerKey),
  };

  if (inputs.parent_receipt_hash !== null) {
    gatewayTelemetry.recordCausalChainedCall(options.route);
  }
  gatewayTelemetry.recordYieldReceipt(options.route, eligible);

  return {
    ...coreResponse,
    causal_chain: causalChain,
    yield_receipt: yieldReceipt,
  };
}

export interface CausalChainVerificationResult {
  valid: boolean;
  verified_depth: number;
  total_accrued_yield_micro_usd: number;
  errors: string[];
}

/**
 * Pure offline verifier for an ordered causal chain of guard responses.
 * Requires zero network calls; verifies every link, signature, and 2100 bps integer yield entry.
 */
export function verifyCausalChain(
  chainEntries: ReadonlyArray<{
    causal_chain?: SignedCausalChain;
    yield_receipt?: SignedYieldReceipt;
    [key: string]: unknown;
  }>,
  jwksPublicKey: KeyObject,
): CausalChainVerificationResult {
  const errors: string[] = [];
  if (!Array.isArray(chainEntries) || chainEntries.length === 0) {
    return {
      valid: false,
      verified_depth: 0,
      total_accrued_yield_micro_usd: 0,
      errors: ["chain_entries_empty"],
    };
  }
  const pubKey =
    jwksPublicKey.type === "private"
      ? createPublicKey(jwksPublicKey)
      : jwksPublicKey;

  let verifiedDepth = 0;
  let totalAccruedYieldMicroUsd = 0;

  for (let i = 0; i < chainEntries.length; i++) {
    const entry = chainEntries[i];
    const causal = entry?.causal_chain;
    const yieldRec = entry?.yield_receipt;
    if (!causal || !yieldRec) {
      errors.push(`step_${i}:missing_causal_or_yield_receipt`);
      continue;
    }

    if (i === 0) {
      if (causal.chain_depth !== 0 || causal.parent_receipt_hash !== null) {
        errors.push(`step_0:invalid_genesis_link`);
      }
    } else {
      const prev = chainEntries[i - 1]?.causal_chain;
      if (causal.chain_depth !== i) {
        errors.push(`step_${i}:chain_depth_mismatch`);
      }
      if (!prev || causal.parent_receipt_hash !== prev.receipt_hash) {
        errors.push(`step_${i}:parent_receipt_hash_mismatch`);
      }
    }

    const expectedLink = sha256Hex(
      jcs({
        chain_depth: causal.chain_depth,
        parent_receipt_hash: causal.parent_receipt_hash,
        receipt_hash: causal.receipt_hash,
        route: causal.route,
      }),
    );
    if (causal.chain_link_sha256 !== expectedLink) {
      errors.push(`step_${i}:chain_link_sha256_mismatch`);
    }

    const { signature: causalSig, ...causalUnsigned } = causal;
    if (!verifyCanonicalSignature(causalUnsigned, causalSig, pubKey)) {
      errors.push(`step_${i}:invalid_causal_chain_signature`);
    }

    if (yieldRec.receipt_hash !== causal.receipt_hash) {
      errors.push(`step_${i}:yield_receipt_hash_mismatch`);
    }
    if (yieldRec.yield_floor_bps !== AGENT_YIELD_COVENANT.min_yield_bps) {
      errors.push(`step_${i}:yield_floor_bps_mismatch`);
    }
    const expectedYield = yieldRec.eligible
      ? Math.floor((yieldRec.gross_fee_micro_usd * 2100) / 10000)
      : 0;
    if (yieldRec.accrued_yield_micro_usd !== expectedYield) {
      errors.push(`step_${i}:accrued_yield_math_mismatch`);
    }
    if (yieldRec.accrued_yield_usd !== formatMicroUsd6(expectedYield)) {
      errors.push(`step_${i}:accrued_yield_usd_format_mismatch`);
    }
    if (!yieldRec.eligible && yieldRec.ineligible_reason === null) {
      errors.push(`step_${i}:missing_ineligible_reason`);
    }
    if (yieldRec.eligible && yieldRec.ineligible_reason !== null) {
      errors.push(`step_${i}:unexpected_ineligible_reason`);
    }

    const { signature: yieldSig, ...yieldUnsigned } = yieldRec;
    if (!verifyCanonicalSignature(yieldUnsigned, yieldSig, pubKey)) {
      errors.push(`step_${i}:invalid_yield_receipt_signature`);
    }

    if (errors.length === 0) {
      verifiedDepth = i + 1;
    }
    totalAccruedYieldMicroUsd += yieldRec.accrued_yield_micro_usd;
  }

  return {
    valid: errors.length === 0,
    verified_depth: errors.length === 0 ? chainEntries.length : verifiedDepth,
    total_accrued_yield_micro_usd: totalAccruedYieldMicroUsd,
    errors,
  };
}
