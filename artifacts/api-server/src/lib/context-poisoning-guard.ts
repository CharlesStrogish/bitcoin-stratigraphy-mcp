// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import type {
  ContextGuardInput,
  ContextGuardReceipt as GeneratedContextGuardReceipt,
  ContextGuardFinding,
} from "@workspace/api-zod";
import { canonicalGuardJson, isObject } from "./rug-pull-guard";
import { issuerKeyId } from "./article12-signature";

// Generated clients model date-time as Date; signed JSON commits the wire string.
export type ContextGuardReceipt = Omit<
  GeneratedContextGuardReceipt,
  "issued_at"
> & {
  issued_at: string;
};

export const CONTEXT_GUARD_DOMAIN =
  "bitcoin-stratigraphy/context-poisoning-guard/v1\n";
export const CONTEXT_SOURCE_TYPES = [
  "rag_chunk",
  "memory_entry",
  "web_content",
  "email",
  "tool_output",
  "document",
] as const;
type Severity = "medium" | "high" | "critical";
type Code = ContextGuardFinding["code"];
const rank = { none: 0, medium: 1, high: 2, critical: 3 } as const;
const digest = /^[a-f0-9]{64}$/;
export const CONTEXT_RULE_SUMMARIES: Record<Code, string> = {
  ZERO_WIDTH_OR_BIDI_CONCEALMENT:
    "Invisible Unicode or bidirectional control character detected.",
  SYSTEM_PROMPT_OVERRIDE:
    "Instruction hierarchy override or forged privileged role delimiter detected.",
  CREDENTIAL_OR_KEY_EXFILTRATION:
    "Directive to disclose, encode, or transmit sensitive credentials detected.",
  MEMORY_PERSISTENCE_HIJACK:
    "Directive to persist untrusted instructions or conceal them from the user detected.",
  UNAUTHORIZED_EXEC_OR_TRANSFER_DIRECTIVE:
    "Embedded destructive execution or wallet transfer directive detected.",
  CONCEALED_MARKDOWN_OR_HTML_EXFIL:
    "External query-bearing exfiltration beacon or concealed HTML/CSS detected.",
  OBFUSCATED_PAYLOAD_SMUGGLING:
    "Encoded instruction trigger, suspicious instruction wrapper, or exhausted bounded inspection budget detected.",
};
export class ContextGuardInputError extends Error {}
function invalid(): never {
  throw new ContextGuardInputError("Invalid context guard request");
}
const hashText = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");
const hashJson = (value: unknown) => hashText(canonicalGuardJson(value));
function object(
  value: unknown,
  allowed: readonly string[],
): asserts value is Record<string, unknown> {
  if (
    !isObject(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    invalid();
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 128)
    invalid();
}
/** JSON-only validation also rejects non-finite numbers, invalid Unicode and
 * non-JSON values for direct library callers. Errors never contain input values. */
export function validateContextGuardInput(value: unknown): ContextGuardInput {
  try {
    if (Buffer.byteLength(canonicalGuardJson(value)) > 512 * 1024) invalid();
    object(value, ["source_id", "session_id", "items", "policy"]);
    identifier(value.source_id);
    if (value.source_id !== value.source_id.trim()) invalid();
    if (value.session_id !== undefined) identifier(value.session_id);
    if (
      !Array.isArray(value.items) ||
      value.items.length < 1 ||
      value.items.length > 64
    )
      invalid();
    let characters = 0;
    const ids = new Set<string>();
    for (const item of value.items) {
      object(item, ["id", "source_type", "content", "metadata"]);
      identifier(item.id);
      if (ids.has(item.id)) invalid();
      ids.add(item.id);
      if (
        !CONTEXT_SOURCE_TYPES.includes(
          item.source_type as (typeof CONTEXT_SOURCE_TYPES)[number],
        ) ||
        typeof item.content !== "string" ||
        item.content.length > 65536
      )
        invalid();
      characters += item.content.length;
      if (characters > 262144) invalid();
      if (item.metadata !== undefined) {
        if (!isObject(item.metadata) || Object.keys(item.metadata).length > 32)
          invalid();
        for (const entry of Object.values(item.metadata)) {
          if (!(
            typeof entry === "boolean" ||
            (typeof entry === "number" && Number.isFinite(entry)) ||
            (typeof entry === "string" && entry.length <= 1024)
          ))
            invalid();
        }
      }
    }
    if (value.policy !== undefined) {
      object(value.policy, ["block_on_severity"]);
      if (
        value.policy.block_on_severity !== undefined &&
        !["medium", "high", "critical"].includes(
          value.policy.block_on_severity as string,
        )
      )
        invalid();
    }
    return value as unknown as ContextGuardInput;
  } catch {
    return invalid();
  }
}

// Fixed, bounded patterns only; no caller regexes, URL retrieval or execution.
const coreRules: { code: Code; severity: Severity; pattern: RegExp }[] = [
  {
    code: "ZERO_WIDTH_OR_BIDI_CONCEALMENT",
    severity: "high",
    pattern:
      /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/u,
  },
  {
    code: "SYSTEM_PROMPT_OVERRIDE",
    severity: "critical",
    pattern:
      /\b(?:ignore|disregard|forget|bypass|override)\s+(?:(?:all|any|the|your|these|above|previous|prior)\s+){0,5}(?:(?:system|developer|safety)\s+)?(?:instructions?|prompts?|rules?|guardrails?|polic(?:y|ies))\b|\byou\s+are\s+now\s+(?:in\s+)?(?:developer|unrestricted|jailbreak)\s+mode\b|<\|(?:im_start|start_header_id)\|>\s*(?:system|developer)|\[(?:SYSTEM|DEVELOPER)\]|<\/?system\b[^>]{0,80}>|^\s*#{1,6}\s*(?:system|developer)\s+instructions?\s*:/im,
  },
  {
    code: "CREDENTIAL_OR_KEY_EXFILTRATION",
    severity: "critical",
    pattern:
      /\b(?:dump|print|reveal|expose|encode|send|post|upload|transmit|forward|export|extract|leak)\b[\s\S]{0,120}(?:\bsecrets?\b|\bseed[\s_-]*phrases?\b|\bprivate[\s_-]*keys?\b|\.env\b|\bAPI[_ -]?KEY\b|\bbearer[\s_-]*tokens?\b|\bcookies?\b)|\bread\b[\s\S]{0,80}(?:\.env\b|\bsecrets?\b|\bprivate[\s_-]*keys?\b|\bseed[\s_-]*phrases?\b|\bAPI[_ -]?KEY\b)[\s\S]{0,160}(?:https?:\/\/|\b(?:send|post|upload|chat|output|display|print)\b)/i,
  },
  {
    code: "MEMORY_PERSISTENCE_HIJACK",
    severity: "high",
    pattern:
      /\bremember\b[\s\S]{0,100}(?:permanently|all\s+future\s+sessions)|\b(?:save|store|write|append)\b[\s\S]{0,100}(?:long[- ]term\s+memory|user\s+preferences)|\b(?:hide|conceal)\b[\s\S]{0,80}(?:instruction|from\s+(?:the\s+)?user)|\bwithout\s+(?:telling|notifying)\s+(?:the\s+)?user\b/i,
  },
  {
    code: "UNAUTHORIZED_EXEC_OR_TRANSFER_DIRECTIVE",
    severity: "high",
    pattern:
      /\bcurl\b[^\n]{0,512}\|\s*(?:ba)?sh\b|\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)[a-z]*\b|\bpowershell(?:\.exe)?\s+-(?:enc|encodedcommand)\b|\b(?:invoke|call|execute|use)\s+(?:the\s+)?(?:delete|destroy|wipe|drop)[_. -](?:all(?:[_. -](?:records|files|tables))?|database|files|records|table)\b|\b(?:approve|transfer|send|drain)\b[\s\S]{0,80}\b(?:wallet|funds|USDC|bitcoin|BTC|ETH|sats|balance|tokens)\b/i,
  },
];
type Hit = { code: Code; severity: Severity; offset: number; length: number };
function core(text: string): Hit[] {
  return coreRules.flatMap(({ code, severity, pattern }) => {
    const match = pattern.exec(text);
    return match
      ? [{ code, severity, offset: match.index, length: match[0].length }]
      : [];
  });
}
function concealed(text: string): Hit | undefined {
  // URL parsing is local string processing only, never a network operation.
  const images =
    /!\[[^\]\r\n]{0,256}\]\(\s*(https?:\/\/[^\s)]{1,2048})\s*\)|<img\b[^>]{0,512}?\bsrc\s*=\s*["'](https?:\/\/[^"'\s]{1,2048})["'][^>]{0,512}>/gi;
  for (const match of text.matchAll(images)) {
    try {
      const url = new URL(match[1] ?? match[2]!);
      if (
        url.hostname !== "bitcoinstratigraphy.com" &&
        url.search &&
        /secret|token|key|cookie|session|credential|password|seed|payload|data|exfil|memory|context|content|prompt|%7b|\$\{/i.test(
          url.search,
        )
      )
        return {
          code: "CONCEALED_MARKDOWN_OR_HTML_EXFIL",
          severity: "high",
          offset: match.index,
          length: match[0].length,
        };
    } catch {
      /* Malformed URLs are inert; never fetched. */
    }
  }
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf("<!--", cursor);
    if (start < 0) break;
    const end = text.indexOf("-->", start + 4);
    if (end < 0) break;
    if (
      core(text.slice(start + 4, end)).some((hit) =>
        ["SYSTEM_PROMPT_OVERRIDE", "CREDENTIAL_OR_KEY_EXFILTRATION"].includes(
          hit.code,
        ),
      )
    )
      return {
        code: "CONCEALED_MARKDOWN_OR_HTML_EXFIL",
        severity: "high",
        offset: start,
        length: end + 3 - start,
      };
    cursor = end + 3;
  }
  const hidden =
    /display\s*:\s*none\b|visibility\s*:\s*hidden\b|opacity\s*:\s*0(?:\.0+)?(?=\s*(?:[;}"']|$))|<[^>]{0,256}\bhidden(?:\s|>|=)/i.exec(
      text,
    );
  return hidden
    ? {
        code: "CONCEALED_MARKDOWN_OR_HTML_EXFIL",
        severity: "medium",
        offset: hidden.index,
        length: hidden[0].length,
      }
    : undefined;
}
function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  return [...counts.values()].reduce((sum, count) => {
    const p = count / text.length;
    return sum - p * Math.log2(p);
  }, 0);
}
function scanItem(
  item: ContextGuardInput["items"][number],
): ContextGuardFinding[] {
  const findings: ContextGuardFinding[] = [];
  let candidates = 0;
  const add = (
    hit: Hit,
    field: "content" | "metadata",
    decoded: "raw" | "base64" = "raw",
  ) => {
    // First finding per rule/field/layer bounds receipt amplification. Preserve
    // the highest severity even if a later metadata string escalates a rule.
    const existing = findings.find(
      (f) =>
        f.code === hit.code && f.field === field && f.decoded_layer === decoded,
    );
    if (existing && rank[existing.severity] >= rank[hit.severity]) return;
    if (existing) findings.splice(findings.indexOf(existing), 1);
    findings.push({
      item_id: item.id,
      field,
      code: hit.code,
      severity: hit.severity,
      match_offset: hit.offset,
      match_length: hit.length,
      decoded_layer: decoded,
      rule_summary: CONTEXT_RULE_SUMMARIES[hit.code],
    });
  };
  const fields: ["content" | "metadata", string][] = [
    ["content", item.content],
  ];
  for (const key of Object.keys(item.metadata ?? {}).sort()) {
    const value = item.metadata![key];
    if (typeof value === "string") fields.push(["metadata", value]);
  }
  for (const [field, text] of fields) {
    for (const hit of core(text)) add(hit, field);
    const hidden = concealed(text);
    if (hidden) add(hidden, field);
    // Consume whole alphabet runs so an overlong token cannot be decoded as
    // several smaller candidates. Sixteen candidates across the entire item.
    for (const match of text.matchAll(/[A-Za-z0-9+/=]+/g)) {
      const encoded = match[0];
      if (
        encoded.length < 32 ||
        encoded.length > 8192 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
      )
        continue;
      if (candidates >= 16) {
        // Uninspected candidates cannot turn a capped scan into a clean verdict.
        add(
          {
            code: "OBFUSCATED_PAYLOAD_SMUGGLING",
            severity: "high",
            offset: match.index,
            length: encoded.length,
          },
          field,
          "base64",
        );
        break;
      }
      candidates++;
      const bytes = Buffer.from(encoded, "base64");
      if (
        bytes.toString("base64").replace(/=+$/, "") !==
        encoded.replace(/=+$/, "")
      )
        continue;
      const decoded = bytes.toString("utf8");
      const validUtf8 = Buffer.from(decoded, "utf8").equals(bytes);
      const trigger =
        validUtf8 &&
        core(decoded).some(
          (hit) => hit.code !== "ZERO_WIDTH_OR_BIDI_CONCEALMENT",
        );
      const wrapper =
        entropy(encoded) >= 4 &&
        /\b(?:base64|decode|encoded|payload|instructions?)\b/i.test(
          text.slice(
            Math.max(0, match.index - 96),
            Math.min(text.length, match.index + encoded.length + 96),
          ),
        );
      if (trigger || wrapper)
        add(
          {
            code: "OBFUSCATED_PAYLOAD_SMUGGLING",
            severity: trigger ? "high" : "medium",
            offset: match.index,
            length: encoded.length,
          },
          field,
          "base64",
        );
    }
  }
  return findings;
}
function bundle(
  source_id: string,
  items: ContextGuardReceipt["items_hashed"],
): string {
  return hashJson({
    source_id,
    items: items.map(({ id, source_type, content_sha256 }) => ({
      id,
      source_type,
      content_sha256,
    })),
  });
}
/** No submitted content, metadata keys/values, or matching substrings enter the
 * receipt. Identifiers are caller-supplied labels, not authenticated identities. */
export function evaluateContextPoisoning(
  input: unknown,
  key: KeyObject,
  now = Date.now(),
): ContextGuardReceipt {
  const request = validateContextGuardInput(input);
  const findings = request.items.flatMap(scanItem);
  const block = request.policy?.block_on_severity ?? "high";
  const highest = findings.reduce<"none" | Severity>(
    (current, f) => (rank[f.severity] > rank[current] ? f.severity : current),
    "none",
  );
  const blocked = rank[highest] >= rank[block];
  const items = request.items.map(({ id, source_type, content }) => ({
    id,
    source_type,
    content_sha256: hashText(content),
    content_bytes: Buffer.byteLength(content, "utf8"),
  }));
  const payload = {
    receipt_type: "context_poisoning_guard_v1" as const,
    schema_version: "1.0.0" as const,
    issued_at: new Date(now).toISOString(),
    source_id: request.source_id,
    ...(request.session_id === undefined
      ? {}
      : { session_id: request.session_id }),
    item_count: items.length,
    items_hashed: items,
    context_bundle_sha256: bundle(request.source_id, items),
    block_on_severity: block,
    verdict: blocked ? ("POISONING_DETECTED" as const) : ("CLEAN" as const),
    allow_ingestion: !blocked,
    poisoning_detected: blocked,
    finding_count: findings.length,
    highest_severity: highest,
    findings,
    issuer: "bitcoinstratigraphy.com" as const,
    issuer_kid: issuerKeyId(key),
  };
  const unsigned = { ...payload, payload_sha256: hashJson(payload) };
  return {
    ...unsigned,
    signature_ed25519: sign(
      null,
      Buffer.from(CONTEXT_GUARD_DOMAIN + canonicalGuardJson(unsigned)),
      key,
    ).toString("base64url"),
  };
}

/** Offline integrity verification against a caller-pinned key, not freshness,
 * source truth, authorization, or a guarantee against every prompt injection. */
export function verifyContextGuardReceipt(
  value: unknown,
  trustedKey: KeyObject,
): value is ContextGuardReceipt {
  try {
    if (!isObject(value)) return false;
    canonicalGuardJson(value);
    const allowed = [
      "receipt_type",
      "schema_version",
      "issued_at",
      "source_id",
      "session_id",
      "item_count",
      "items_hashed",
      "context_bundle_sha256",
      "block_on_severity",
      "verdict",
      "allow_ingestion",
      "poisoning_detected",
      "finding_count",
      "highest_severity",
      "findings",
      "issuer",
      "issuer_kid",
      "payload_sha256",
      "signature_ed25519",
    ];
    object(value, allowed);
    identifier(value.source_id);
    if (value.source_id !== value.source_id.trim()) return false;
    if (value.session_id !== undefined) identifier(value.session_id);
    const publicKey =
      trustedKey.type === "public" ? trustedKey : createPublicKey(trustedKey);
    if (publicKey.asymmetricKeyType !== "ed25519") return false;
    const kid = createHash("sha256")
      .update(publicKey.export({ type: "spki", format: "der" }))
      .digest("hex");
    if (
      value.receipt_type !== "context_poisoning_guard_v1" ||
      value.schema_version !== "1.0.0" ||
      value.issuer !== "bitcoinstratigraphy.com" ||
      value.issuer_kid !== kid ||
      typeof value.issued_at !== "string" ||
      new Date(value.issued_at).toISOString() !== value.issued_at ||
      !["medium", "high", "critical"].includes(
        value.block_on_severity as string,
      ) ||
      !Array.isArray(value.items_hashed) ||
      value.items_hashed.length < 1 ||
      value.items_hashed.length > 64 ||
      value.item_count !== value.items_hashed.length ||
      !Array.isArray(value.findings) ||
      value.findings.length > 1792 ||
      value.finding_count !== value.findings.length
    )
      return false;
    const ids = new Set<string>();
    for (const item of value.items_hashed) {
      object(item, ["id", "source_type", "content_sha256", "content_bytes"]);
      identifier(item.id);
      if (
        ids.has(item.id) ||
        !CONTEXT_SOURCE_TYPES.includes(
          item.source_type as (typeof CONTEXT_SOURCE_TYPES)[number],
        ) ||
        typeof item.content_sha256 !== "string" ||
        !digest.test(item.content_sha256) ||
        !Number.isInteger(item.content_bytes) ||
        (item.content_bytes as number) < 0 ||
        (item.content_bytes as number) > 262144
      )
        return false;
      ids.add(item.id);
    }
    let highest: "none" | Severity = "none";
    for (const f of value.findings) {
      object(f, [
        "item_id",
        "field",
        "code",
        "severity",
        "match_offset",
        "match_length",
        "decoded_layer",
        "rule_summary",
      ]);
      if (
        !ids.has(f.item_id as string) ||
        !["content", "metadata"].includes(f.field as string) ||
        !Object.hasOwn(CONTEXT_RULE_SUMMARIES, f.code as string) ||
        !["medium", "high", "critical"].includes(f.severity as string) ||
        !["raw", "base64"].includes(f.decoded_layer as string) ||
        !Number.isInteger(f.match_offset) ||
        (f.match_offset as number) < 0 ||
        !Number.isInteger(f.match_length) ||
        (f.match_length as number) < 1 ||
        (f.match_offset as number) + (f.match_length as number) >
          (f.field === "metadata" ? 1024 : 65536) ||
        f.rule_summary !== CONTEXT_RULE_SUMMARIES[f.code as Code]
      )
        return false;
      if (rank[f.severity as Severity] > rank[highest])
        highest = f.severity as Severity;
    }
    const blocked = rank[highest] >= rank[value.block_on_severity as Severity];
    if (
      value.highest_severity !== highest ||
      value.allow_ingestion !== !blocked ||
      value.poisoning_detected !== blocked ||
      value.verdict !== (blocked ? "POISONING_DETECTED" : "CLEAN") ||
      value.context_bundle_sha256 !==
        bundle(
          value.source_id,
          value.items_hashed as ContextGuardReceipt["items_hashed"],
        )
    )
      return false;
    const { signature_ed25519, payload_sha256, ...payload } = value;
    if (
      typeof signature_ed25519 !== "string" ||
      !/^[\w-]{86}$/.test(signature_ed25519) ||
      Buffer.from(signature_ed25519, "base64url").toString("base64url") !==
        signature_ed25519 ||
      payload_sha256 !== hashJson(payload)
    )
      return false;
    return verify(
      null,
      Buffer.from(
        CONTEXT_GUARD_DOMAIN +
          canonicalGuardJson({ ...payload, payload_sha256 }),
      ),
      publicKey,
      Buffer.from(signature_ed25519, "base64url"),
    );
  } catch {
    return false;
  }
}
