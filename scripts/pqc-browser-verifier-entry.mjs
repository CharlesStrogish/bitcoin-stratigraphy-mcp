// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
// Air-gapped client-side verifier for Hybrid Post-Quantum Receipts
// (Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s, strict dual_must_verify).
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";

const PRODUCTION_PQC_KID = "bs-slh-dsa-sha2-128s-v1";
const PRODUCTION_PQC_PUB = "7M2MFzRdueYuybZFe39vMtdcePYW49mQz089vQTPmSo";
const PQC_SIGNATURE_BYTES = 7856;
const ED25519_SIGNATURE_BYTES = 64;
const PUBLIC_KEY_BYTES = 32;
const HEX_64_RE = /^[a-f0-9]{64}$/;
const HEX_64_CI_RE = /^[a-f0-9]{64}$/i;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

const textEncoder = new TextEncoder();

function hasLoneSurrogate(str) {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
      else return true;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** Exact RFC 8785 JCS serializer matching artifacts/api-server/src/lib/jcs.ts. */
function canonicalJson(value, seen = new Set()) {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "boolean") return value ? "true" : "false";
  if (t === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("JCS cannot serialize non-finite numbers");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (t === "string") {
    if (hasLoneSurrogate(value)) {
      throw new TypeError("JCS cannot serialize lone surrogates");
    }
    return JSON.stringify(value);
  }
  if (t !== "object") {
    throw new TypeError("JCS cannot serialize value of type " + t);
  }
  if (seen.has(value)) {
    throw new TypeError("JCS cannot serialize circular references");
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items = [];
      for (let i = 0; i < value.length; i++) {
        if (!(i in value) || value[i] === undefined) {
          throw new TypeError("JCS array contains undefined");
        }
        items.push(canonicalJson(value[i], seen));
      }
      return "[" + items.join(",") + "]";
    }
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const k of keys) {
      const v = value[k];
      if (v === undefined) continue;
      if (hasLoneSurrogate(k)) {
        throw new TypeError("JCS key contains lone surrogate");
      }
      parts.push(JSON.stringify(k) + ":" + canonicalJson(v, seen));
    }
    return "{" + parts.join(",") + "}";
  } finally {
    seen.delete(value);
  }
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function decodeBase64UrlStrict(str) {
  if (typeof str !== "string" || str.length === 0 || !B64URL_RE.test(str)) {
    throw new Error("Invalid base64url encoding");
  }
  const padLen = (4 - (str.length % 4)) % 4;
  if (padLen === 3) throw new Error("Invalid base64url length");
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // Canonical re-encode check prevents non-canonical trailing bits.
  let binCheck = "";
  for (let i = 0; i < bytes.length; i++) binCheck += String.fromCharCode(bytes[i]);
  const reencoded = btoa(binCheck)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  if (reencoded !== str) {
    throw new Error("Non-canonical base64url encoding");
  }
  return bytes;
}

function wrapEd25519RawAsSpki(raw32) {
  if (!(raw32 instanceof Uint8Array) || raw32.length !== PUBLIC_KEY_BYTES) {
    throw new Error("Ed25519 public key must be exactly 32 bytes");
  }
  const spki = new Uint8Array(ED25519_SPKI_PREFIX.length + PUBLIC_KEY_BYTES);
  spki.set(ED25519_SPKI_PREFIX, 0);
  spki.set(raw32, ED25519_SPKI_PREFIX.length);
  return spki;
}

/**
 * Decode an explicitly pinned classical Ed25519 public key.
 * Accepts: 64-char hex, 43-char base64url (JWK x), SPKI PEM, or OKP Ed25519 JWK JSON.
 */
function decodeEd25519PublicKey(input) {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error("Pinned Ed25519 public key is required");
  }
  const trimmed = input.trim();

  if (trimmed.startsWith("{")) {
    let jwk;
    try {
      jwk = JSON.parse(trimmed);
    } catch {
      throw new Error("Pinned Ed25519 JWK is not valid JSON");
    }
    if (
      !jwk ||
      typeof jwk !== "object" ||
      jwk.kty !== "OKP" ||
      jwk.crv !== "Ed25519" ||
      typeof jwk.x !== "string"
    ) {
      throw new Error("Pinned Ed25519 JWK must have kty=OKP, crv=Ed25519, and x");
    }
    const raw = decodeBase64UrlStrict(jwk.x);
    return { rawBytes: raw, spkiBytes: wrapEd25519RawAsSpki(raw) };
  }

  const pemMatch =
    /^-----BEGIN PUBLIC KEY-----\s*([A-Za-z0-9+/=\s]+)-----END PUBLIC KEY-----$/.exec(
      trimmed,
    );
  if (pemMatch) {
    const b64 = pemMatch[1].replace(/\s+/g, "");
    const bin = atob(b64);
    const der = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) der[i] = bin.charCodeAt(i);
    if (der.length !== 44) {
      throw new Error("Pinned Ed25519 SPKI PEM must decode to 44 bytes");
    }
    for (let i = 0; i < ED25519_SPKI_PREFIX.length; i++) {
      if (der[i] !== ED25519_SPKI_PREFIX[i]) {
        throw new Error("Pinned SPKI PEM is not an Ed25519 public key");
      }
    }
    return { rawBytes: der.slice(12), spkiBytes: der };
  }

  if (HEX_64_CI_RE.test(trimmed)) {
    const raw = hexToBytes(trimmed.toLowerCase());
    return { rawBytes: raw, spkiBytes: wrapEd25519RawAsSpki(raw) };
  }

  if (B64URL_RE.test(trimmed)) {
    const raw = decodeBase64UrlStrict(trimmed);
    if (raw.length !== PUBLIC_KEY_BYTES) {
      throw new Error("Pinned Ed25519 base64url key must decode to 32 bytes");
    }
    return { rawBytes: raw, spkiBytes: wrapEd25519RawAsSpki(raw) };
  }

  throw new Error(
    "Pinned Ed25519 public key must be 64-char hex, 43-char base64url (JWK x), SPKI PEM, or OKP JWK JSON",
  );
}

/**
 * Decode an explicitly pinned NIST FIPS 205 SLH-DSA-SHA2-128s public key.
 * Accepts: 43-char base64url (AKP pub), 64-char hex, or AKP JWK JSON.
 */
function decodePqcPublicKey(input) {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error("Pinned SLH-DSA-SHA2-128s public key is required");
  }
  const trimmed = input.trim();

  if (trimmed.startsWith("{")) {
    let jwk;
    try {
      jwk = JSON.parse(trimmed);
    } catch {
      throw new Error("Pinned PQC AKP JWK is not valid JSON");
    }
    if (
      !jwk ||
      typeof jwk !== "object" ||
      jwk.kty !== "AKP" ||
      jwk.alg !== "SLH-DSA-SHA2-128s" ||
      typeof jwk.pub !== "string"
    ) {
      throw new Error("Pinned PQC JWK must have kty=AKP, alg=SLH-DSA-SHA2-128s, and pub");
    }
    const raw = decodeBase64UrlStrict(jwk.pub);
    if (raw.length !== PUBLIC_KEY_BYTES) {
      throw new Error("Pinned PQC JWK pub must decode to 32 bytes");
    }
    return raw;
  }

  if (HEX_64_CI_RE.test(trimmed)) {
    return hexToBytes(trimmed.toLowerCase());
  }

  if (B64URL_RE.test(trimmed)) {
    const raw = decodeBase64UrlStrict(trimmed);
    if (raw.length !== PUBLIC_KEY_BYTES) {
      throw new Error("Pinned SLH-DSA-SHA2-128s public key must decode to 32 bytes");
    }
    return raw;
  }

  throw new Error(
    "Pinned SLH-DSA-SHA2-128s public key must be base64url (32 bytes), 64-char hex, or AKP JWK JSON",
  );
}

function extractHybridPqcReceipt(rawInput) {
  let parsed = rawInput;
  if (typeof rawInput === "string") {
    if (!rawInput.trim()) throw new Error("Receipt JSON is required");
    parsed = JSON.parse(rawInput);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Receipt must be a JSON object");
  }
  const receipt =
    parsed.receipt && typeof parsed.receipt === "object" && !Array.isArray(parsed.receipt)
      ? parsed.receipt
      : parsed;

  if (receipt.schema_version !== "pqc-hybrid-attestation.v1") {
    throw new Error("Unsupported or missing schema_version (expected pqc-hybrid-attestation.v1)");
  }
  if (receipt.receipt_type !== "pqc_hybrid_attestation") {
    throw new Error("Unsupported or missing receipt_type (expected pqc_hybrid_attestation)");
  }
  if (receipt.verdict !== "ATTESTED_HYBRID_PQC") {
    throw new Error("Receipt verdict must be ATTESTED_HYBRID_PQC");
  }
  if (typeof receipt.artifact_sha256 !== "string" || !HEX_64_RE.test(receipt.artifact_sha256)) {
    throw new Error("Receipt artifact_sha256 must be 64 lowercase hex characters");
  }
  if (typeof receipt.artifact_type !== "string" || !receipt.artifact_type) {
    throw new Error("Receipt artifact_type is required");
  }
  if (receipt.classical_alg !== "Ed25519") {
    throw new Error("Receipt classical_alg must be Ed25519");
  }
  if (receipt.pqc_alg !== "SLH-DSA-SHA2-128s" || receipt.pqc_standard !== "NIST-FIPS-205") {
    throw new Error("Receipt must specify SLH-DSA-SHA2-128s and NIST-FIPS-205");
  }
  return receipt;
}

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

async function verifyHybridPqcReceipt(options) {
  const start = nowMs();
  const cryptoImpl = options?.cryptoImpl ?? globalThis.crypto;
  if (!cryptoImpl || !cryptoImpl.subtle) {
    throw new Error("WebCrypto is unavailable in this context; cannot verify offline");
  }

  const receipt = extractHybridPqcReceipt(options?.receiptInput);
  const edKey = decodeEd25519PublicKey(options?.ed25519PublicKey);
  const pqcPubBytes = decodePqcPublicKey(options?.pqcPublicKey);

  const errors = [];

  // 1. Canonical unsigned body & RFC 8785 payload SHA-256
  const {
    payload_sha256,
    signature_ed25519,
    signature_slh_dsa_sha2_128s,
    ...unsignedBody
  } = receipt;

  const canonicalString = canonicalJson(unsignedBody);
  const canonicalBytes = textEncoder.encode(canonicalString);
  const computedDigestBuf = await cryptoImpl.subtle.digest("SHA-256", canonicalBytes);
  const computedPayloadSha256 = bytesToHex(new Uint8Array(computedDigestBuf));
  const payloadHashValid =
    typeof payload_sha256 === "string" &&
    HEX_64_RE.test(payload_sha256) &&
    computedPayloadSha256 === payload_sha256;
  if (!payloadHashValid) {
    errors.push("RFC 8785 canonical payload SHA-256 mismatch");
  }

  // 2. Classical Ed25519 verification against explicitly pinned key
  let ed25519Valid = false;
  try {
    if (typeof signature_ed25519 !== "string" || !signature_ed25519) {
      throw new Error("Missing signature_ed25519");
    }
    const edSigBytes = decodeBase64UrlStrict(signature_ed25519);
    if (edSigBytes.length !== ED25519_SIGNATURE_BYTES) {
      throw new Error("Ed25519 signature must be exactly 64 bytes");
    }
    const importedEdKey = await cryptoImpl.subtle.importKey(
      "spki",
      edKey.spkiBytes,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    ed25519Valid = await cryptoImpl.subtle.verify(
      "Ed25519",
      importedEdKey,
      edSigBytes,
      canonicalBytes,
    );
    if (!ed25519Valid) errors.push("Classical Ed25519 signature did not verify against pinned key");
  } catch (err) {
    ed25519Valid = false;
    errors.push("Ed25519 check failed: " + (err instanceof Error ? err.message : String(err)));
  }

  // 3. FIPS 205 SLH-DSA-SHA2-128s verification against explicitly pinned 32-byte AKP pub key
  let slhDsaValid = false;
  let signatureBytes = 0;
  try {
    if (typeof signature_slh_dsa_sha2_128s !== "string" || !signature_slh_dsa_sha2_128s) {
      throw new Error("Missing signature_slh_dsa_sha2_128s");
    }
    const pqcSigBytes = decodeBase64UrlStrict(signature_slh_dsa_sha2_128s);
    signatureBytes = pqcSigBytes.length;
    if (pqcSigBytes.length !== PQC_SIGNATURE_BYTES) {
      throw new Error(
        `SLH-DSA-SHA2-128s signature must be exactly ${PQC_SIGNATURE_BYTES} bytes (got ${pqcSigBytes.length})`,
      );
    }
    slhDsaValid = slh_dsa_sha2_128s.verify(pqcSigBytes, canonicalBytes, pqcPubBytes);
    if (!slhDsaValid) {
      errors.push("FIPS 205 SLH-DSA-SHA2-128s signature did not verify against pinned key");
    }
  } catch (err) {
    slhDsaValid = false;
    errors.push("SLH-DSA check failed: " + (err instanceof Error ? err.message : String(err)));
  }

  const verified = Boolean(payloadHashValid && ed25519Valid && slhDsaValid);
  const latencyMs = Number((nowMs() - start).toFixed(2));

  return {
    verified,
    verdict: verified
      ? "HYBRID DUAL-SIGNATURE VERIFIED"
      : "VERIFICATION FAILED — FAIL-CLOSED",
    checks: {
      payloadHash: payloadHashValid,
      ed25519: ed25519Valid,
      slhDsa: slhDsaValid,
    },
    signatureBytes,
    artifactSha256: receipt.artifact_sha256,
    artifactType: receipt.artifact_type,
    issuedAt: receipt.issued_at ?? null,
    classicalKid: receipt.classical_kid ?? null,
    pqcKid: receipt.pqc_kid ?? null,
    computedPayloadSha256,
    latencyMs,
    errors,
  };
}

globalThis.HybridPqcVerifier = Object.freeze({
  PRODUCTION_PQC_KID,
  PRODUCTION_PQC_PUB,
  PQC_SIGNATURE_BYTES,
  canonicalJson,
  decodeEd25519PublicKey,
  decodePqcPublicKey,
  extractHybridPqcReceipt,
  verifyHybridPqcReceipt,
});
