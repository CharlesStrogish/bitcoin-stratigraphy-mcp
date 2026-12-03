// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createPublicKey, verify } from "node:crypto";
import { canonicalJson, sha256 } from "./trust.js";

export class GroundingVerificationError extends Error {
  constructor(message = "Grounding verification failed", options?: ErrorOptions) {
    super(message, options);
    this.name = "GroundingVerificationError";
  }
}
export class PaymentRequiredError extends Error {
  constructor(
    public readonly challenge: unknown,
    public readonly rawHeader: string | null,
    public readonly response: Response,
  ) {
    super("Guard payment required; no verified receipt was returned");
    this.name = "PaymentRequiredError";
  }
}
type JsonObject = Record<string, any>;
export interface GroundingJwks {
  keys: Array<{
    kty: string; crv: string; x: string; kid: string;
    alg?: string; use?: string; [key: string]: unknown;
  }>;
}
interface SignedArtifact extends JsonObject {
  payload_sha256: string;
  signature_ed25519: string;
}
export interface GroundingBeacon extends SignedArtifact {
  receipt_type: "agent_daily_security_grounding_v1";
  beacon_date_utc: string;
  trust_root: { issuer_kid: string; [key: string]: unknown };
  bitcoin_time_anchor: {
    status: "anchored" | "degraded"; network: "bitcoin-mainnet";
    height: number | null; block_hash: string | null; block_time_utc: string | null;
  };
}
export interface SkillManifest extends SignedArtifact {
  manifest_type: "agent_skills_discovery_v1";
  issuer_kid: string;
  skills: Array<{ name: string; skill_sha256: string; content_bytes: number }>;
}
export interface ManifestPinReceipt extends SignedArtifact {
  receipt_type: "mcp_manifest_pin_v1";
  verdict: "PINNED";
  allow_execution: boolean;
}
export interface ManifestVerificationReceipt extends SignedArtifact {
  receipt_type: "mcp_rug_pull_verification_v1";
  verdict: "VERIFIED" | "RUG_PULL_DETECTED";
  allow_execution: boolean;
}
export interface ContextVerificationReceipt extends SignedArtifact {
  receipt_type: "context_poisoning_guard_v1";
  verdict: "CLEAN" | "POISONING_DETECTED";
  allow_ingestion: boolean;
}
export type GroundingArtifact = GroundingBeacon | SkillManifest |
  ManifestPinReceipt | ManifestVerificationReceipt | ContextVerificationReceipt;
/** Transport metadata is not signed and is non-enumerable, preserving receipt bytes. */
export type PaidReceipt<T> = T & { readonly paymentResponse?: unknown };
export interface GroundingOptions {
  baseUrl?: string;
  jwks?: GroundingJwks;
  verifySkill?: boolean;
  allowDegradedAnchor?: boolean;
  fetchImpl?: typeof fetch;
  paymentSigner?: (challenge: unknown, rawHeader: string, response: Response) => Promise<string>;
  timeoutMs?: number;
}
export interface GuardOptions extends GroundingOptions { throwOnBlocked?: boolean }
export type ManifestPinInput = {
  server_id: string; tools: JsonObject[]; server_version?: string; scope?: string;
};
export type ManifestVerifyInput = {
  server_id: string; observed_tools: JsonObject[];
  baseline_receipt?: JsonObject; baseline_manifest_sha256?: string;
  baseline_tool_hashes?: Record<string, string>; fail_on_concealment?: boolean;
};
export type ContextVerifyInput = {
  source_id: string; session_id?: string;
  items: Array<{
    id: string;
    source_type: "rag_chunk" | "memory_entry" | "web_content" | "email" | "tool_output" | "document";
    content: string; metadata?: Record<string, string>;
  }>;
  policy?: { block_on_severity?: "medium" | "high" | "critical" };
};
const domains: Record<string, string> = {
  agent_daily_security_grounding_v1: "daily-security-grounding",
  mcp_manifest_pin_v1: "mcp-manifest-guard",
  mcp_rug_pull_verification_v1: "mcp-manifest-guard",
  context_poisoning_guard_v1: "context-poisoning-guard",
  agent_skills_discovery_v1: "agent-skills-manifest",
};
const object = (v: unknown): v is JsonObject =>
  v !== null && typeof v === "object" && !Array.isArray(v);
function requireValid(value: unknown, message: string): asserts value {
  if (!value) throw new GroundingVerificationError(message);
}
function b64url(value: unknown, length: number): Buffer {
  requireValid(typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value), "Invalid base64url");
  const bytes = Buffer.from(value, "base64url");
  requireValid(bytes.length === length && bytes.toString("base64url") === value, "Malformed key/signature");
  return bytes;
}
function copy<T>(value: T): T { return JSON.parse(canonicalJson(value)); }
function manifestHash(tools: JsonObject[]): string {
  requireValid(Array.isArray(tools) && tools.length > 0, "Missing tool definitions");
  const pairs = tools.map(tool => {
    const normalized = copy(tool);
    for (const field of ["title", "description", "outputSchema", "annotations"])
      if (!Object.hasOwn(normalized, field)) normalized[field] = null;
    return { name: normalized.name, sha256: sha256(canonicalJson(normalized)) };
  }).sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1);
  return sha256(canonicalJson(pairs));
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function timestamp(value: unknown): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}
/** Pure offline integrity verification. No receipt-selected URLs are ever fetched.
 * Freshness/anchor-age policy and independent provisioning of JWKS remain caller responsibilities.
 */
export function verifySignedArtifactOffline({
  artifact, jwks, rawSkillText,
}: { artifact: unknown; jwks: GroundingJwks; rawSkillText?: string | Uint8Array }): GroundingArtifact {
  try {
    const a = copy(artifact);
    requireValid(object(a), "Expected signed object");
    const kind = a.receipt_type ?? a.manifest_type;
    requireValid(typeof kind === "string" && Object.hasOwn(domains, kind) &&
      !(a.receipt_type !== undefined && a.manifest_type !== undefined), "Unknown artifact type");
    const beacon = kind === "agent_daily_security_grounding_v1";
    const kid = beacon ? a.trust_root?.issuer_kid : a.issuer_kid;
    requireValid(typeof kid === "string" && /^[a-f0-9]{64}$/.test(kid) &&
      Array.isArray(jwks?.keys), "Missing issuer/JWKS");
    const candidates = jwks.keys.filter(k => object(k) && k.kid === kid);
    requireValid(candidates.length === 1, "Missing or ambiguous pinned issuer");
    const jwk = candidates[0];
    requireValid(jwk.kty === "OKP" && jwk.crv === "Ed25519" && !("d" in jwk) &&
      (jwk.alg === undefined || jwk.alg === "EdDSA") &&
      (jwk.use === undefined || jwk.use === "sig"), "Invalid public Ed25519 JWK");
    b64url(jwk.x, 32);
    const key = createPublicKey({ key: jwk, format: "jwk" });
    requireValid(sha256(key.export({ format: "der", type: "spki" })) === kid, "Issuer fingerprint mismatch");
    const { signature_ed25519, payload_sha256, ...payload } = a;
    requireValid(payload_sha256 === sha256(canonicalJson(payload)), "Payload hash mismatch");
    requireValid(verify(null, Buffer.from(`bitcoin-stratigraphy/${domains[kind]}/v1\n` +
      canonicalJson({ ...payload, payload_sha256 })), key, b64url(signature_ed25519, 64)), "Signature mismatch");
    const guard = kind === "mcp_manifest_pin_v1" || kind === "mcp_rug_pull_verification_v1";
    requireValid(a.schema_version === (guard ? "1.0" : "1.0.0") && timestamp(a.issued_at), "Invalid artifact schema/time");
    if (beacon) {
      const anchor = a.bitcoin_time_anchor;
      requireValid(a.trust_root.issuer === "bitcoinstratigraphy.com" &&
        a.beacon_date_utc === a.issued_at.slice(0, 10) &&
        a.valid_until === `${a.beacon_date_utc}T23:59:59.999Z` &&
        object(anchor) && anchor.network === "bitcoin-mainnet" &&
        (anchor.status === "anchored"
          ? Number.isSafeInteger(anchor.height) && anchor.height > 0 &&
            /^[a-f0-9]{64}$/.test(anchor.block_hash) && timestamp(anchor.block_time_utc)
          : anchor.status === "degraded" && anchor.height === null &&
            anchor.block_hash === null && anchor.block_time_utc === null), "Invalid beacon/Bitcoin anchor");
    } else if (kind === "agent_skills_discovery_v1") {
      requireValid(a.issuer === "bitcoinstratigraphy.com" && Array.isArray(a.skills) &&
        a.skills.length === 1 && a.skills[0].name === "bitcoin-stratigraphy-security-grounding" &&
        /^[a-f0-9]{64}$/.test(a.skills[0].skill_sha256) &&
        Number.isSafeInteger(a.skills[0].content_bytes) && a.skills[0].content_bytes >= 0, "Invalid skill manifest");
      if (rawSkillText !== undefined) {
        const bytes = typeof rawSkillText === "string" ? Buffer.from(rawSkillText, "utf8") : Buffer.from(rawSkillText);
        requireValid(a.skills[0].skill_sha256 === sha256(bytes) &&
          a.skills[0].content_bytes === bytes.length, "SKILL.md byte binding mismatch");
      }
    } else {
      const context = kind === "context_poisoning_guard_v1";
      const allowed = context ? ["CLEAN", "POISONING_DETECTED"] :
        kind === "mcp_manifest_pin_v1" ? ["PINNED"] : ["VERIFIED", "RUG_PULL_DETECTED"];
      const permission = context ? a.allow_ingestion : a.allow_execution;
      requireValid(allowed.includes(a.verdict) && typeof permission === "boolean" &&
        (kind === "mcp_manifest_pin_v1" || permission === (a.verdict === allowed[0])), "Invalid guard verdict");
      if (context) requireValid(a.issuer === "bitcoinstratigraphy.com", "Wrong issuer");
    }
    return freeze(a) as GroundingArtifact;
  } catch (cause) {
    if (cause instanceof GroundingVerificationError) throw cause;
    throw new GroundingVerificationError("Invalid signed artifact", { cause });
  }
}
function endpoint(options: GroundingOptions, path: string): string {
  const base = new URL(options.baseUrl ?? "https://bitcoinstratigraphy.com");
  requireValid(["https:", "http:"].includes(base.protocol) && !base.username &&
    !base.password && !base.search && !base.hash, "Invalid grounding base URL");
  return `${base.href.replace(/\/$/, "")}${path}`;
}
async function request(options: GroundingOptions, path: string, body?: string, signature?: string) {
  return (options.fetchImpl ?? globalThis.fetch)(endpoint(options, path), {
    method: body === undefined ? "GET" : "POST", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(signature === undefined ? {} : { "PAYMENT-SIGNATURE": signature }) },
    ...(body === undefined ? {} : { body }),
  });
}
async function bytes(response: Response): Promise<Buffer> {
  requireValid(response.ok && response.body, `Grounding HTTP ${response.status}`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      requireValid(size <= 2_097_152, "Grounding response exceeds 2 MiB");
      chunks.push(part.value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks);
}
async function json(response: Response): Promise<any> {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await bytes(response)));
}
async function pinned(options: GroundingOptions): Promise<GroundingJwks> {
  return freeze(copy(options.jwks ?? await json(await request(options, "/.well-known/jwks.json"))));
}
function challenge(response: Response) {
  const raw = response.headers.get("PAYMENT-REQUIRED");
  let decoded: unknown = null;
  if (raw) {
    try {
      requireValid(/^[A-Za-z0-9+/]+={0,2}$/.test(raw), "Invalid payment header");
      const data = Buffer.from(raw, "base64");
      requireValid(data.toString("base64").replace(/=+$/, "") === raw.replace(/=+$/, ""), "Invalid payment base64");
      decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
    } catch { /* Still a payment error, never a receipt. */ }
  }
  return new PaymentRequiredError(decoded, raw, response);
}
async function guard<T extends GroundingArtifact>(
  kind: T["receipt_type"], path: string, input: JsonObject, options: GuardOptions,
): Promise<PaidReceipt<T>> {
  try {
    const body = canonicalJson(input); // snapshot once; identical bytes on paid retry
    const original = JSON.parse(body);
    const signer = options.paymentSigner;
    const jwks = await pinned(options);
    let response = await request(options, path, body);
    if (response.status === 402) {
      const error = challenge(response);
      if (!signer || !error.rawHeader || !object(error.challenge)) throw error;
      const signature = await signer(error.challenge, error.rawHeader, response);
      requireValid(typeof signature === "string" && signature.length > 0, "Empty payment signature");
      response = await request(options, path, body, signature);
      if (response.status === 402) throw challenge(response);
    }
    const envelope = await json(response);
    const verified = verifySignedArtifactOffline({ artifact: envelope.receipt, jwks });
    requireValid(verified.receipt_type === kind, "Cross-protocol receipt");
    if (kind === "context_poisoning_guard_v1") {
      requireValid(verified.source_id === original.source_id &&
        verified.session_id === original.session_id &&
        Array.isArray(verified.items_hashed) && verified.items_hashed.length === original.items.length &&
        verified.items_hashed.every((item: JsonObject, i: number) =>
          item.id === original.items[i].id && item.source_type === original.items[i].source_type &&
          item.content_sha256 === sha256(Buffer.from(original.items[i].content, "utf8")) &&
          item.content_bytes === Buffer.byteLength(original.items[i].content, "utf8")), "Context receipt/request mismatch");
    } else {
      requireValid(verified.server_id === original.server_id, "Manifest receipt/request mismatch");
      requireValid(kind === "mcp_manifest_pin_v1"
        ? verified.manifest_sha256 === manifestHash(original.tools)
        : verified.observed_manifest_sha256 === manifestHash(original.observed_tools),
      "Manifest receipt/tool definitions mismatch");
    }
    if (options.throwOnBlocked) requireValid(
      verified.verdict !== "POISONING_DETECTED" && verified.verdict !== "RUG_PULL_DETECTED", "Guard blocked the submitted input");
    const result = copy(verified) as PaidReceipt<T>;
    const raw = response.headers.get("PAYMENT-RESPONSE");
    if (raw) {
      let metadata: unknown;
      try { metadata = JSON.parse(Buffer.from(raw, "base64").toString("utf8")); }
      catch { metadata = raw; }
      Object.defineProperty(result, "paymentResponse", { value: freeze(metadata), enumerable: false });
    }
    return freeze(result);
  } catch (cause) {
    if (cause instanceof GroundingVerificationError || cause instanceof PaymentRequiredError) throw cause;
    throw new GroundingVerificationError("Guard request failed", { cause });
  }
}
export function pinManifest(input: ManifestPinInput, options: GuardOptions = {}) {
  return guard<ManifestPinReceipt>("mcp_manifest_pin_v1", "/api/v1/guard/manifest/pin", input, options);
}
export function verifyManifest(input: ManifestVerifyInput, options: GuardOptions = {}) {
  return guard<ManifestVerificationReceipt>("mcp_rug_pull_verification_v1", "/api/v1/guard/manifest/verify", input, options);
}
export function verifyContext(input: ContextVerifyInput, options: GuardOptions = {}) {
  return guard<ContextVerificationReceipt>("context_poisoning_guard_v1", "/api/v1/guard/context/verify", input, options);
}
export interface GroundedSession {
  readonly beacon: GroundingBeacon;
  readonly jwks: GroundingJwks;
  readonly bitcoinHeight: number | null;
  readonly beaconDateUtc: string;
  readonly skillManifest?: SkillManifest;
  pinManifest(input: ManifestPinInput, options?: Pick<GuardOptions, "throwOnBlocked">): Promise<PaidReceipt<ManifestPinReceipt>>;
  verifyManifest(input: ManifestVerifyInput, options?: Pick<GuardOptions, "throwOnBlocked">): Promise<PaidReceipt<ManifestVerificationReceipt>>;
  verifyContext(input: ContextVerifyInput, options?: Pick<GuardOptions, "throwOnBlocked">): Promise<PaidReceipt<ContextVerificationReceipt>>;
}
export async function groundSession(options: GroundingOptions = {}): Promise<GroundedSession> {
  try {
    options = { ...options };
    const jwks = await pinned(options);
    const beacon = verifySignedArtifactOffline({
      artifact: await json(await request(options, "/api/v1/grounding/daily")), jwks,
    });
    requireValid(beacon.receipt_type === "agent_daily_security_grounding_v1", "Expected daily beacon");
    const b = beacon as GroundingBeacon;
    requireValid(b.bitcoin_time_anchor.status === "anchored" || options.allowDegradedAnchor === true, "Degraded Bitcoin anchor");
    let skillManifest: SkillManifest | undefined;
    if (options.verifySkill) {
      const manifest = await json(await request(options, "/.well-known/agent-skills.json"));
      const rawSkillText = await bytes(await request(options, "/SKILL.md"));
      const skill = verifySignedArtifactOffline({ artifact: manifest, jwks, rawSkillText });
      requireValid(skill.manifest_type === "agent_skills_discovery_v1", "Expected skills manifest");
      skillManifest = skill as SkillManifest;
    }
    const bound = { ...options, jwks };
    return Object.freeze({
      beacon: b, jwks, bitcoinHeight: b.bitcoin_time_anchor.height,
      beaconDateUtc: b.beacon_date_utc, ...(skillManifest ? { skillManifest } : {}),
      pinManifest: (input: ManifestPinInput, policy?: Pick<GuardOptions, "throwOnBlocked">) =>
        pinManifest(input, { ...bound, throwOnBlocked: policy?.throwOnBlocked }),
      verifyManifest: (input: ManifestVerifyInput, policy?: Pick<GuardOptions, "throwOnBlocked">) =>
        verifyManifest(input, { ...bound, throwOnBlocked: policy?.throwOnBlocked }),
      verifyContext: (input: ContextVerifyInput, policy?: Pick<GuardOptions, "throwOnBlocked">) =>
        verifyContext(input, { ...bound, throwOnBlocked: policy?.throwOnBlocked }),
    });
  } catch (cause) {
    if (cause instanceof GroundingVerificationError) throw cause;
    throw new GroundingVerificationError("Session grounding failed", { cause });
  }
}
