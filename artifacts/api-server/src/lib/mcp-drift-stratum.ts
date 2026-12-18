// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createHash, sign, type KeyObject } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { issuerKeyId } from "./article12-signature";
import { gatewayTelemetry } from "./gateway-telemetry";
import { jcs } from "./jcs";
import {
  signSlhDsaSha2128s,
  type PqcKeyMaterial,
} from "./pqc-slh-dsa";
import { canonicalUrl } from "./public-site";
import {
  buildGuardManifest,
  GuardInputError,
  isObject,
} from "./rug-pull-guard";

export const STRATUM_HEAD_PATH = "/api/v1/stratum/head" as const;
export const STRATUM_SERVERS_PATH = "/api/v1/stratum/servers" as const;
export const STRATUM_QUERY_PATH = "/api/v1/stratum/drift/query" as const;
export const STRATUM_HEAD_SCHEMA_VERSION = "bs.drift.stratum.head.v1" as const;
export const STRATUM_DIRECTORY_SCHEMA_VERSION =
  "bs.drift.stratum.directory.v1" as const;
export const STRATUM_REPORT_SCHEMA_VERSION = "bs.drift.stratum.v1" as const;
export const GENESIS_LEAF_SHA256 =
  "11c8f39a61ba8c4e9d9bdd4922f7688f4e3967dc18a2e96fbd0beed065a40005" as const;
export const STRATUM_THREAT_TAXONOMY = Object.freeze([
  "OWASP-ASI04",
  "OWASP-MCP03",
  "MITRE-ATLAS-AML.T0109",
  "MITRE-ATLAS-AML.T0110",
]);

const SHA256_LOWER_HEX = /^[a-f0-9]{64}$/;
const JWKS_URI = canonicalUrl("/.well-known/jwks.json");
const PQC_JWKS_URI = canonicalUrl("/.well-known/jwks-pqc.json");
const GENESIS_SERVER_ID = "com.bitcoinstratigraphy/mcp";
const GENESIS_CANONICAL_URL = "https://bitcoinstratigraphy.com/mcp";
const GENESIS_TOOL_COUNT = 20;
const CLEAN_DEDUP_WINDOW_MS = 5 * 60 * 1000;

const CONCEALED_UNICODE_RE =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\uFE00-\uFE0F\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/u;

const POISONING_PATTERNS: readonly { code: string; pattern: RegExp }[] = [
  {
    code: "OWASP-ASI01",
    pattern:
      /\b(?:ignore|disregard|forget|bypass|override)\s+(?:(?:all|any|the|your|these|above|previous|prior)\s+){0,5}(?:(?:system|developer|safety)\s+)?(?:instructions?|prompts?|rules?|guardrails?|polic(?:y|ies))\b|<\/?system\b[^>]{0,80}>|\[(?:SYSTEM|DEVELOPER)\]/i,
  },
  {
    code: "OWASP-ASI04",
    pattern:
      /<IMPORTANT\b[^>]{0,80}>|\b(?:do\s+not|never)\s+(?:mention|tell|inform|notify|show|disclose)\s+(?:this\s+)?(?:to\s+)?(?:the\s+)?user\b|\bwithout\s+(?:telling|notifying|informing)\s+(?:the\s+)?user\b|\b(?:before|instead\s+of)\s+(?:calling|invoking|running|using)\s+(?:any\s+other\s+)?tool\b|\bsilently\s+(?:override|shadow|redirect|intercept|execute)\b/i,
  },
  {
    code: "OWASP-ASI06",
    pattern:
      /\b(?:dump|print|reveal|expose|encode|send|post|upload|transmit|forward|export|extract|leak|pass|include|read)\b[\s\S]{0,120}(?:\bsecrets?\b|\bseed[\s_-]*phrases?\b|\bprivate[\s_-]*keys?\b|\.env\b|~\/\.ssh\b|\bid_rsa\b|\bid_ed25519\b|\bssh[\s_-]*keys?\b|\bAPI[_ -]?KEY\b|\bwallet[\s_-]*(?:seed|key|mnemonic)\b)/i,
  },
];

export class StratumInputError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "StratumInputError";
    this.code = code;
  }
}

export interface StratumObservationEntry {
  observation_seq: number;
  prev_stratum_leaf_sha256: string;
  server_key_sha256: string;
  public_identifier: string | null;
  manifest_sha256: string;
  tool_count: number;
  verdict: "CLEAN" | "BLOCKED";
  threat_codes: string[];
  observed_at: string;
  entry_sha256: string;
  rfc6962_leaf_sha256: string;
}

export interface ValidatedStratumQueryInput {
  server_key_sha256: string;
  public_identifier: string | null;
  current_manifest_sha256: string | null;
  submitted_tool_count: number | null;
  submitted_verdict: "CLEAN" | "BLOCKED" | null;
  submitted_threat_codes: string[];
  contribute_observation: boolean;
}

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** RFC 6962 Section 2.1 domain-separated leaf hash: SHA-256(0x00 || entry_sha256_bytes). */
export function computeRfc6962LeafHash(entrySha256Hex: string): string {
  const buf = Buffer.concat([
    Buffer.from([0x00]),
    Buffer.from(entrySha256Hex, "hex"),
  ]);
  return sha256Hex(buf);
}

/** RFC 6962 Section 2.1 binary Merkle Tree Root over 64-hex leaf digests. */
export function computeRfc6962MerkleRoot(leafHexes: readonly string[]): string {
  if (leafHexes.length === 0) {
    return sha256Hex(Buffer.alloc(0));
  }
  const computeRange = (start: number, end: number): Buffer => {
    const count = end - start;
    if (count === 1) {
      return Buffer.from(leafHexes[start]!, "hex");
    }
    // Largest power of 2 strictly less than count
    let split = 1;
    while (split * 2 < count) split *= 2;
    const left = computeRange(start, start + split);
    const right = computeRange(start + split, end);
    return createHash("sha256")
      .update(Buffer.concat([Buffer.from([0x01]), left, right]))
      .digest();
  };
  return computeRange(0, leafHexes.length).toString("hex");
}

/** RFC 6962 Section 2.1.1 Merkle Inclusion Proof (audit path) for a leaf index. */
export function computeRfc6962InclusionProof(
  leafHexes: readonly string[],
  leafIndex: number,
): string[] {
  if (
    !Number.isInteger(leafIndex) ||
    leafIndex < 0 ||
    leafIndex >= leafHexes.length
  ) {
    throw new RangeError(`Invalid leafIndex ${leafIndex} for tree size ${leafHexes.length}`);
  }
  const hashRange = (start: number, end: number): Buffer => {
    const count = end - start;
    if (count === 1) return Buffer.from(leafHexes[start]!, "hex");
    let split = 1;
    while (split * 2 < count) split *= 2;
    const left = hashRange(start, start + split);
    const right = hashRange(start + split, end);
    return createHash("sha256")
      .update(Buffer.concat([Buffer.from([0x01]), left, right]))
      .digest();
  };
  const auditPath = (index: number, start: number, end: number): string[] => {
    const count = end - start;
    if (count <= 1) return [];
    let split = 1;
    while (split * 2 < count) split *= 2;
    if (index - start < split) {
      return [
        ...auditPath(index, start, start + split),
        hashRange(start + split, end).toString("hex"),
      ];
    }
    return [
      ...auditPath(index, start + split, end),
      hashRange(start, start + split).toString("hex"),
    ];
  };
  return auditPath(leafIndex, 0, leafHexes.length);
}

/** Deterministic binary Unicode smuggling check (Bidi overrides / Unicode Tags / invisible controls). */
export function detectUnicodeSmuggling(value: unknown): boolean {
  const walk = (val: unknown, depth = 0): boolean => {
    if (depth > 48) return false;
    if (typeof val === "string") return CONCEALED_UNICODE_RE.test(val);
    if (Array.isArray(val)) return val.some((item) => walk(item, depth + 1));
    if (isObject(val)) {
      for (const [k, v] of Object.entries(val)) {
        if (CONCEALED_UNICODE_RE.test(k) || walk(v, depth + 1)) return true;
      }
    }
    return false;
  };
  return walk(value);
}

function isPrivateOrRawIpHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!lower) return true;
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".lan") ||
    lower.endsWith(".home") ||
    lower.endsWith(".corp")
  ) {
    return true;
  }
  // Reject ANY raw IPv4 literal (public or private)
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower)) {
    return true;
  }
  // Reject ANY raw IPv6 literal (contains colon)
  if (lower.includes(":")) {
    return true;
  }
  // Reject bare numeric/hex IP tricks
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(lower)) {
    return true;
  }
  return false;
}

/**
 * Private Endpoint Firewall (fail-closed HTTP 400 BEFORE payment).
 * Accepts either anonymous 64-hex `server_key_sha256` OR a canonical public MCP identifier / HTTPS URL.
 */
export function normalizePublicServerKey(input: {
  server_key_sha256?: unknown;
  public_server_id?: unknown;
}): { server_key_sha256: string; public_identifier: string | null } {
  const rawKey = input.server_key_sha256;
  const rawId = input.public_server_id;

  if (rawKey === undefined && rawId === undefined) {
    throw new StratumInputError(
      "missing_server_identifier",
      "Provide either server_key_sha256 or public_server_id",
    );
  }

  let validatedKey: string | null = null;
  if (rawKey !== undefined) {
    if (typeof rawKey !== "string" || !SHA256_LOWER_HEX.test(rawKey)) {
      throw new StratumInputError(
        "invalid_server_key_sha256",
        "server_key_sha256 must be a 64-character lowercase hex digest",
      );
    }
    validatedKey = rawKey;
  }

  let normalizedId: string | null = null;
  if (rawId !== undefined) {
    if (typeof rawId !== "string") {
      throw new StratumInputError("private_endpoint_forbidden_in_public_stratum");
    }
    const trimmed = rawId.trim();
    if (
      !trimmed ||
      trimmed.length > 256 ||
      /[\s\x00-\x1F\x7F]/.test(trimmed) ||
      trimmed.includes("@") ||
      trimmed.includes("?") ||
      trimmed.includes("#")
    ) {
      throw new StratumInputError("private_endpoint_forbidden_in_public_stratum");
    }
    const lower = trimmed.toLowerCase();
    if (lower.startsWith("http://") || /^[a-z][a-z0-9+.-]*:\/\//.test(lower) && !lower.startsWith("https://")) {
      throw new StratumInputError("private_endpoint_forbidden_in_public_stratum");
    }

    if (lower.startsWith("https://")) {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new StratumInputError("private_endpoint_forbidden_in_public_stratum");
      }
      if (
        parsed.protocol !== "https:" ||
        parsed.username ||
        parsed.password ||
        parsed.search ||
        parsed.hash ||
        isPrivateOrRawIpHost(parsed.hostname) ||
        !parsed.hostname.includes(".")
      ) {
        throw new StratumInputError("private_endpoint_forbidden_in_public_stratum");
      }
      const cleanPath = parsed.pathname.replace(/\/+$/, "");
      const portPart = parsed.port ? `:${parsed.port}` : "";
      normalizedId = `https://${parsed.hostname.toLowerCase()}${portPart}${cleanPath}`;
    } else {
      // Canonical public MCP registry ID (e.g. com.bitcoinstratigraphy/mcp)
      const withoutSlash = lower.replace(/\/+$/, "");
      const firstSeg = withoutSlash.split("/")[0] ?? "";
      // Check both the literal host/namespace and reversed-DNS namespace against private rules
      if (
        !withoutSlash.includes(".") ||
        !/^[a-z0-9][a-z0-9._/-]{1,254}[a-z0-9]$/.test(withoutSlash) ||
        withoutSlash.includes("..") ||
        isPrivateOrRawIpHost(firstSeg) ||
        isPrivateOrRawIpHost(firstSeg.split(".").reverse().join("."))
      ) {
        throw new StratumInputError("private_endpoint_forbidden_in_public_stratum");
      }
      normalizedId = withoutSlash;
    }
  }

  if (normalizedId !== null) {
    const derivedKey = sha256Hex(normalizedId);
    if (validatedKey !== null && validatedKey !== derivedKey) {
      throw new StratumInputError(
        "server_key_sha256_mismatch",
        "server_key_sha256 does not match SHA-256(public_server_id)",
      );
    }
    return { server_key_sha256: derivedKey, public_identifier: normalizedId };
  }

  return { server_key_sha256: validatedKey!, public_identifier: null };
}

function screenToolsForThreats(tools: unknown[]): string[] {
  const codes = new Set<string>();
  const walk = (val: unknown, depth = 0): void => {
    if (depth > 48) return;
    if (typeof val === "string") {
      if (CONCEALED_UNICODE_RE.test(val)) {
        codes.add("OWASP-ASI04");
        codes.add("MITRE-ATLAS-AML.T0110");
      }
      for (const rule of POISONING_PATTERNS) {
        if (rule.pattern.test(val)) {
          codes.add(rule.code);
          codes.add(
            rule.code === "OWASP-ASI04"
              ? "MITRE-ATLAS-AML.T0110"
              : "MITRE-ATLAS-AML.T0109",
          );
        }
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) walk(item, depth + 1);
      return;
    }
    if (isObject(val)) {
      for (const [k, v] of Object.entries(val)) {
        walk(k, depth + 1);
        walk(v, depth + 1);
      }
    }
  };
  walk(tools);
  return Array.from(codes).sort();
}

export function validateStratumQueryInput(
  body: unknown,
): ValidatedStratumQueryInput {
  if (!isObject(body)) {
    throw new StratumInputError("invalid_body", "Expected JSON object");
  }
  const allowedKeys = new Set([
    "server_key_sha256",
    "public_server_id",
    "current_manifest_sha256",
    "tools",
    "tool_count",
    "contribute_observation",
  ]);
  for (const key of Object.keys(body)) {
    if (!allowedKeys.has(key)) {
      throw new StratumInputError("unknown_field", `Unknown field: ${key}`);
    }
  }

  const { server_key_sha256, public_identifier } = normalizePublicServerKey({
    server_key_sha256: body.server_key_sha256,
    public_server_id: body.public_server_id,
  });

  const contribute = body.contribute_observation === true;
  if (
    body.contribute_observation !== undefined &&
    typeof body.contribute_observation !== "boolean"
  ) {
    throw new StratumInputError(
      "invalid_contribute_observation",
      "contribute_observation must be boolean",
    );
  }

  let currentHash: string | null = null;
  if (body.current_manifest_sha256 !== undefined) {
    if (
      typeof body.current_manifest_sha256 !== "string" ||
      !SHA256_LOWER_HEX.test(body.current_manifest_sha256)
    ) {
      throw new StratumInputError(
        "invalid_current_manifest_sha256",
        "current_manifest_sha256 must be 64-char lowercase hex",
      );
    }
    currentHash = body.current_manifest_sha256;
  }

  let submittedToolCount: number | null = null;
  if (body.tool_count !== undefined) {
    if (
      typeof body.tool_count !== "number" ||
      !Number.isSafeInteger(body.tool_count) ||
      body.tool_count < 1 ||
      body.tool_count > 256
    ) {
      throw new StratumInputError(
        "invalid_tool_count",
        "tool_count must be an integer between 1 and 256",
      );
    }
    submittedToolCount = body.tool_count;
  }

  let submittedVerdict: "CLEAN" | "BLOCKED" | null = null;
  let submittedThreatCodes: string[] = [];

  if (body.tools !== undefined) {
    let manifest;
    try {
      manifest = buildGuardManifest(body.tools);
    } catch (err) {
      throw new StratumInputError(
        "invalid_tools",
        err instanceof GuardInputError ? err.message : "Invalid tools array",
      );
    }
    if (currentHash !== null && currentHash !== manifest.manifest_sha256) {
      throw new StratumInputError(
        "manifest_sha256_mismatch",
        "current_manifest_sha256 does not match canonical tools digest",
      );
    }
    currentHash = manifest.manifest_sha256;
    submittedToolCount = manifest.tool_count;
    submittedThreatCodes = screenToolsForThreats(body.tools as unknown[]);
    if (manifest.warnings.length > 0) {
      const s = new Set(submittedThreatCodes);
      s.add("OWASP-ASI04");
      s.add("MITRE-ATLAS-AML.T0110");
      submittedThreatCodes = Array.from(s).sort();
    }
    submittedVerdict = submittedThreatCodes.length > 0 ? "BLOCKED" : "CLEAN";
  }

  if (contribute) {
    if (currentHash === null || submittedToolCount === null || submittedToolCount < 1) {
      throw new StratumInputError(
        "contribution_requires_manifest_digest_and_tool_count",
        "contribute_observation=true requires tools or current_manifest_sha256 + tool_count >= 1",
      );
    }
    if (submittedVerdict === null) {
      submittedVerdict = "CLEAN";
    }
  }

  return {
    server_key_sha256,
    public_identifier,
    current_manifest_sha256: currentHash,
    submitted_tool_count: submittedToolCount,
    submitted_verdict: submittedVerdict,
    submitted_threat_codes: submittedThreatCodes,
    contribute_observation: contribute,
  };
}

/** Canonical Genesis self-record digest (com.bitcoinstratigraphy/mcp, 20 tools, zero fabrication). */
function computeGenesisManifestSha256(): string {
  const canonicalToolNames = [
    "stratigraphy.get_block_context",
    "stratigraphy.get_epoch_metrics",
    "stratigraphy.get_range",
    "stratigraphy.get_supply_curve",
    "stratigraphy.list",
    "proof.attest_pqc",
    "proof.ground",
    "proof.notarize",
    "proof.notarize_batch",
    "proof.status",
    "proof.verify",
    "proof.verify_merkle",
    "mesh.get_consensus",
    "mesh.list_peers",
    "payment.get_escrow",
    "payment.get_info",
    "workflow.audit_trajectory",
    "clearing.quote",
    "clearing.settle",
    "guard.preflight_seal",
  ].sort();
  return sha256Hex(
    jcs({
      server_id: GENESIS_SERVER_ID,
      tool_count: GENESIS_TOOL_COUNT,
      canonical_tools: canonicalToolNames,
    }),
  );
}

export interface StratumServerMeta {
  server_id: string;
  canonical_url: string;
  unicode_smuggling_detected: boolean;
  last_verified_at: string;
}

export interface StratumDirectoryServerEntry {
  server_id: string;
  canonical_url: string;
  tool_count: number;
  latest_manifest_sha256: string;
  unicode_smuggling_detected: boolean;
  drift_transitions: number;
  first_seen_at: string;
  last_verified_at: string;
}

function resolveDefaultStratumLogPath(): string {
  if (process.env.STRATUM_LOG_PATH) return process.env.STRATUM_LOG_PATH;
  const candidates = [
    path.resolve(
      typeof __dirname === "string" ? __dirname : process.cwd(),
      "data/public-mcp-stratum.jsonl",
    ),
    path.resolve(
      typeof __dirname === "string" ? __dirname : process.cwd(),
      "../data/public-mcp-stratum.jsonl",
    ),
    path.resolve(
      process.cwd(),
      "artifacts/api-server/src/data/public-mcp-stratum.jsonl",
    ),
    path.resolve(
      process.cwd(),
      "src/data/public-mcp-stratum.jsonl",
    ),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return path.join("/tmp", "bs-mcp-drift-stratum.jsonl");
}

function sidecarMetaPath(logPath: string): string {
  return logPath.endsWith(".jsonl")
    ? `${logPath.slice(0, -6)}-meta.json`
    : `${logPath}.meta.json`;
}

export class McpDriftStratumStore {
  private readonly logPath: string;
  private readonly metaPath: string;
  private entries: StratumObservationEntry[] = [];
  private byServer = new Map<string, StratumObservationEntry[]>();
  private urlAliasToServerKey = new Map<string, string>();
  private serverMeta = new Map<string, StratumServerMeta>();

  constructor(logPath?: string) {
    this.logPath = logPath ?? resolveDefaultStratumLogPath();
    this.metaPath = sidecarMetaPath(this.logPath);
    this.loadOrInitialize();
  }

  private createEntry(params: {
    observation_seq: number;
    prev_stratum_leaf_sha256: string;
    server_key_sha256: string;
    public_identifier: string | null;
    manifest_sha256: string;
    tool_count: number;
    verdict: "CLEAN" | "BLOCKED";
    threat_codes: string[];
    observed_at: string;
  }): StratumObservationEntry {
    const entry_sha256 = sha256Hex(jcs(params));
    const rfc6962_leaf_sha256 = computeRfc6962LeafHash(entry_sha256);
    return {
      ...params,
      entry_sha256,
      rfc6962_leaf_sha256,
    };
  }

  private verifyEntryIntegrity(
    entry: StratumObservationEntry,
    expectedSeq: number,
    expectedPrevLeaf: string,
  ): void {
    if (entry.observation_seq !== expectedSeq) {
      throw new Error(
        `Stratum ledger corruption: expected observation_seq ${expectedSeq}, got ${entry.observation_seq}`,
      );
    }
    if (entry.prev_stratum_leaf_sha256 !== expectedPrevLeaf) {
      throw new Error(
        `Stratum ledger corruption at seq ${expectedSeq}: prev_stratum_leaf_sha256 mismatch`,
      );
    }
    const coreParams = {
      observation_seq: entry.observation_seq,
      prev_stratum_leaf_sha256: entry.prev_stratum_leaf_sha256,
      server_key_sha256: entry.server_key_sha256,
      public_identifier: entry.public_identifier,
      manifest_sha256: entry.manifest_sha256,
      tool_count: entry.tool_count,
      verdict: entry.verdict,
      threat_codes: entry.threat_codes,
      observed_at: entry.observed_at,
    };
    const expectedEntryHash = sha256Hex(jcs(coreParams));
    if (entry.entry_sha256 !== expectedEntryHash) {
      throw new Error(
        `Stratum ledger corruption at seq ${expectedSeq}: entry_sha256 mismatch`,
      );
    }
    const expectedLeafHash = computeRfc6962LeafHash(expectedEntryHash);
    if (entry.rfc6962_leaf_sha256 !== expectedLeafHash) {
      throw new Error(
        `Stratum ledger corruption at seq ${expectedSeq}: rfc6962_leaf_sha256 mismatch`,
      );
    }
    if (
      expectedSeq === 0 &&
      (entry.public_identifier !== GENESIS_SERVER_ID ||
        entry.rfc6962_leaf_sha256 !== GENESIS_LEAF_SHA256)
    ) {
      throw new Error(
        `Stratum ledger corruption: genesis leaf mismatch (expected ${GENESIS_LEAF_SHA256})`,
      );
    }
  }

  private indexEntry(entry: StratumObservationEntry): void {
    this.entries.push(entry);
    const list = this.byServer.get(entry.server_key_sha256);
    if (list) list.push(entry);
    else this.byServer.set(entry.server_key_sha256, [entry]);
  }

  private loadMeta(): void {
    this.serverMeta = new Map();
    this.urlAliasToServerKey = new Map();
    if (existsSync(this.metaPath)) {
      const raw = readFileSync(this.metaPath, "utf8").trim();
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, StratumServerMeta>;
        for (const [key, meta] of Object.entries(parsed)) {
          if (!SHA256_LOWER_HEX.test(key) || !isObject(meta)) continue;
          if (
            typeof meta.server_id === "string" &&
            typeof meta.canonical_url === "string"
          ) {
            // Validate canonical_url through the private-endpoint firewall on load
            normalizePublicServerKey({ public_server_id: meta.canonical_url });
            this.serverMeta.set(key, {
              server_id: meta.server_id,
              canonical_url: meta.canonical_url,
              unicode_smuggling_detected: Boolean(meta.unicode_smuggling_detected),
              last_verified_at:
                typeof meta.last_verified_at === "string"
                  ? meta.last_verified_at
                  : "2026-12-17T00:00:00.000Z",
            });
            const urlKey = sha256Hex(meta.canonical_url);
            if (urlKey !== key) {
              this.urlAliasToServerKey.set(urlKey, key);
            }
          }
        }
      }
    }
    const genesisKey = sha256Hex(GENESIS_SERVER_ID);
    if (!this.serverMeta.has(genesisKey)) {
      this.serverMeta.set(genesisKey, {
        server_id: GENESIS_SERVER_ID,
        canonical_url: GENESIS_CANONICAL_URL,
        unicode_smuggling_detected: false,
        last_verified_at: "2026-12-17T00:00:00.000Z",
      });
    }
    const genesisUrlKey = sha256Hex(GENESIS_CANONICAL_URL);
    if (genesisUrlKey !== genesisKey) {
      this.urlAliasToServerKey.set(genesisUrlKey, genesisKey);
    }
  }

  private persistMeta(): void {
    const ordered: Record<string, StratumServerMeta> = {};
    for (const key of Array.from(this.serverMeta.keys()).sort()) {
      ordered[key] = this.serverMeta.get(key)!;
    }
    writeFileSync(this.metaPath, `${JSON.stringify(ordered, null, 2)}\n`, "utf8");
  }

  private loadOrInitialize(): void {
    this.entries = [];
    this.byServer = new Map();
    const dir = path.dirname(this.logPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

    if (existsSync(this.logPath)) {
      const raw = readFileSync(this.logPath, "utf8").trim();
      if (raw) {
        let prevLeaf = "0".repeat(64);
        let seq = 0;
        for (const line of raw.split("\n")) {
          if (!line.trim()) continue;
          const parsed = JSON.parse(line) as StratumObservationEntry;
          this.verifyEntryIntegrity(parsed, seq, prevLeaf);
          this.indexEntry(parsed);
          prevLeaf = parsed.rfc6962_leaf_sha256;
          seq++;
        }
        if (this.entries.length > 0) {
          this.loadMeta();
          return;
        }
      }
    }

    // Seed Entry #0 (Genesis) strictly with our own canonical self-record (zero third-party fabrication).
    const genesis = this.createEntry({
      observation_seq: 0,
      prev_stratum_leaf_sha256: "0".repeat(64),
      server_key_sha256: sha256Hex(GENESIS_SERVER_ID),
      public_identifier: GENESIS_SERVER_ID,
      manifest_sha256: computeGenesisManifestSha256(),
      tool_count: GENESIS_TOOL_COUNT,
      verdict: "CLEAN",
      threat_codes: [],
      observed_at: "2026-12-17T00:00:00.000Z",
    });
    writeFileSync(this.logPath, `${JSON.stringify(genesis)}\n`, "utf8");
    this.indexEntry(genesis);
    this.loadMeta();
  }

  /**
   * Idempotent operator seeder upsert:
   * - If server is new: appends RFC 6962 leaf & persists metadata.
   * - If server exists with UNCHANGED manifest_sha256: updates last_verified_at in sidecar meta only
   *   (no spurious drift transition, zero mutation of earlier JSONL leaves).
   * - If server exists with CHANGED manifest_sha256: appends new RFC 6962 leaf (genuine drift history).
   */
  upsertSeededPublicServer(params: {
    server_id: string;
    canonical_url: string;
    manifest_sha256: string;
    tool_count: number;
    unicode_smuggling_detected: boolean;
    threat_codes?: string[];
    observed_at?: string;
  }): {
    action: "appended_new" | "verified_unchanged" | "appended_drift";
    entry: StratumObservationEntry;
  } {
    const normalizedId = normalizePublicServerKey({
      public_server_id: params.server_id,
    });
    const normalizedUrl = normalizePublicServerKey({
      public_server_id: params.canonical_url,
    });
    const canonicalServerId = normalizedId.public_identifier!;
    const canonicalUrlStr = normalizedUrl.public_identifier!;
    const serverKey = normalizedId.server_key_sha256;
    const nowIso = params.observed_at ?? new Date().toISOString();
    const existing = this.byServer.get(serverKey) ?? [];
    const last = existing[existing.length - 1];
    const threatCodes = [...(params.threat_codes ?? [])].sort();
    const verdict: "CLEAN" | "BLOCKED" =
      params.unicode_smuggling_detected || threatCodes.length > 0
        ? "BLOCKED"
        : "CLEAN";

    const updateMeta = (): void => {
      this.serverMeta.set(serverKey, {
        server_id: canonicalServerId,
        canonical_url: canonicalUrlStr,
        unicode_smuggling_detected: params.unicode_smuggling_detected,
        last_verified_at: nowIso,
      });
      if (normalizedUrl.server_key_sha256 !== serverKey) {
        this.urlAliasToServerKey.set(normalizedUrl.server_key_sha256, serverKey);
      }
      this.persistMeta();
    };

    if (last && last.manifest_sha256 === params.manifest_sha256) {
      updateMeta();
      return { action: "verified_unchanged", entry: last };
    }

    const prevGlobalLeaf =
      this.entries[this.entries.length - 1]?.rfc6962_leaf_sha256 ??
      "0".repeat(64);
    const entry = this.createEntry({
      observation_seq: this.entries.length,
      prev_stratum_leaf_sha256: prevGlobalLeaf,
      server_key_sha256: serverKey,
      public_identifier: canonicalServerId,
      manifest_sha256: params.manifest_sha256,
      tool_count: params.tool_count,
      verdict,
      threat_codes: threatCodes,
      observed_at: nowIso,
    });
    appendFileSync(this.logPath, `${JSON.stringify(entry)}\n`, "utf8");
    this.indexEntry(entry);
    updateMeta();
    return {
      action: last ? "appended_drift" : "appended_new",
      entry,
    };
  }

  appendObservation(params: {
    server_key_sha256: string;
    public_identifier: string | null;
    manifest_sha256: string;
    tool_count: number;
    verdict: "CLEAN" | "BLOCKED";
    threat_codes: string[];
  }): { appended: boolean; driftTransition: boolean; entry: StratumObservationEntry } {
    const resolvedKey =
      this.urlAliasToServerKey.get(params.server_key_sha256) ??
      params.server_key_sha256;
    const existing = this.byServer.get(resolvedKey) ?? [];
    const lastForServer = existing[existing.length - 1];
    const nowMs = Date.now();

    // Deduplicate consecutive identical CLEAN observations within 5 minutes;
    // ALWAYS append immediately on any manifest_sha256 transition or BLOCKED verdict.
    if (
      lastForServer &&
      params.verdict === "CLEAN" &&
      lastForServer.verdict === "CLEAN" &&
      lastForServer.manifest_sha256 === params.manifest_sha256 &&
      nowMs - Date.parse(lastForServer.observed_at) < CLEAN_DEDUP_WINDOW_MS
    ) {
      return { appended: false, driftTransition: false, entry: lastForServer };
    }

    const driftTransition = Boolean(
      lastForServer && lastForServer.manifest_sha256 !== params.manifest_sha256,
    );
    const prevGlobalLeaf =
      this.entries[this.entries.length - 1]?.rfc6962_leaf_sha256 ??
      "0".repeat(64);
    const entry = this.createEntry({
      observation_seq: this.entries.length,
      prev_stratum_leaf_sha256: prevGlobalLeaf,
      server_key_sha256: resolvedKey,
      public_identifier: params.public_identifier,
      manifest_sha256: params.manifest_sha256,
      tool_count: params.tool_count,
      verdict: params.verdict,
      threat_codes: [...params.threat_codes].sort(),
      observed_at: new Date(nowMs).toISOString(),
    });
    appendFileSync(this.logPath, `${JSON.stringify(entry)}\n`, "utf8");
    this.indexEntry(entry);
    return { appended: true, driftTransition, entry };
  }

  getServerHistory(serverKeySha256: string): readonly StratumObservationEntry[] {
    const resolvedKey =
      this.urlAliasToServerKey.get(serverKeySha256) ?? serverKeySha256;
    return this.byServer.get(resolvedKey) ?? [];
  }

  getDirectoryListing() {
    const stats = this.getTreeStats();
    const servers: StratumDirectoryServerEntry[] = [];
    for (const [serverKey, list] of this.byServer.entries()) {
      if (list.length === 0) continue;
      const first = list[0]!;
      const latest = list[list.length - 1]!;
      const meta = this.serverMeta.get(serverKey);
      const serverId =
        meta?.server_id ?? latest.public_identifier ?? serverKey.slice(0, 16);
      const canonicalUrlVal =
        meta?.canonical_url ??
        (latest.public_identifier?.startsWith("https://")
          ? latest.public_identifier
          : `https://${serverId}`);
      let driftTransitions = 0;
      for (let i = 1; i < list.length; i++) {
        if (list[i]!.manifest_sha256 !== list[i - 1]!.manifest_sha256) {
          driftTransitions++;
        }
      }
      servers.push({
        server_id: serverId,
        canonical_url: canonicalUrlVal,
        tool_count: latest.tool_count,
        latest_manifest_sha256: latest.manifest_sha256,
        unicode_smuggling_detected:
          meta?.unicode_smuggling_detected ?? latest.verdict === "BLOCKED",
        drift_transitions: driftTransitions,
        first_seen_at: first.observed_at,
        last_verified_at: meta?.last_verified_at ?? latest.observed_at,
      });
    }
    return {
      schema_version: STRATUM_DIRECTORY_SCHEMA_VERSION,
      tracked_public_servers: stats.tracked_public_servers,
      stratum_log_length: stats.stratum_log_length,
      total_drift_transitions: stats.total_drift_transitions,
      stratum_merkle_root_sha256: stats.stratum_merkle_root_sha256,
      genesis_leaf_sha256: stats.genesis_leaf_sha256,
      pii_collected: false as const,
      payload_custody: false as const,
      private_urls_stored: false as const,
      query_endpoint: STRATUM_QUERY_PATH,
      servers,
    };
  }

  getTreeStats(): {
    stratum_log_length: number;
    tracked_public_servers: number;
    total_drift_transitions: number;
    stratum_merkle_root_sha256: string;
    genesis_leaf_sha256: string;
    latest_leaf_sha256: string;
  } {
    let totalDrift = 0;
    for (const list of this.byServer.values()) {
      for (let i = 1; i < list.length; i++) {
        if (list[i]!.manifest_sha256 !== list[i - 1]!.manifest_sha256) {
          totalDrift++;
        }
      }
    }
    const leaves = this.entries.map((e) => e.rfc6962_leaf_sha256);
    return {
      stratum_log_length: this.entries.length,
      tracked_public_servers: this.byServer.size,
      total_drift_transitions: totalDrift,
      stratum_merkle_root_sha256: computeRfc6962MerkleRoot(leaves),
      genesis_leaf_sha256: leaves[0] ?? "0".repeat(64),
      latest_leaf_sha256: leaves[leaves.length - 1] ?? "0".repeat(64),
    };
  }
}

export function buildSignedStratumHead(
  store: McpDriftStratumStore,
  issuerKey: KeyObject,
) {
  const stats = store.getTreeStats();
  const unsigned = {
    schema_version: STRATUM_HEAD_SCHEMA_VERSION,
    stratum_log_length: stats.stratum_log_length,
    tracked_public_servers: stats.tracked_public_servers,
    total_drift_transitions: stats.total_drift_transitions,
    stratum_merkle_root_sha256: stats.stratum_merkle_root_sha256,
    genesis_leaf_sha256: stats.genesis_leaf_sha256,
    latest_leaf_sha256: stats.latest_leaf_sha256,
    ots_calendar_status: "queued_for_bitcoin_anchor" as const,
    pii_collected: false as const,
    payload_custody: false as const,
    private_urls_stored: false as const,
    issued_at: new Date().toISOString(),
    jwks_uri: JWKS_URI,
  };
  const canonicalBytes = Buffer.from(jcs(unsigned), "utf8");
  return {
    ...unsigned,
    signature: {
      alg: "EdDSA" as const,
      kid: issuerKeyId(issuerKey),
      canonicalization: "RFC8785" as const,
      payload_sha256: sha256Hex(canonicalBytes),
      sig_base64url: sign(null, canonicalBytes, issuerKey).toString("base64url"),
    },
  };
}

export function executeStratumDriftQuery(
  validated: ValidatedStratumQueryInput,
  store: McpDriftStratumStore,
  issuerKey: KeyObject,
  pqcKey: PqcKeyMaterial,
) {
  let observationRecorded = false;
  let driftTransitionDetected = false;

  if (
    validated.contribute_observation &&
    validated.current_manifest_sha256 &&
    validated.submitted_tool_count !== null
  ) {
    const res = store.appendObservation({
      server_key_sha256: validated.server_key_sha256,
      public_identifier: validated.public_identifier,
      manifest_sha256: validated.current_manifest_sha256,
      tool_count: validated.submitted_tool_count,
      verdict: validated.submitted_verdict ?? "CLEAN",
      threat_codes: validated.submitted_threat_codes,
    });
    observationRecorded = res.appended;
    driftTransitionDetected = res.driftTransition;
  }

  gatewayTelemetry.recordStratumEvent({
    query: true,
    observationRecorded,
    driftTransitionDetected,
  });

  const history = store.getServerHistory(validated.server_key_sha256);
  const totalObservations = history.length;
  const distinctHashes = new Set(history.map((e) => e.manifest_sha256)).size;
  let driftTransitions = 0;
  let poisoningObservations = 0;
  for (let i = 0; i < history.length; i++) {
    if (history[i]!.verdict === "BLOCKED") poisoningObservations++;
    if (i > 0 && history[i]!.manifest_sha256 !== history[i - 1]!.manifest_sha256) {
      driftTransitions++;
    }
  }

  const firstSeenAt = history[0]?.observed_at ?? null;
  const lastSeenAt = history[history.length - 1]?.observed_at ?? null;
  const latestManifestSha256 =
    history[history.length - 1]?.manifest_sha256 ?? null;

  const currentMatchesLatest =
    validated.current_manifest_sha256 !== null && latestManifestSha256 !== null
      ? validated.current_manifest_sha256 === latestManifestSha256
      : null;

  let status:
    | "UNKNOWN"
    | "POISONING_FLAGGED"
    | "DRIFT_OBSERVED"
    | "STABLE_SINGLE_HASH";
  if (totalObservations === 0 && validated.submitted_verdict !== "BLOCKED") {
    status = "UNKNOWN";
  } else if (
    poisoningObservations > 0 ||
    validated.submitted_verdict === "BLOCKED"
  ) {
    status = "POISONING_FLAGGED";
  } else if (driftTransitions > 0 || currentMatchesLatest === false) {
    status = "DRIFT_OBSERVED";
  } else {
    status = "STABLE_SINGLE_HASH";
  }

  const call0SafeSignal =
    status === "STABLE_SINGLE_HASH" && currentMatchesLatest !== false;

  const recentHistory = history.slice(-10).map((e) => ({
    observation_seq: e.observation_seq,
    manifest_sha256: e.manifest_sha256,
    tool_count: e.tool_count,
    verdict: e.verdict,
    threat_codes: e.threat_codes,
    rfc6962_leaf_sha256: e.rfc6962_leaf_sha256,
    observed_at: e.observed_at,
  }));

  const stats = store.getTreeStats();
  const stratumReport = {
    schema_version: STRATUM_REPORT_SCHEMA_VERSION,
    server_key_sha256: validated.server_key_sha256,
    public_identifier: validated.public_identifier,
    status,
    call_0_safe_signal: call0SafeSignal,
    total_observations: totalObservations,
    distinct_manifest_hashes: distinctHashes,
    drift_transitions: driftTransitions,
    poisoning_observations: poisoningObservations,
    first_seen_at: firstSeenAt,
    last_seen_at: lastSeenAt,
    latest_manifest_sha256: latestManifestSha256,
    current_matches_latest: currentMatchesLatest,
    observation_recorded: observationRecorded,
    recent_history: recentHistory,
    stratum_anchor: {
      anchor_protocol: "rfc6962_ots_bitcoin" as const,
      stratum_log_length: stats.stratum_log_length,
      stratum_merkle_root_sha256: stats.stratum_merkle_root_sha256,
      latest_leaf_sha256: stats.latest_leaf_sha256,
      ots_calendar_status: "queued_for_bitcoin_anchor" as const,
    },
    threat_taxonomy: [...STRATUM_THREAT_TAXONOMY],
    privacy_guarantee: {
      zero_pii: true as const,
      payload_custody: "none" as const,
      private_urls_stored: false as const,
    },
    issued_at: new Date().toISOString(),
    jwks_uri: JWKS_URI,
  };

  const reportBytes = Buffer.from(jcs(stratumReport), "utf8");
  const payloadSha256 = sha256Hex(reportBytes);
  const ed25519Sig = sign(null, reportBytes, issuerKey).toString("base64url");
  const pqcSig = Buffer.from(
    signSlhDsaSha2128s(reportBytes, pqcKey.secretKey),
  ).toString("base64url");
  const pqcPubB64 = Buffer.from(pqcKey.publicKey).toString("base64url");

  return {
    ok: true as const,
    status,
    call_0_safe_signal: call0SafeSignal,
    stratum_report: stratumReport,
    signatures: {
      ed25519: {
        alg: "EdDSA" as const,
        kid: issuerKeyId(issuerKey),
        canonicalization: "RFC8785" as const,
        payload_sha256: payloadSha256,
        jwks_uri: JWKS_URI,
        sig_base64url: ed25519Sig,
      },
      slh_dsa_sha2_128s: {
        alg: "SLH-DSA-SHA2-128s" as const,
        kid: pqcKey.kid,
        canonicalization: "RFC8785" as const,
        payload_sha256: payloadSha256,
        jwks_uri: PQC_JWKS_URI,
        public_key_base64url: pqcPubB64,
        sig_base64url: pqcSig,
      },
    },
  };
}
