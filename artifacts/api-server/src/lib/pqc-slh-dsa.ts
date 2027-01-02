// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createHash } from "node:crypto";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";

export const PQC_ALGORITHM = "SLH-DSA-SHA2-128s" as const;
export const PQC_STANDARD = "NIST-FIPS-205" as const;
export const PQC_DEFAULT_KID = "bs-slh-dsa-sha2-128s-v1";
export const PQC_JWKS_PATH = "/.well-known/jwks-pqc.json";
export const PQC_JWKS_URL = `https://bitcoinstratigraphy.com${PQC_JWKS_PATH}`;
export const PQC_SECRET_KEY_BYTES = 64;
export const PQC_PUBLIC_KEY_BYTES = 32;
export const PQC_SIGNATURE_BYTES = 7856;

const SECRET_HEX_PATTERN = /^[0-9a-fA-F]{128}$/;
const KID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const SELF_CHECK_PROBE = new TextEncoder().encode(
  "bitcoin-stratigraphy/pqc-slh-dsa-self-check/v1",
);

export type PqcEnvironment = Record<string, string | undefined>;

export type PqcAkpPublicJwk = Readonly<{
  kty: "AKP";
  alg: "SLH-DSA-SHA2-128s";
  use: "sig";
  kid: string;
  pub: string;
}>;

export type PqcKeyMaterial = Readonly<{
  kid: string;
  secretKey: Uint8Array;
  publicKey: Uint8Array;
  jwk: PqcAkpPublicJwk;
  thumbprintSha256: string;
}>;

export class PqcKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PqcKeyError";
  }
}

export class PqcBusyError extends Error {
  constructor(message = "PQC signing queue saturated; retry shortly") {
    super(message);
    this.name = "PqcBusyError";
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

function isAllZero(bytes: Uint8Array): boolean {
  let acc = 0;
  for (let i = 0; i < bytes.length; i++) acc |= bytes[i]!;
  return acc === 0;
}

/** Build an RFC 9964 / draft-ietf-cose-sphincs-plus-11 AKP Public JWK. */
export function buildPqcPublicJwk(
  publicKey: Uint8Array,
  kid: string = PQC_DEFAULT_KID,
): PqcAkpPublicJwk {
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== PQC_PUBLIC_KEY_BYTES) {
    throw new PqcKeyError(
      `SLH-DSA-SHA2-128s public key must be exactly ${PQC_PUBLIC_KEY_BYTES} bytes`,
    );
  }
  if (!KID_PATTERN.test(kid)) {
    throw new PqcKeyError(
      "BS_PQC_SLH_DSA_KID must be 1-128 characters matching [A-Za-z0-9._-]",
    );
  }
  return Object.freeze({
    kty: "AKP",
    alg: PQC_ALGORITHM,
    use: "sig",
    kid,
    pub: Buffer.from(publicKey).toString("base64url"),
  });
}

/** RFC 7638 / RFC 9964 JWK thumbprint: SHA-256 over canonical {"alg","kty","pub"}. */
export function computeAkpJwkThumbprint(jwk: PqcAkpPublicJwk): string {
  const canonical = JSON.stringify({
    alg: jwk.alg,
    kty: jwk.kty,
    pub: jwk.pub,
  });
  return createHash("sha256").update(canonical, "utf8").digest("base64url");
}

/** Pure NIST FIPS 205 SLH-DSA-SHA2-128s signing (empty context by default). */
export function signSlhDsaSha2128s(
  messageBytes: Uint8Array,
  secretKey: Uint8Array,
): Uint8Array {
  if (!(secretKey instanceof Uint8Array) || secretKey.length !== PQC_SECRET_KEY_BYTES) {
    throw new PqcKeyError(
      `SLH-DSA-SHA2-128s secret key must be exactly ${PQC_SECRET_KEY_BYTES} bytes`,
    );
  }
  const signature = slh_dsa_sha2_128s.sign(messageBytes, secretKey);
  if (signature.length !== PQC_SIGNATURE_BYTES) {
    throw new PqcKeyError(
      `Unexpected SLH-DSA-SHA2-128s signature length: ${signature.length}`,
    );
  }
  return signature;
}

/** Pure NIST FIPS 205 SLH-DSA-SHA2-128s verification (empty context by default). */
export function verifySlhDsaSha2128s(
  signatureBytes: Uint8Array,
  messageBytes: Uint8Array,
  publicKey: Uint8Array,
): boolean {
  if (
    !(signatureBytes instanceof Uint8Array) ||
    signatureBytes.length !== PQC_SIGNATURE_BYTES ||
    !(publicKey instanceof Uint8Array) ||
    publicKey.length !== PQC_PUBLIC_KEY_BYTES
  ) {
    return false;
  }
  try {
    return slh_dsa_sha2_128s.verify(signatureBytes, messageBytes, publicKey);
  } catch {
    return false;
  }
}

/**
 * Parse and strictly validate BS_PQC_SLH_DSA_SECRET_KEY_HEX (64 bytes / 128 hex chars)
 * and optional BS_PQC_SLH_DSA_KID. Verifies PK.seed || PK.root consistency with a
 * sign/verify round-trip self-check so corrupted or arbitrary 64-byte values fail closed.
 */
export function loadPqcKeyMaterial(env: PqcEnvironment = process.env): PqcKeyMaterial {
  const rawHex = env.BS_PQC_SLH_DSA_SECRET_KEY_HEX;
  if (typeof rawHex !== "string" || !SECRET_HEX_PATTERN.test(rawHex.trim())) {
    throw new PqcKeyError(
      "BS_PQC_SLH_DSA_SECRET_KEY_HEX is missing or not a valid 128-character hex SLH-DSA-SHA2-128s secret key",
    );
  }
  const kid =
    env.BS_PQC_SLH_DSA_KID === undefined
      ? PQC_DEFAULT_KID
      : env.BS_PQC_SLH_DSA_KID.trim();
  if (!KID_PATTERN.test(kid)) {
    throw new PqcKeyError(
      "BS_PQC_SLH_DSA_KID must be 1-128 characters matching [A-Za-z0-9._-]",
    );
  }
  const secretKey = new Uint8Array(Buffer.from(rawHex.trim(), "hex"));
  if (secretKey.length !== PQC_SECRET_KEY_BYTES || isAllZero(secretKey)) {
    throw new PqcKeyError("Invalid SLH-DSA-SHA2-128s secret key bytes");
  }
  const publicKey = slh_dsa_sha2_128s.getPublicKey(secretKey);
  const trailingPublic = secretKey.subarray(32, 64);
  if (
    publicKey.length !== PQC_PUBLIC_KEY_BYTES ||
    !bytesEqual(publicKey, trailingPublic) ||
    isAllZero(publicKey)
  ) {
    throw new PqcKeyError("Derived SLH-DSA-SHA2-128s public key failed consistency check");
  }
  // Cryptographic self-check: catches corrupted SK.seed / PK.root pairs immediately.
  const selfSig = signSlhDsaSha2128s(SELF_CHECK_PROBE, secretKey);
  if (!verifySlhDsaSha2128s(selfSig, SELF_CHECK_PROBE, publicKey)) {
    throw new PqcKeyError(
      "BS_PQC_SLH_DSA_SECRET_KEY_HEX failed FIPS 205 sign/verify self-check",
    );
  }
  const jwk = buildPqcPublicJwk(publicKey, kid);
  const thumbprintSha256 = computeAkpJwkThumbprint(jwk);
  return Object.freeze({
    kid,
    secretKey,
    publicKey,
    jwk,
    thumbprintSha256,
  });
}

export type LazyPqcKeyLoader = (() => PqcKeyMaterial) & {
  /** Format-only readiness for unpaid quotes; throws once a load has failed. */
  precheck(): void;
};

/**
 * Lazy cached loader so heavy SLH-DSA self-checks never run during server boot,
 * while invalid/missing keys still fail closed deterministically on every request.
 */
export function createLazyPqcKeyLoader(env: PqcEnvironment = process.env): LazyPqcKeyLoader {
  let cached: { ok: true; value: PqcKeyMaterial } | { ok: false; error: Error } | null = null;
  const load = () => {
    if (!cached) {
      try {
        cached = { ok: true, value: loadPqcKeyMaterial(env) };
      } catch (error) {
        cached = {
          ok: false,
          error: error instanceof Error ? error : new PqcKeyError("PQC key unavailable"),
        };
      }
    }
    if (!cached.ok) throw cached.error;
    return cached.value;
  };
  return Object.assign(load, {
    precheck(): void {
      if (cached) {
        load();
        return;
      }
      const hex = env.BS_PQC_SLH_DSA_SECRET_KEY_HEX?.trim() ?? "";
      const kid = env.BS_PQC_SLH_DSA_KID?.trim() ?? PQC_DEFAULT_KID;
      if (!SECRET_HEX_PATTERN.test(hex) || !KID_PATTERN.test(kid) || /^0+$/.test(hex))
        throw new PqcKeyError("PQC key unavailable");
    },
  });
}

/**
 * Bounded in-process concurrency guard for CPU-intensive SLH-DSA signing so burst
 * traffic cannot starve the Node event loop. Rejects overflow with PqcBusyError.
 */
export function createPqcSigningLimiter({
  maxConcurrent = 2,
  maxQueued = 8,
}: {
  maxConcurrent?: number;
  maxQueued?: number;
} = {}) {
  let active = 0;
  const queue: Array<() => void> = [];
  return async function run<T>(task: () => T | Promise<T>): Promise<T> {
    if (active >= maxConcurrent) {
      if (queue.length >= maxQueued) {
        throw new PqcBusyError();
      }
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    active += 1;
    try {
      // Yield once so queued I/O/health checks continue servicing between signings.
      await new Promise<void>((resolve) => setImmediate(resolve));
      return await task();
    } finally {
      active -= 1;
      const next = queue.shift();
      if (next) next();
    }
  };
}
