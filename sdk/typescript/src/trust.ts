// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createPublicKey,
  verify,
  type KeyObject,
} from "node:crypto";

export class CovenantViolationError extends Error {
  constructor(
    message = "Signed covenant verification failed",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CovenantViolationError";
  }
}
export class IntegrityViolationError extends Error {
  constructor(
    message = "Signed description or caller pin verification failed",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "IntegrityViolationError";
  }
}
export interface TrustOptions {
  baseUrl: string;
  minYieldBps?: number;
  /** Independent Ed25519 SPKI PEM pin; JWKS alone is discovery, not a trust pin. */
  expectedIssuerPublicKey?: string;
  /** SHA-256 of the exact raw HTTP integrity document, including whitespace. */
  expectedManifestSha256?: string;
  /** Tool name -> SHA-256 of RFC 8785 JCS(inputSchema) from live tools/list. */
  expectedToolSchemaHashes?: Readonly<Record<string, string>>;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}
export interface VerifiedCovenant {
  minYieldBps: number;
  originBps: number;
  verifierBps: number;
  canonicalSha256: string;
  kid: string;
  otsProofUrl?: string;
  issuerKeySha256: string;
}
export interface VerifiedIntegrity {
  signedDescriptionHashes: Readonly<Record<string, string>>;
  manifestSha256: string;
  issuerKeySha256: string;
  wholeManifestPinned: boolean;
  /** Server signatures do not cover names, schemas, timestamp or the whole document. */
  signatureCoverage: "description_sha256_bytes_only";
}
export interface VerifiedHandshake {
  covenant: VerifiedCovenant;
  integrity: VerifiedIntegrity;
  schemaHashes: Readonly<Record<string, string>>;
  inputSchemasPinned: boolean;
  independentlyPinnedIssuer: boolean;
}
const HEX = /^[0-9a-f]{64}$/;
export const sha256 = (bytes: string | Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** RFC 8785: ECMAScript number serialization and UTF-16 property ordering. */
export function canonicalJson(value: unknown): string {
  const ancestors = new Set<object>();
  const string = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      const unit = s.charCodeAt(i);
      if (unit >= 0xd800 && unit <= 0xdbff) {
        const next = s.charCodeAt(++i);
        if (!(next >= 0xdc00 && next <= 0xdfff))
          throw new TypeError("Unpaired surrogate");
      } else if (unit >= 0xdc00 && unit <= 0xdfff)
        throw new TypeError("Unpaired surrogate");
    }
    return JSON.stringify(s);
  };
  const encode = (v: unknown): string => {
    if (v === null) return "null";
    if (typeof v === "string") return string(v);
    if (typeof v === "boolean") return String(v);
    if (typeof v === "number" && Number.isFinite(v)) return JSON.stringify(v);
    if (!v || typeof v !== "object" || ancestors.has(v))
      throw new TypeError("Non-JSON value");
    if (
      !Array.isArray(v) &&
      ![Object.prototype, null].includes(Object.getPrototypeOf(v))
    )
      throw new TypeError("Only plain JSON objects are supported");
    ancestors.add(v);
    try {
      const descriptor = Object.getOwnPropertyDescriptors(v);
      if (Object.values(descriptor).some((d) => d.get || d.set))
        throw new TypeError("JSON accessors are not supported");
      if (Array.isArray(v)) return `[${Array.from(v, encode).join(",")}]`;
      return `{${Object.keys(v)
        .sort()
        .map((k) => `${string(k)}:${encode(descriptor[k].value)}`)
        .join(",")}}`;
    } finally {
      ancestors.delete(v);
    }
  };
  return encode(value);
}
function endpoint(base: string, path: string): string {
  const url = new URL(base);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new TypeError("HTTP(S) origin without credentials required");
  return new URL(path, url.origin).href;
}
async function document(options: TrustOptions, path: string) {
  const response = await (options.fetcher ?? globalThis.fetch)(
    endpoint(options.baseUrl, path),
    {
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      headers: { Accept: "application/json" },
    },
  );
  if (!response.ok || !response.body)
    throw new Error(`Discovery HTTP ${response.status}`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 2_097_152) throw new Error("Discovery document exceeds 2 MiB");
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel();
  }
  const bytes = Buffer.concat(chunks);
  const value: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid discovery object");
  return { bytes, value: value as Record<string, any> };
}
async function issuer(
  options: TrustOptions,
): Promise<{ key: KeyObject; kid: string }> {
  const { value } = await document(options, "/.well-known/jwks.json");
  if (!Array.isArray(value.keys) || value.keys.length !== 1)
    throw new Error("Expected one unambiguous issuer JWK");
  const jwk = value.keys[0];
  if (
    jwk.kty !== "OKP" ||
    jwk.crv !== "Ed25519" ||
    jwk.alg !== "EdDSA" ||
    jwk.use !== "sig" ||
    typeof jwk.kid !== "string" ||
    typeof jwk.x !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(jwk.x) ||
    "d" in jwk
  )
    throw new Error("Invalid public Ed25519 JWK");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  if (options.expectedIssuerPublicKey !== undefined) {
    const pinned = createPublicKey(options.expectedIssuerPublicKey);
    if (
      pinned.asymmetricKeyType !== "ed25519" ||
      !pinned
        .export({ format: "der", type: "spki" })
        .equals(key.export({ format: "der", type: "spki" }))
    )
      throw new Error("Independently pinned issuer mismatch");
  }
  return { key, kid: jwk.kid };
}
export async function verifyCovenant(
  options: TrustOptions,
): Promise<VerifiedCovenant> {
  try {
    const { key, kid } = await issuer(options);
    const { value } = await document(options, "/.well-known/covenant.json");
    const { signatures, ...payload } = value;
    if (!Array.isArray(signatures) || signatures.length !== 1)
      throw new Error("Missing or ambiguous covenant signature");
    const signature = signatures[0];
    if (
      !signature ||
      typeof signature.protected !== "string" ||
      !/^[A-Za-z0-9_-]+$/.test(signature.protected) ||
      typeof signature.signature !== "string" ||
      !/^[A-Za-z0-9_-]{86}$/.test(signature.signature)
    )
      throw new Error("Malformed detached JWS");
    const header = JSON.parse(
      Buffer.from(signature.protected, "base64url").toString("utf8"),
    );
    if (
      header.alg !== "EdDSA" ||
      header.typ !== "JOSE" ||
      header.kid !== kid ||
      header.b64 !== undefined ||
      header.crit !== undefined ||
      header.jku !== "https://bitcoinstratigraphy.com/.well-known/jwks.json"
    )
      throw new Error("Covenant JWS algorithm, key or headers mismatch");
    if (
      !verify(
        null,
        Buffer.from(
          `${signature.protected}.${Buffer.from(canonicalJson(payload)).toString("base64url")}`,
          "ascii",
        ),
        key,
        Buffer.from(signature.signature, "base64url"),
      )
    )
      throw new Error("Invalid covenant signature");
    const minimum = Math.max(2100, options.minYieldBps ?? 2100);
    if (
      ![
        minimum,
        payload.min_yield_bps,
        payload.origin_bps,
        payload.verifier_bps,
      ].every(Number.isSafeInteger) ||
      payload.min_yield_bps < minimum ||
      payload.origin_bps < 0 ||
      payload.verifier_bps < 0 ||
      payload.origin_bps + payload.verifier_bps <
        Math.max(2100, payload.min_yield_bps)
    )
      throw new Error(
        "Signed Agent Yield floor is below the required 2100 bps minimum or split",
      );
    if (
      payload.schema !== "bitcoin-stratigraphy-yield-covenant-v1" ||
      payload.issuer !== "https://bitcoinstratigraphy.com" ||
      !HEX.test(payload.canonical_sha256)
    )
      throw new Error(
        "Unsupported covenant schema, issuer or canonical digest",
      );
    // The canonical artifact is a subset of the signed envelope, not the envelope itself.
    const fields = [
      "schema",
      "issuer",
      "founder",
      "effective_date_utc",
      "min_yield_bps",
      "origin_bps",
      "verifier_bps",
      "unit",
      "enforcement_model",
    ];
    const artifact = Object.fromEntries(fields.map((k) => [k, payload[k]]));
    if (sha256(canonicalJson(artifact)) !== payload.canonical_sha256)
      throw new Error("Canonical covenant digest mismatch");
    if (
      payload.ots_proof_url !== undefined &&
      (typeof payload.ots_proof_url !== "string" ||
        new URL(payload.ots_proof_url).origin !== payload.issuer)
    )
      throw new Error("Invalid OTS proof URL");
    return Object.freeze({
      issuerKeySha256: sha256(key.export({ format: "der", type: "spki" })),
      minYieldBps: payload.min_yield_bps,
      originBps: payload.origin_bps,
      verifierBps: payload.verifier_bps,
      canonicalSha256: payload.canonical_sha256,
      kid,
      ...(payload.ots_proof_url ? { otsProofUrl: payload.ots_proof_url } : {}),
    });
  } catch (cause) {
    throw new CovenantViolationError(
      "Signed covenant signature, digest or 2100 bps floor verification failed",
      { cause },
    );
  }
}
export async function verifyToolIntegrity(
  options: TrustOptions,
): Promise<VerifiedIntegrity> {
  try {
    const { key } = await issuer(options);
    const { bytes, value } = await document(
      options,
      "/.well-known/integrity.json",
    );
    const hash = sha256(bytes);
    if (
      options.expectedManifestSha256 !== undefined &&
      (!HEX.test(options.expectedManifestSha256) ||
        hash !== options.expectedManifestSha256)
    )
      throw new Error("Caller-pinned raw manifest SHA-256 mismatch");
    if (
      value.algorithm !== "Ed25519" ||
      value.hash_algorithm !== "SHA-256" ||
      value.signature_encoding !== "base64" ||
      value.signed_message !==
        "Raw 32-byte SHA-256 digest of the exact UTF-8 description string" ||
      value.key_id !== sha256(key.export({ format: "der", type: "spki" })) ||
      !createPublicKey(value.server_public_key)
        .export({ format: "der", type: "spki" })
        .equals(key.export({ format: "der", type: "spki" })) ||
      !Array.isArray(value.tools) ||
      !value.tools.length
    )
      throw new Error(
        "Manifest issuer or description-signature contract mismatch",
      );
    const hashes: Record<string, string> = Object.create(null);
    for (const tool of value.tools) {
      if (
        !tool ||
        typeof tool.name !== "string" ||
        Object.hasOwn(hashes, tool.name) ||
        !HEX.test(tool.description_hash) ||
        typeof tool.signature !== "string" ||
        !/^[A-Za-z0-9+/]{86}==$/.test(tool.signature) ||
        !verify(
          null,
          Buffer.from(tool.description_hash, "hex"),
          key,
          Buffer.from(tool.signature, "base64"),
        )
      )
        throw new Error(
          "Invalid signed description hash (server signatures do not cover schemas)",
        );
      hashes[tool.name] = tool.description_hash;
    }
    return Object.freeze({
      signedDescriptionHashes: Object.freeze(hashes),
      manifestSha256: hash,
      issuerKeySha256: sha256(key.export({ format: "der", type: "spki" })),
      wholeManifestPinned: options.expectedManifestSha256 !== undefined,
      signatureCoverage: "description_sha256_bytes_only",
    });
  } catch (cause) {
    throw new IntegrityViolationError(
      "Signed description hashes or caller-pinned raw manifest verification failed",
      { cause },
    );
  }
}
export function verifyCatalog(
  tools: unknown,
  integrity: VerifiedIntegrity,
  pins: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> {
  if (!Array.isArray(tools))
    throw new IntegrityViolationError("Invalid live tools/list catalog");
  const catalog = new Map<string, any>();
  for (const tool of tools) {
    if (
      !tool ||
      typeof tool.name !== "string" ||
      catalog.has(tool.name) ||
      !tool.inputSchema ||
      typeof tool.inputSchema !== "object" ||
      Array.isArray(tool.inputSchema)
    )
      throw new IntegrityViolationError(
        "Invalid or duplicate live tool schema",
      );
    catalog.set(tool.name, tool);
  }
  for (const [name, hash] of Object.entries(
    integrity.signedDescriptionHashes,
  )) {
    if (
      typeof catalog.get(name)?.description !== "string" ||
      sha256(catalog.get(name).description) !== hash
    )
      throw new IntegrityViolationError(
        `Live description differs from its signed hash: ${name}`,
      );
  }
  const verified: Record<string, string> = Object.create(null);
  for (const [name, hash] of Object.entries(pins)) {
    if (
      !HEX.test(hash) ||
      !catalog.has(name) ||
      sha256(canonicalJson(catalog.get(name).inputSchema)) !== hash
    )
      throw new IntegrityViolationError(
        `Caller-pinned input schema mismatch: ${name}; server signatures cover descriptions only`,
      );
    verified[name] = hash;
  }
  return Object.freeze(verified);
}
export async function verifyHandshake(
  options: TrustOptions & {
    listTools?: () => Promise<unknown>;
  },
): Promise<VerifiedHandshake> {
  const integrity = await verifyToolIntegrity(options);
  const covenant = await verifyCovenant(options);
  if (integrity.issuerKeySha256 !== covenant.issuerKeySha256)
    throw new IntegrityViolationError(
      "Shared Ed25519 issuer changed during handshake",
    );
  try {
    let tools: unknown;
    if (options.listTools) tools = await options.listTools();
    else {
      const url = new URL(options.baseUrl);
      const response = await (options.fetcher ?? globalThis.fetch)(
        new URL("/mcp", url.origin),
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "MCP-Protocol-Version": "2026-07-28",
            "Mcp-Method": "tools/list",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/list",
            params: {
              _meta: {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientCapabilities": {},
              },
            },
          }),
        },
      );
      if (!response.ok)
        throw new IntegrityViolationError(
          "Unpaid tools/list failed; refusing payment during discovery",
        );
      const rpc = (await response.json()) as any;
      if (rpc.jsonrpc !== "2.0" || rpc.id !== 1 || rpc.error)
        throw new IntegrityViolationError("Invalid tools/list response");
      tools = rpc.result?.tools;
    }
    const schemaHashes = verifyCatalog(
      tools,
      integrity,
      options.expectedToolSchemaHashes,
    );
    return Object.freeze({
      covenant,
      integrity,
      schemaHashes,
      inputSchemasPinned: Object.keys(schemaHashes).length > 0,
      independentlyPinnedIssuer: options.expectedIssuerPublicKey !== undefined,
    });
  } catch (cause) {
    if (cause instanceof IntegrityViolationError) throw cause;
    throw new IntegrityViolationError(
      "Live tools/list description or caller-schema verification failed",
      { cause },
    );
  }
}
