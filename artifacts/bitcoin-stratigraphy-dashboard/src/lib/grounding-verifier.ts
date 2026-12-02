// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { artifactIssuerKid, artifactShape, detectArtifactProtocol, hash, object, type ArtifactProtocol, type JsonObject } from "./grounding-protocols";
export { detectArtifactProtocol };
export type { ArtifactProtocol };
export type ArtifactVerificationResult = {
  valid: boolean; protocol: ArtifactProtocol | null; domainPrefix: string | null; issuerKid: string | null;
  issuerKeyValid: boolean; payloadHashValid: boolean; signatureValid: boolean; skillHashValid: boolean | null;
  failureReason: string | null; summaryFields: Record<string, string | number | boolean | null>;
};
const encoder = new TextEncoder();
const validUnicode = (v: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v);

/** Same I-JSON bounds, UTF-16 key order and ECMAScript numbers as the backend.
 * No normalization, replacers, toJSON calls, global state, Node or network APIs.
 */
export function canonicalizeJson(value: unknown): string {
  let nodes = 0;
  function walk(v: unknown, depth: number): string {
    if (depth > 64 || ++nodes > 100_000) throw new TypeError("JSON complexity limit exceeded");
    if (v === null || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "string") {
      if (!validUnicode(v)) throw new TypeError("Invalid Unicode");
      return JSON.stringify(v);
    }
    if (typeof v === "number" && Number.isFinite(v)) return JSON.stringify(v);
    if (Array.isArray(v)) {
      const elements: string[] = [];
      for (const x of v) elements.push(walk(x, depth + 1));
      return `[${elements.join(",")}]`;
    }
    if (object(v)) return `{${Object.keys(v).sort().map(k => {
      if (!validUnicode(k)) throw new TypeError("Invalid Unicode key");
      return `${JSON.stringify(k)}:${walk(v[k], depth + 1)}`;
    }).join(",")}}`;
    throw new TypeError("Only JSON values are accepted");
  }
  return walk(value, 0);
}
function parseInput(input: unknown): unknown {
  if (typeof input !== "string") return input;
  if (encoder.encode(input).length > 1_048_576) throw new TypeError("JSON size limit exceeded");
  return JSON.parse(input);
}
function base64url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, b => String.fromCharCode(b)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decode(value: unknown, size: number): Uint8Array {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value) ||
      value.length !== Math.ceil(size * 8 / 6)) throw new TypeError("Non-canonical base64url");
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4));
  const bytes = Uint8Array.from(binary, x => x.charCodeAt(0));
  if (bytes.length !== size || base64url(bytes) !== value) throw new TypeError("Non-canonical base64url");
  return bytes;
}
async function sha(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
}
function summary(v: JsonObject, protocol: ArtifactProtocol): ArtifactVerificationResult["summaryFields"] {
  const fields: ArtifactVerificationResult["summaryFields"] = {};
  for (const k of ["receipt_type", "manifest_type", "issued_at", "beacon_date_utc", "valid_until", "verdict", "allow_execution", "allow_ingestion"]) {
    const value = v[k];
    if (value === null || ["string","number","boolean"].includes(typeof value)) fields[k] = value as string | number | boolean | null;
  }
  let rails: unknown;
  if (protocol === "daily-beacon" && object(v.bitcoin_time_anchor)) {
    const a = v.bitcoin_time_anchor;
    fields.bitcoin_height = a.height as number | null;
    fields.bitcoin_block_hash = a.block_hash as string | null;
    fields.bitcoin_anchor_status = a.status as string;
    rails = object(v.guard_endpoints) ? v.guard_endpoints.payment_rails : null;
  } else if (protocol === "agent-skills" && Array.isArray(v.skills) && object(v.skills[0])) {
    fields.skill_sha256 = v.skills[0].skill_sha256 as string;
    fields.content_bytes = v.skills[0].content_bytes as number;
    rails = v.skills[0].payment_rails;
  }
  if (object(rails) && object(rails.x402) && object(rails.l402)) {
    fields.x402_enabled = rails.x402.enabled as boolean;
    fields.x402_network = rails.x402.network as string;
    fields.l402_enabled = rails.l402.enabled as boolean;
  }
  return fields;
}

/** Cryptographic integrity against explicit caller trust, never execution
 * authorization, Bitcoin consensus or freshness. Pasted content never leaves
 * this function: no fetch, storage, analytics, key loading or URL resolution.
 */
export async function verifySignedArtifactOffline({
  artifactJson, jwks, rawSkillText,
}: { artifactJson: unknown; jwks: unknown; rawSkillText?: string }): Promise<ArtifactVerificationResult> {
  const result: ArtifactVerificationResult = {
    valid: false, protocol: null, domainPrefix: null, issuerKid: null,
    issuerKeyValid: false, payloadHashValid: false, signatureValid: false, skillHashValid: null,
    failureReason: null, summaryFields: {},
  };
  const fail = (reason: string) => ({ ...result, valid: false, failureReason: reason });
  let stage = "input";
  try {
    const value = parseInput(artifactJson);
    canonicalizeJson(value);
    const detected = detectArtifactProtocol(value);
    if (!detected || !object(value)) return fail("Unsupported or ambiguous artifact protocol");
    result.protocol = detected.protocol;
    result.domainPrefix = detected.domainPrefix;
    const kid = artifactIssuerKid(value, detected.protocol);
    if (hash(kid)) result.issuerKid = kid;
    if (!artifactShape(value, detected.protocol)) return fail("Malformed signed artifact structure");
    if (!globalThis.crypto?.subtle) return fail("WebCrypto is unavailable in this browser");
    const { signature_ed25519, payload_sha256, ...payload } = value;
    stage = "hash";
    result.payloadHashValid = await sha(encoder.encode(canonicalizeJson(payload))) === payload_sha256;
    if (!result.payloadHashValid) return fail("Payload SHA-256 mismatch");
    if (detected.protocol === "context-guard") {
      const items = (value.items_hashed as JsonObject[]).map(({ id, source_type, content_sha256 }) => ({ id, source_type, content_sha256 }));
      const bundle = await sha(encoder.encode(canonicalizeJson({ source_id: value.source_id, items })));
      if (bundle !== value.context_bundle_sha256) return fail("Context bundle SHA-256 mismatch");
    }
    stage = "jwks";
    const keys = parseInput(jwks);
    canonicalizeJson(keys);
    if (!object(keys) || !Array.isArray(keys.keys) || keys.keys.length > 64) return fail("Malformed explicit JWKS input");
    const candidates = keys.keys.filter(k => object(k) && k.kid === kid);
    if (candidates.length !== 1) return fail("Explicit JWKS must contain exactly one matching issuer key");
    const key = candidates[0] as JsonObject;
    if (key.kty !== "OKP" || key.crv !== "Ed25519" || key.d !== undefined ||
        (key.alg !== undefined && key.alg !== "EdDSA") || (key.use !== undefined && key.use !== "sig") ||
        (key.key_ops !== undefined && (!Array.isArray(key.key_ops) || !key.key_ops.includes("verify") || key.key_ops.some(op => op !== "verify"))))
      return fail("JWKS key is not a public Ed25519 verification key");
    const rawKey = decode(key.x, 32);
    // RFC 8410 SubjectPublicKeyInfo: same DER bytes hashed by issuerKeyId().
    const spki = new Uint8Array(44);
    spki.set([0x30,0x2a,0x30,0x05,0x06,0x03,0x2b,0x65,0x70,0x03,0x21,0x00]);
    spki.set(rawKey, 12);
    if (await sha(spki) !== kid) return fail("Issuer kid does not match the supplied public key fingerprint");
    result.issuerKeyValid = true;
    stage = "signature";
    const signature = decode(signature_ed25519, 64);
    const cryptoKey = await globalThis.crypto.subtle.importKey("jwk", key as JsonWebKey, { name: "Ed25519" }, false, ["verify"]);
    result.signatureValid = await globalThis.crypto.subtle.verify(
      "Ed25519", cryptoKey, new Uint8Array(signature),
      encoder.encode(detected.domainPrefix + canonicalizeJson({ ...payload, payload_sha256 })),
    );
    if (!result.signatureValid) return fail("Ed25519 signature mismatch");
    if (detected.protocol === "agent-skills" && rawSkillText !== undefined) {
      stage = "skill";
      result.skillHashValid = false;
      if (typeof rawSkillText !== "string" || !validUnicode(rawSkillText)) return fail("Invalid SKILL.md UTF-8 text");
      const bytes = encoder.encode(rawSkillText);
      if (bytes.length > 1_048_576) return fail("SKILL.md size limit exceeded");
      const skill = (value.skills as JsonObject[])[0]!;
      result.skillHashValid = await sha(bytes) === skill.skill_sha256 && bytes.length === skill.content_bytes;
      if (!result.skillHashValid) return fail("SKILL.md SHA-256 or UTF-8 byte-length mismatch");
    }
    result.valid = true;
    result.summaryFields = summary(value, detected.protocol);
    return result;
  } catch (error) {
    if (error instanceof Error && error.name === "NotSupportedError") return fail("WebCrypto Ed25519 is unsupported in this browser");
    return fail(stage === "input" ? "Malformed JSON or unsupported JSON value"
      : stage === "jwks" ? "Invalid explicit JWKS input"
      : stage === "signature" ? "Invalid signature or unsupported Ed25519 verification"
      : "Cryptographic verification failed");
  }
}
