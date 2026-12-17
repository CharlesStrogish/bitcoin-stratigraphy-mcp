// Copyright (c) 2026 Charles R. Strogish.
// Licensed under the MIT License.
// 100% offline, zero-network, zero-Node-import portable verifier core
// compatible with Node 22+, Deno, Bun, Cloudflare Workers, and Browsers.
import { verifySlhDsaSha2128s } from "./slh-dsa-128s.mjs";
export {
  inspectInvisibleUnicode,
  inspectMcpManifest,
  inspectA2aAgentCard,
  type UnicodeFinding,
  type InvisibleUnicodeResult,
  type InspectorCheck,
  type PoisoningFinding,
  type McpManifestInspectionResult,
  type A2aAgentCardInspectionResult,
} from "./inspector.js";

const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const YIELD_FLOOR_BPS = 2100;
const encoder = new TextEncoder();

export interface ClassicalOkpJwk {
  kty: "OKP";
  crv: "Ed25519";
  x: string;
  kid?: string;
  alg?: string;
  use?: string;
}

export interface PqcAkpJwk {
  kty: "AKP";
  alg: "SLH-DSA-SHA2-128s";
  pub: string;
  kid?: string;
  use?: string;
}

export type AnyJwk = ClassicalOkpJwk | PqcAkpJwk | Record<string, unknown>;

export interface JwkSet {
  keys: AnyJwk[];
}

export interface VerificationKeyOptions {
  jwks: JwkSet | ClassicalOkpJwk;
  pqcJwks?: JwkSet | PqcAkpJwk | Uint8Array;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
      else return true;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** Deterministic RFC 8785 (JCS) canonical JSON serializer. */
export function canonicalizeRfc8785(
  value: unknown,
  seen: Set<unknown> = new Set(),
): string {
  if (value === null) return "null";
  const kind = typeof value;
  if (kind === "boolean") return value ? "true" : "false";
  if (kind === "number") {
    if (!Number.isFinite(value as number)) {
      throw new TypeError("JCS cannot serialize non-finite numbers");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (kind === "string") {
    if (hasLoneSurrogate(value as string)) {
      throw new TypeError("JCS cannot serialize lone surrogates");
    }
    return JSON.stringify(value);
  }
  if (kind !== "object") {
    throw new TypeError(`JCS cannot serialize type ${kind}`);
  }
  if (seen.has(value)) {
    throw new TypeError("JCS cannot serialize circular references");
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items: string[] = [];
      for (let i = 0; i < value.length; i++) {
        if (!(i in value) || value[i] === undefined) {
          throw new TypeError("JCS array contains undefined");
        }
        items.push(canonicalizeRfc8785(value[i], seen));
      }
      return `[${items.join(",")}]`;
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const pairs: string[] = [];
    for (const key of keys) {
      const val = obj[key];
      if (val === undefined) continue;
      if (hasLoneSurrogate(key)) {
        throw new TypeError("JCS key contains lone surrogate");
      }
      pairs.push(`${JSON.stringify(key)}:${canonicalizeRfc8785(val, seen)}`);
    }
    return `{${pairs.join(",")}}`;
  } finally {
    seen.delete(value);
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function decodeBase64Url(input: string): Uint8Array {
  if (typeof input !== "string" || !input.length || !BASE64URL_RE.test(input)) {
    throw new Error("invalid_base64url");
  }
  const padLen = (4 - (input.length % 4)) % 4;
  if (padLen === 3) throw new Error("invalid_base64url_length");
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto subtle API is unavailable in this runtime");
  }
  return subtle;
}

/** Lowercase 64-character hex SHA-256 over bytes or UTF-8 string. */
export async function sha256Hex(
  input: Uint8Array | string,
): Promise<string> {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await getSubtle().digest("SHA-256", copy);
  return bytesToHex(new Uint8Array(digest));
}

/** RFC 9964 JWKS key resolver supporting Ed25519 OKP and FIPS 205 AKP key sets. */
export function selectJwkByKid(
  jwks: JwkSet | AnyJwk,
  kid?: string | null,
): AnyJwk {
  const keys =
    isPlainRecord(jwks) && Array.isArray(jwks.keys)
      ? (jwks.keys as AnyJwk[])
      : isPlainRecord(jwks) && (jwks.kty === "OKP" || jwks.kty === "AKP")
        ? [jwks]
        : null;
  if (!keys || keys.length === 0) {
    throw new Error("jwks_empty_or_invalid");
  }
  if (kid) {
    const match = keys.find(
      (entry) => isPlainRecord(entry) && entry.kid === kid,
    );
    if (!match) {
      throw new Error(`jwks_kid_not_found:${kid}`);
    }
    return match;
  }
  if (keys.length === 1) return keys[0];
  throw new Error("jwks_kid_required_for_multi_key_set");
}

async function importEd25519KeyFromRaw(raw32: Uint8Array): Promise<CryptoKey> {
  if (raw32.length !== 32) {
    throw new Error("ed25519_public_key_must_be_32_bytes");
  }
  const spki = new Uint8Array(ED25519_SPKI_PREFIX.length + 32);
  spki.set(ED25519_SPKI_PREFIX, 0);
  spki.set(raw32, ED25519_SPKI_PREFIX.length);
  return getSubtle().importKey("spki", spki, { name: "Ed25519" }, false, [
    "verify",
  ]);
}

async function verifyEd25519WithJwk(
  jwk: AnyJwk,
  message: Uint8Array,
  sigBase64Url: string,
): Promise<boolean> {
  if (
    !isPlainRecord(jwk) ||
    jwk.kty !== "OKP" ||
    jwk.crv !== "Ed25519" ||
    typeof jwk.x !== "string"
  ) {
    return false;
  }
  try {
    const pubRaw = decodeBase64Url(jwk.x);
    const sigRaw = decodeBase64Url(sigBase64Url);
    if (pubRaw.length !== 32 || sigRaw.length !== 64) return false;
    const key = await importEd25519KeyFromRaw(pubRaw);
    const sigCopy = new Uint8Array(sigRaw.byteLength);
    sigCopy.set(sigRaw);
    const msgCopy = new Uint8Array(message.byteLength);
    msgCopy.set(message);
    return await getSubtle().verify("Ed25519", key, sigCopy, msgCopy);
  } catch {
    return false;
  }
}

function resolvePqcPublicKeyBytes(
  pqcJwks: JwkSet | PqcAkpJwk | Uint8Array | undefined,
  kid?: string | null,
  fallbackBase64Url?: string,
): Uint8Array | null {
  if (pqcJwks instanceof Uint8Array) {
    return pqcJwks.length === 32 ? pqcJwks : null;
  }
  if (pqcJwks) {
    try {
      const selected = selectJwkByKid(pqcJwks, kid);
      if (
        isPlainRecord(selected) &&
        selected.kty === "AKP" &&
        selected.alg === "SLH-DSA-SHA2-128s" &&
        typeof selected.pub === "string"
      ) {
        const raw = decodeBase64Url(selected.pub);
        return raw.length === 32 ? raw : null;
      }
      return null;
    } catch {
      return null;
    }
  }
  if (typeof fallbackBase64Url === "string") {
    try {
      const raw = decodeBase64Url(fallbackBase64Url);
      return raw.length === 32 ? raw : null;
    } catch {
      return null;
    }
  }
  return null;
}

async function verifyDetachedJwsSignature(
  unsignedPayload: Record<string, unknown>,
  sigEntry: unknown,
  jwks: JwkSet | AnyJwk,
): Promise<boolean> {
  if (
    !isPlainRecord(sigEntry) ||
    typeof sigEntry.protected !== "string" ||
    typeof sigEntry.signature !== "string"
  ) {
    return false;
  }
  try {
    const headerJson = new TextDecoder().decode(
      decodeBase64Url(sigEntry.protected),
    );
    const header = JSON.parse(headerJson) as Record<string, unknown>;
    if (header.alg !== "EdDSA") return false;
    const kid = typeof header.kid === "string" ? header.kid : undefined;
    const jwk = selectJwkByKid(jwks, kid);
    const payloadB64 = encodeBase64Url(
      encoder.encode(canonicalizeRfc8785(unsignedPayload)),
    );
    const signingInput = encoder.encode(`${sigEntry.protected}.${payloadB64}`);
    return await verifyEd25519WithJwk(jwk, signingInput, sigEntry.signature);
  } catch {
    return false;
  }
}

async function verifyEmbeddedCausalAndYield(
  responseObj: Record<string, unknown>,
  jwks: JwkSet | AnyJwk,
  expectedRoute?: string,
): Promise<{
  errors: string[];
  accruedYieldMicroUsd: number;
}> {
  const errors: string[] = [];
  let accruedYieldMicroUsd = 0;
  const causalChain = responseObj.causal_chain;
  const yieldReceipt = responseObj.yield_receipt;

  const { causal_chain: _c, yield_receipt: _y, ...coreResponse } = responseObj;
  const expectedCoreReceiptHash = await sha256Hex(
    canonicalizeRfc8785(coreResponse),
  );

  if (!isPlainRecord(causalChain)) {
    errors.push("missing_causal_chain");
  } else {
    if (causalChain.schema_version !== "bs.causal.v1") {
      errors.push("invalid_causal_schema_version");
    }
    if (causalChain.receipt_hash !== expectedCoreReceiptHash) {
      errors.push("causal_receipt_hash_mismatch");
    }
    if (expectedRoute && causalChain.route !== expectedRoute) {
      errors.push("causal_route_mismatch");
    }
    const expectedLinkSha = await sha256Hex(
      canonicalizeRfc8785({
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
    if (!isPlainRecord(causalSig) || typeof causalSig.sig_base64url !== "string") {
      errors.push("missing_causal_signature");
    } else {
      try {
        const kid = typeof causalSig.kid === "string" ? causalSig.kid : undefined;
        const jwk = selectJwkByKid(jwks, kid);
        const ok = await verifyEd25519WithJwk(
          jwk,
          encoder.encode(canonicalizeRfc8785(unsignedCausal)),
          causalSig.sig_base64url,
        );
        if (!ok) errors.push("invalid_causal_signature");
      } catch {
        errors.push("invalid_causal_signature");
      }
    }
  }

  if (!isPlainRecord(yieldReceipt)) {
    errors.push("missing_yield_receipt");
  } else {
    if (yieldReceipt.schema_version !== "bs.yield.v1") {
      errors.push("invalid_yield_schema_version");
    }
    if (
      isPlainRecord(causalChain) &&
      yieldReceipt.receipt_hash !== causalChain.receipt_hash
    ) {
      errors.push("yield_receipt_hash_mismatch");
    }
    if (yieldReceipt.yield_floor_bps !== YIELD_FLOOR_BPS) {
      errors.push("invalid_yield_floor_bps");
    }
    if (expectedRoute && yieldReceipt.route !== expectedRoute) {
      errors.push("yield_route_mismatch");
    }
    const grossFee = yieldReceipt.gross_fee_micro_usd;
    const accrued = yieldReceipt.accrued_yield_micro_usd;
    if (
      typeof grossFee !== "number" ||
      !Number.isSafeInteger(grossFee) ||
      grossFee < 0
    ) {
      errors.push("invalid_gross_fee_micro_usd");
    } else if (yieldReceipt.eligible === true) {
      const expectedYield = Math.floor((grossFee * YIELD_FLOOR_BPS) / 10000);
      if (accrued !== expectedYield) {
        errors.push("yield_micro_usd_math_mismatch");
      } else {
        accruedYieldMicroUsd = accrued;
      }
    } else if (yieldReceipt.eligible === false) {
      if (accrued !== 0) {
        errors.push("ineligible_yield_must_be_zero");
      }
      if (
        typeof yieldReceipt.ineligible_reason !== "string" ||
        !yieldReceipt.ineligible_reason.length
      ) {
        errors.push("ineligible_yield_missing_reason");
      }
    } else {
      errors.push("invalid_yield_eligible_flag");
    }
    const { signature: yieldSig, ...unsignedYield } = yieldReceipt;
    if (!isPlainRecord(yieldSig) || typeof yieldSig.sig_base64url !== "string") {
      errors.push("missing_yield_signature");
    } else {
      try {
        const kid = typeof yieldSig.kid === "string" ? yieldSig.kid : undefined;
        const jwk = selectJwkByKid(jwks, kid);
        const ok = await verifyEd25519WithJwk(
          jwk,
          encoder.encode(canonicalizeRfc8785(unsignedYield)),
          yieldSig.sig_base64url,
        );
        if (!ok) errors.push("invalid_yield_signature");
      } catch {
        errors.push("invalid_yield_signature");
      }
    }
  }

  return { errors, accruedYieldMicroUsd };
}

export interface VerifyGuardReceiptResult {
  valid: boolean;
  receipt_type: string;
  ed25519_valid: boolean;
  fips_205_valid: boolean | null;
  payload_sha256: string;
  errors: string[];
}

/** Verify Ed25519 + optional NIST FIPS 205 (SLH-DSA-SHA2-128s) guard receipts offline. */
export async function verifyGuardReceipt(
  input: unknown,
  options: VerificationKeyOptions,
): Promise<VerifyGuardReceiptResult> {
  const errors: string[] = [];
  if (!isPlainRecord(input)) {
    return {
      valid: false,
      receipt_type: "unknown",
      ed25519_valid: false,
      fips_205_valid: null,
      payload_sha256: "",
      errors: ["receipt_not_object"],
    };
  }
  const hasEnvelope = isPlainRecord(input.receipt);
  const receipt = hasEnvelope
    ? (input.receipt as Record<string, unknown>)
    : input;
  const receiptType =
    typeof receipt.receipt_type === "string"
      ? receipt.receipt_type
      : "guard_receipt";

  // Dual-signed hybrid PQC / PB-1 preflight seal format
  if (
    typeof receipt.signature_ed25519 === "string" &&
    typeof receipt.signature_slh_dsa_sha2_128s === "string"
  ) {
    const {
      payload_sha256,
      signature_ed25519,
      signature_slh_dsa_sha2_128s,
      ...body
    } = receipt;
    const msgBytes = encoder.encode(canonicalizeRfc8785(body));
    const computedSha = await sha256Hex(msgBytes);
    if (payload_sha256 !== computedSha) {
      errors.push("payload_sha256_mismatch");
    }
    if (hasEnvelope && typeof input.verdict === "string" && input.verdict !== receipt.verdict) {
      errors.push("top_level_verdict_mismatch");
    }
    let edValid = false;
    try {
      const kid =
        typeof receipt.classical_kid === "string"
          ? receipt.classical_kid
          : undefined;
      const jwk = selectJwkByKid(options.jwks, kid);
      edValid = await verifyEd25519WithJwk(jwk, msgBytes, signature_ed25519);
    } catch {
      edValid = false;
    }
    if (!edValid) errors.push("invalid_ed25519_signature");

    let fipsValid = false;
    const pqcKid =
      typeof receipt.pqc_kid === "string" ? receipt.pqc_kid : undefined;
    const pqcPub = resolvePqcPublicKeyBytes(options.pqcJwks, pqcKid);
    if (!pqcPub) {
      errors.push("missing_or_invalid_pqc_public_key");
    } else {
      try {
        const sigBytes = decodeBase64Url(signature_slh_dsa_sha2_128s);
        fipsValid = verifySlhDsaSha2128s(sigBytes, msgBytes, pqcPub);
      } catch {
        fipsValid = false;
      }
      if (!fipsValid) errors.push("invalid_fips_205_signature");
    }

    if (hasEnvelope && (input.causal_chain !== undefined || input.yield_receipt !== undefined)) {
      const sub = await verifyEmbeddedCausalAndYield(input, options.jwks);
      errors.push(...sub.errors);
    }

    return {
      valid: errors.length === 0 && edValid && fipsValid,
      receipt_type: receiptType,
      ed25519_valid: edValid,
      fips_205_valid: fipsValid,
      payload_sha256: computedSha,
      errors,
    };
  }

  // Classical Ed25519 guard receipt (context/verify, manifest/pin, manifest/verify)
  const sigStr =
    typeof receipt.signature === "string"
      ? receipt.signature
      : typeof receipt.signature_ed25519 === "string"
        ? receipt.signature_ed25519
        : null;
  if (!sigStr) {
    errors.push("missing_ed25519_signature");
    return {
      valid: false,
      receipt_type: receiptType,
      ed25519_valid: false,
      fips_205_valid: null,
      payload_sha256: "",
      errors,
    };
  }
  const { signature: _s1, signature_ed25519: _s2, ...unsigned } = receipt;
  const msgBytes = encoder.encode(canonicalizeRfc8785(unsigned));
  const computedSha = await sha256Hex(msgBytes);
  let edValid = false;
  try {
    const kid =
      typeof receipt.kid === "string"
        ? receipt.kid
        : typeof receipt.issuer_kid === "string"
          ? receipt.issuer_kid
          : undefined;
    const jwk = selectJwkByKid(options.jwks, kid);
    edValid = await verifyEd25519WithJwk(jwk, msgBytes, sigStr);
  } catch {
    edValid = false;
  }
  if (!edValid) errors.push("invalid_ed25519_signature");

  if (hasEnvelope && (input.causal_chain !== undefined || input.yield_receipt !== undefined)) {
    const sub = await verifyEmbeddedCausalAndYield(input, options.jwks);
    errors.push(...sub.errors);
  }

  return {
    valid: errors.length === 0 && edValid,
    receipt_type: receiptType,
    ed25519_valid: edValid,
    fips_205_valid: null,
    payload_sha256: computedSha,
    errors,
  };
}

export interface VerifyCausalChainResult {
  valid: boolean;
  verified_depth: number;
  total_accrued_yield_micro_usd: number;
  errors: string[];
}

/** Pure offline PB-2 causal chain & 2100 bps yield_receipt verifier. */
export async function verifyCausalChain(
  chainEntries: unknown[],
  options: { jwks: JwkSet | ClassicalOkpJwk },
): Promise<VerifyCausalChainResult> {
  const errors: string[] = [];
  if (!Array.isArray(chainEntries) || chainEntries.length === 0) {
    return {
      valid: false,
      verified_depth: 0,
      total_accrued_yield_micro_usd: 0,
      errors: ["chain_empty"],
    };
  }

  let verifiedDepth = 0;
  let totalYield = 0;
  let prevReceiptHash: string | null = null;

  for (let i = 0; i < chainEntries.length; i++) {
    const entry = chainEntries[i];
    if (!isPlainRecord(entry)) {
      errors.push(`entry_${i}_not_object`);
      continue;
    }
    const sub = await verifyEmbeddedCausalAndYield(entry, options.jwks);
    for (const err of sub.errors) {
      errors.push(`entry_${i}_${err}`);
    }
    const cc = entry.causal_chain;
    if (!isPlainRecord(cc)) continue;

    if (cc.chain_depth !== i) {
      errors.push(`entry_${i}_chain_depth_mismatch`);
    }
    if (i === 0) {
      if (cc.parent_receipt_hash !== null) {
        errors.push("entry_0_genesis_parent_must_be_null");
      }
    } else if (cc.parent_receipt_hash !== prevReceiptHash) {
      errors.push(`entry_${i}_parent_receipt_hash_mismatch`);
    }
    prevReceiptHash =
      typeof cc.receipt_hash === "string" ? cc.receipt_hash : null;
    if (sub.errors.length === 0) {
      verifiedDepth += 1;
      totalYield += sub.accruedYieldMicroUsd;
    }
  }

  return {
    valid: errors.length === 0 && verifiedDepth === chainEntries.length,
    verified_depth: verifiedDepth,
    total_accrued_yield_micro_usd: totalYield,
    errors,
  };
}

export interface VerifyMandateWitnessResult {
  valid: boolean;
  mandate_sha256: string;
  rfc6962_leaf_sha256: string;
  ed25519_valid: boolean;
  fips_205_valid: boolean;
  counterparty_valid: boolean;
  errors: string[];
}

/** Pure offline PB-3 bs.mandate.v1 dual-signature commerce witness verifier. */
export async function verifyMandateWitness(
  witnessResponse: unknown,
  options: VerificationKeyOptions & {
    counterpartySignatures?: {
      buyer?: { alg: string; public_key_base64url: string; sig_base64url: string };
      seller?: { alg: string; public_key_base64url: string; sig_base64url: string };
    };
  },
): Promise<VerifyMandateWitnessResult> {
  const errors: string[] = [];
  let mandateSha256 = "";
  let rfc6962LeafSha256 = "";
  let ed25519Valid = false;
  let fips205Valid = false;
  let counterpartyValid = true;

  if (!isPlainRecord(witnessResponse)) {
    return {
      valid: false,
      mandate_sha256: "",
      rfc6962_leaf_sha256: "",
      ed25519_valid: false,
      fips_205_valid: false,
      counterparty_valid: false,
      errors: ["response_not_object"],
    };
  }

  const witness = witnessResponse.witness;
  const signatures = witnessResponse.signatures;
  if (!isPlainRecord(witness) || !isPlainRecord(signatures)) {
    return {
      valid: false,
      mandate_sha256: "",
      rfc6962_leaf_sha256: "",
      ed25519_valid: false,
      fips_205_valid: false,
      counterparty_valid: false,
      errors: ["missing_witness_or_signatures"],
    };
  }

  if (witness.schema_version !== "bs.mandate.witness.v1") {
    errors.push("invalid_witness_schema_version");
  }
  if (witness.yield_floor_bps !== YIELD_FLOOR_BPS) {
    errors.push("invalid_witness_yield_floor_bps");
  }

  if (!isPlainRecord(witness.mandate)) {
    errors.push("missing_mandate");
  } else {
    const mandateBytes = encoder.encode(canonicalizeRfc8785(witness.mandate));
    mandateSha256 = await sha256Hex(mandateBytes);
    if (mandateSha256 !== witness.mandate_sha256) {
      errors.push("mandate_sha256_mismatch");
    }

    const pb = witness.mandate.privacy_bounds;
    if (!isPlainRecord(pb) || pb.zero_pii !== true) {
      errors.push("privacy_bounds_zero_pii_failed");
    }
    if (!isPlainRecord(pb) || pb.payload_custody !== "none") {
      errors.push("privacy_bounds_payload_custody_failed");
    }
    const sc = witness.mandate.spend_cap;
    if (
      !isPlainRecord(sc) ||
      typeof sc.max_amount_micro_usd !== "number" ||
      !Number.isSafeInteger(sc.max_amount_micro_usd) ||
      sc.max_amount_micro_usd < 1
    ) {
      errors.push("spend_cap_max_amount_invalid");
    }

    // RFC 6962 domain-separated leaf commitment: SHA-256(0x00 || hex(mandate_sha256))
    const leafInput = new Uint8Array(33);
    leafInput[0] = 0x00;
    leafInput.set(hexToBytes(mandateSha256), 1);
    rfc6962LeafSha256 = await sha256Hex(leafInput);

    const anchor = witness.bitcoin_time_anchor;
    if (
      !isPlainRecord(anchor) ||
      anchor.anchor_protocol !== "rfc6962_ots_bitcoin" ||
      anchor.rfc6962_leaf_sha256 !== rfc6962LeafSha256
    ) {
      errors.push("rfc6962_leaf_sha256_mismatch");
    }

    // Optional counterparty Ed25519 signature verification
    if (options.counterpartySignatures) {
      for (const role of ["buyer", "seller"] as const) {
        const entry = options.counterpartySignatures[role];
        if (!entry) continue;
        try {
          if (entry.alg !== "EdDSA") throw new Error("bad_alg");
          const pubRaw = decodeBase64Url(entry.public_key_base64url);
          const sigRaw = decodeBase64Url(entry.sig_base64url);
          if (pubRaw.length !== 32 || sigRaw.length !== 64) {
            throw new Error("bad_len");
          }
          const key = await importEd25519KeyFromRaw(pubRaw);
          const sigCopy = new Uint8Array(sigRaw.byteLength);
          sigCopy.set(sigRaw);
          const msgCopy = new Uint8Array(mandateBytes.byteLength);
          msgCopy.set(mandateBytes);
          const ok = await getSubtle().verify("Ed25519", key, sigCopy, msgCopy);
          if (!ok) {
            counterpartyValid = false;
            errors.push(`invalid_counterparty_${role}_signature`);
          }
        } catch {
          counterpartyValid = false;
          errors.push(`invalid_counterparty_${role}_signature`);
        }
      }
    }
  }

  const witnessBytes = encoder.encode(canonicalizeRfc8785(witness));
  const expectedPayloadSha = await sha256Hex(witnessBytes);

  const edSig = signatures.ed25519;
  if (!isPlainRecord(edSig) || typeof edSig.sig_base64url !== "string") {
    errors.push("missing_ed25519_signature");
  } else {
    if (edSig.payload_sha256 !== expectedPayloadSha) {
      errors.push("ed25519_payload_sha256_mismatch");
    }
    try {
      const kid = typeof edSig.kid === "string" ? edSig.kid : undefined;
      const jwk = selectJwkByKid(options.jwks, kid);
      ed25519Valid = await verifyEd25519WithJwk(
        jwk,
        witnessBytes,
        edSig.sig_base64url,
      );
    } catch {
      ed25519Valid = false;
    }
    if (!ed25519Valid) errors.push("invalid_ed25519_signature");
  }

  const pqcSig = signatures.slh_dsa_sha2_128s;
  if (!isPlainRecord(pqcSig) || typeof pqcSig.sig_base64url !== "string") {
    errors.push("missing_fips_205_signature");
  } else {
    if (pqcSig.payload_sha256 !== expectedPayloadSha) {
      errors.push("fips_205_payload_sha256_mismatch");
    }
    const pqcKid = typeof pqcSig.kid === "string" ? pqcSig.kid : undefined;
    const pqcPub = resolvePqcPublicKeyBytes(
      options.pqcJwks,
      pqcKid,
      typeof pqcSig.public_key_base64url === "string"
        ? pqcSig.public_key_base64url
        : undefined,
    );
    if (!pqcPub) {
      errors.push("invalid_fips_205_public_key");
    } else {
      try {
        const sigBytes = decodeBase64Url(pqcSig.sig_base64url);
        fips205Valid = verifySlhDsaSha2128s(sigBytes, witnessBytes, pqcPub);
      } catch {
        fips205Valid = false;
      }
      if (!fips205Valid) errors.push("invalid_fips_205_signature");
    }
  }

  const sub = await verifyEmbeddedCausalAndYield(
    witnessResponse,
    options.jwks,
    "/api/v1/witness/mandate/seal",
  );
  errors.push(...sub.errors);

  return {
    valid: errors.length === 0 && ed25519Valid && fips205Valid && counterpartyValid,
    mandate_sha256: mandateSha256,
    rfc6962_leaf_sha256: rfc6962LeafSha256,
    ed25519_valid: ed25519Valid,
    fips_205_valid: fips205Valid,
    counterparty_valid: counterpartyValid,
    errors,
  };
}

export interface VerifyCovenantPinResult {
  valid: boolean;
  canonical_sha256: string;
  yield_floor_bps: number;
  covenant_signature_valid: boolean | null;
  rules_signature_valid: boolean | null;
  errors: string[];
}

/** Verify immutable 2100 bps covenant & covenant-rules.json signatures offline. */
export async function verifyCovenantPin(
  covenantDoc: unknown,
  options: {
    covenantRules?: unknown;
    jwks?: JwkSet | ClassicalOkpJwk;
    expectedCanonicalSha256?: string;
  } = {},
): Promise<VerifyCovenantPinResult> {
  const errors: string[] = [];
  if (!isPlainRecord(covenantDoc)) {
    return {
      valid: false,
      canonical_sha256: "",
      yield_floor_bps: 0,
      covenant_signature_valid: null,
      rules_signature_valid: null,
      errors: ["covenant_not_object"],
    };
  }

  const minYieldBps = Number(covenantDoc.min_yield_bps ?? 0);
  const originBps = Number(covenantDoc.origin_bps ?? 0);
  const verifierBps = Number(covenantDoc.verifier_bps ?? 0);
  if (minYieldBps !== YIELD_FLOOR_BPS) {
    errors.push("invalid_min_yield_bps");
  }
  if (originBps + verifierBps !== minYieldBps) {
    errors.push("invalid_yield_split_sum");
  }

  // Recompute canonical_sha256 over the static covenant artifact fields
  const staticEnvelopeKeys = new Set([
    "canonical_sha256",
    "jwks_url",
    "ots_proof_url",
    "ots_status",
    "qualification_rules",
    "compliance",
    "trust_boundary",
    "signatures",
  ]);
  const staticCore: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(covenantDoc)) {
    if (!staticEnvelopeKeys.has(k)) staticCore[k] = v;
  }
  const computedCanonicalSha = await sha256Hex(canonicalizeRfc8785(staticCore));
  if (
    typeof covenantDoc.canonical_sha256 === "string" &&
    covenantDoc.canonical_sha256 !== computedCanonicalSha
  ) {
    errors.push("canonical_sha256_mismatch");
  }
  if (
    options.expectedCanonicalSha256 &&
    computedCanonicalSha !== options.expectedCanonicalSha256.toLowerCase()
  ) {
    errors.push("pinned_canonical_sha256_mismatch");
  }

  const qualRules = covenantDoc.qualification_rules;
  if (isPlainRecord(qualRules) && qualRules.yield_floor_bps !== YIELD_FLOOR_BPS) {
    errors.push("qualification_rules_yield_floor_mismatch");
  }

  let covSigValid: boolean | null = null;
  if (options.jwks && Array.isArray(covenantDoc.signatures)) {
    const { signatures, ...unsignedCov } = covenantDoc;
    covSigValid =
      signatures.length > 0 &&
      (await verifyDetachedJwsSignature(
        unsignedCov,
        signatures[0],
        options.jwks,
      ));
    if (!covSigValid) errors.push("invalid_covenant_signature");
  }

  let rulesSigValid: boolean | null = null;
  if (options.covenantRules !== undefined) {
    if (!isPlainRecord(options.covenantRules)) {
      errors.push("covenant_rules_not_object");
    } else {
      const qr = options.covenantRules.qualification_rules;
      if (!isPlainRecord(qr) || qr.yield_floor_bps !== YIELD_FLOOR_BPS) {
        errors.push("covenant_rules_yield_floor_mismatch");
      }
      if (options.jwks) {
        const { signatures, ...unsignedRules } = options.covenantRules;
        rulesSigValid =
          Array.isArray(signatures) &&
          signatures.length > 0 &&
          (await verifyDetachedJwsSignature(
            unsignedRules,
            signatures[0],
            options.jwks,
          ));
        if (!rulesSigValid) errors.push("invalid_covenant_rules_signature");
      }
    }
  }

  return {
    valid: errors.length === 0,
    canonical_sha256: computedCanonicalSha,
    yield_floor_bps: minYieldBps,
    covenant_signature_valid: covSigValid,
    rules_signature_valid: rulesSigValid,
    errors,
  };
}

export interface VerifyAnyArtifactResult {
  valid: boolean;
  artifact_type:
    | "bs.mandate.witness.v1"
    | "bs.drift.stratum.head.v1"
    | "bs.drift.stratum.v1"
    | "bs.causal.v1"
    | "preflight_seal_v1"
    | "covenant"
    | "guard_receipt"
    | "unknown";
  checks: Record<string, unknown>;
  errors: string[];
}

/** Auto-detect artifact type and dispatch to the exact offline verifier. */
export interface StratumHeadVerificationResult {
  valid: boolean;
  stratum_merkle_root_sha256: string;
  stratum_log_length: number;
  ed25519_valid: boolean;
  errors: string[];
}

export interface StratumReportVerificationResult {
  valid: boolean;
  status: string;
  stratum_merkle_root_sha256: string;
  ed25519_valid: boolean;
  fips_205_valid: boolean;
  errors: string[];
}

export async function verifyStratumHead(
  head: unknown,
  options: { jwks: JwkSet | ClassicalOkpJwk },
): Promise<StratumHeadVerificationResult> {
  const errors: string[] = [];
  if (!isPlainRecord(head)) {
    return {
      valid: false,
      stratum_merkle_root_sha256: "",
      stratum_log_length: 0,
      ed25519_valid: false,
      errors: ["stratum_head_not_object"],
    };
  }
  if (head.schema_version !== "bs.drift.stratum.head.v1") {
    errors.push("invalid_stratum_head_schema_version");
  }
  if (head.pii_collected !== false) errors.push("pii_collected_must_be_false");
  if (head.payload_custody !== false) errors.push("payload_custody_must_be_false");
  if (head.private_urls_stored !== false) {
    errors.push("private_urls_stored_must_be_false");
  }
  const rootHex =
    typeof head.stratum_merkle_root_sha256 === "string"
      ? head.stratum_merkle_root_sha256
      : "";
  if (!SHA256_HEX_RE.test(rootHex)) {
    errors.push("invalid_stratum_merkle_root_sha256");
  }
  const logLen =
    typeof head.stratum_log_length === "number" &&
    Number.isSafeInteger(head.stratum_log_length) &&
    head.stratum_log_length >= 1
      ? head.stratum_log_length
      : 0;
  if (logLen < 1) errors.push("invalid_stratum_log_length");

  const { signature, ...unsigned } = head;
  let ed25519Valid = false;
  if (!isPlainRecord(signature) || typeof signature.sig_base64url !== "string") {
    errors.push("missing_ed25519_signature");
  } else {
    const payloadBytes = encoder.encode(canonicalizeRfc8785(unsigned));
    const expectedSha = await sha256Hex(payloadBytes);
    if (signature.payload_sha256 !== expectedSha) {
      errors.push("ed25519_payload_sha256_mismatch");
    }
    try {
      const kid = typeof signature.kid === "string" ? signature.kid : undefined;
      const jwk = selectJwkByKid(options.jwks, kid);
      ed25519Valid = await verifyEd25519WithJwk(
        jwk,
        payloadBytes,
        signature.sig_base64url,
      );
    } catch {
      ed25519Valid = false;
    }
    if (!ed25519Valid) errors.push("invalid_ed25519_signature");
  }

  return {
    valid: errors.length === 0 && ed25519Valid,
    stratum_merkle_root_sha256: rootHex,
    stratum_log_length: logLen,
    ed25519_valid: ed25519Valid,
    errors,
  };
}

export async function verifyStratumReport(
  reportResponse: unknown,
  options: VerificationKeyOptions,
): Promise<StratumReportVerificationResult> {
  const errors: string[] = [];
  if (!isPlainRecord(reportResponse)) {
    return {
      valid: false,
      status: "UNKNOWN",
      stratum_merkle_root_sha256: "",
      ed25519_valid: false,
      fips_205_valid: false,
      errors: ["stratum_response_not_object"],
    };
  }
  const report = reportResponse.stratum_report;
  const signatures = reportResponse.signatures;
  if (!isPlainRecord(report) || !isPlainRecord(signatures)) {
    return {
      valid: false,
      status: "UNKNOWN",
      stratum_merkle_root_sha256: "",
      ed25519_valid: false,
      fips_205_valid: false,
      errors: ["missing_stratum_report_or_signatures"],
    };
  }

  if (report.schema_version !== "bs.drift.stratum.v1") {
    errors.push("invalid_stratum_report_schema_version");
  }
  const status = typeof report.status === "string" ? report.status : "UNKNOWN";
  if (
    typeof reportResponse.status === "string" &&
    reportResponse.status !== status
  ) {
    errors.push("top_level_status_mismatch");
  }

  const pg = report.privacy_guarantee;
  if (
    !isPlainRecord(pg) ||
    pg.zero_pii !== true ||
    pg.payload_custody !== "none" ||
    pg.private_urls_stored !== false
  ) {
    errors.push("privacy_guarantee_failed");
  }

  const anchor = report.stratum_anchor;
  const rootHex =
    isPlainRecord(anchor) && typeof anchor.stratum_merkle_root_sha256 === "string"
      ? anchor.stratum_merkle_root_sha256
      : "";
  if (
    !isPlainRecord(anchor) ||
    anchor.anchor_protocol !== "rfc6962_ots_bitcoin" ||
    !SHA256_HEX_RE.test(rootHex)
  ) {
    errors.push("invalid_stratum_anchor");
  }

  const reportBytes = encoder.encode(canonicalizeRfc8785(report));
  const expectedPayloadSha = await sha256Hex(reportBytes);

  let ed25519Valid = false;
  const edSig = signatures.ed25519;
  if (!isPlainRecord(edSig) || typeof edSig.sig_base64url !== "string") {
    errors.push("missing_ed25519_signature");
  } else {
    if (edSig.payload_sha256 !== expectedPayloadSha) {
      errors.push("ed25519_payload_sha256_mismatch");
    }
    try {
      const kid = typeof edSig.kid === "string" ? edSig.kid : undefined;
      const jwk = selectJwkByKid(options.jwks, kid);
      ed25519Valid = await verifyEd25519WithJwk(
        jwk,
        reportBytes,
        edSig.sig_base64url,
      );
    } catch {
      ed25519Valid = false;
    }
    if (!ed25519Valid) errors.push("invalid_ed25519_signature");
  }

  let fips205Valid = false;
  const pqcSig = signatures.slh_dsa_sha2_128s;
  if (!isPlainRecord(pqcSig) || typeof pqcSig.sig_base64url !== "string") {
    errors.push("missing_fips_205_signature");
  } else {
    if (pqcSig.payload_sha256 !== expectedPayloadSha) {
      errors.push("fips_205_payload_sha256_mismatch");
    }
    const pqcKid = typeof pqcSig.kid === "string" ? pqcSig.kid : undefined;
    const pqcPub = resolvePqcPublicKeyBytes(
      options.pqcJwks,
      pqcKid,
      typeof pqcSig.public_key_base64url === "string"
        ? pqcSig.public_key_base64url
        : undefined,
    );
    if (!pqcPub) {
      errors.push("invalid_fips_205_public_key");
    } else {
      try {
        const sigBytes = decodeBase64Url(pqcSig.sig_base64url);
        fips205Valid = verifySlhDsaSha2128s(sigBytes, reportBytes, pqcPub);
      } catch {
        fips205Valid = false;
      }
      if (!fips205Valid) errors.push("invalid_fips_205_signature");
    }
  }

  const embedded = await verifyEmbeddedCausalAndYield(
    reportResponse,
    options.jwks,
    "/api/v1/stratum/drift/query",
  );
  errors.push(...embedded.errors);

  return {
    valid: errors.length === 0 && ed25519Valid && fips205Valid,
    status,
    stratum_merkle_root_sha256: rootHex,
    ed25519_valid: ed25519Valid,
    fips_205_valid: fips205Valid,
    errors,
  };
}

export async function verifyAnyArtifact(
  artifact: unknown,
  keys: VerificationKeyOptions & {
    covenantRules?: unknown;
    expectedCanonicalSha256?: string;
  },
): Promise<VerifyAnyArtifactResult> {
  if (Array.isArray(artifact)) {
    const res = await verifyCausalChain(artifact, { jwks: keys.jwks });
    return {
      valid: res.valid,
      artifact_type: "bs.causal.v1",
      checks: res as unknown as Record<string, unknown>,
      errors: res.errors,
    };
  }
  if (!isPlainRecord(artifact)) {
    return {
      valid: false,
      artifact_type: "unknown",
      checks: {},
      errors: ["artifact_not_object_or_array"],
    };
  }
  if (artifact.schema_version === "bs.drift.stratum.head.v1") {
    const res = await verifyStratumHead(artifact, { jwks: keys.jwks });
    return {
      valid: res.valid,
      artifact_type: "bs.drift.stratum.head.v1",
      checks: res as unknown as Record<string, unknown>,
      errors: res.errors,
    };
  }
  if (
    isPlainRecord(artifact.stratum_report) &&
    artifact.stratum_report.schema_version === "bs.drift.stratum.v1"
  ) {
    const res = await verifyStratumReport(artifact, keys);
    return {
      valid: res.valid,
      artifact_type: "bs.drift.stratum.v1",
      checks: res as unknown as Record<string, unknown>,
      errors: res.errors,
    };
  }
  if (
    isPlainRecord(artifact.witness) &&
    artifact.witness.schema_version === "bs.mandate.witness.v1"
  ) {
    const res = await verifyMandateWitness(artifact, keys);
    return {
      valid: res.valid,
      artifact_type: "bs.mandate.witness.v1",
      checks: res as unknown as Record<string, unknown>,
      errors: res.errors,
    };
  }
  if (typeof artifact.min_yield_bps === "number") {
    const res = await verifyCovenantPin(artifact, {
      covenantRules: keys.covenantRules,
      jwks: keys.jwks,
      expectedCanonicalSha256: keys.expectedCanonicalSha256,
    });
    return {
      valid: res.valid,
      artifact_type: "covenant",
      checks: res as unknown as Record<string, unknown>,
      errors: res.errors,
    };
  }
  const receiptObj = isPlainRecord(artifact.receipt)
    ? artifact.receipt
    : artifact;
  const isPreflight = receiptObj.receipt_type === "preflight_seal_v1";
  const res = await verifyGuardReceipt(artifact, keys);
  return {
    valid: res.valid,
    artifact_type: isPreflight ? "preflight_seal_v1" : "guard_receipt",
    checks: res as unknown as Record<string, unknown>,
    errors: res.errors,
  };
}
