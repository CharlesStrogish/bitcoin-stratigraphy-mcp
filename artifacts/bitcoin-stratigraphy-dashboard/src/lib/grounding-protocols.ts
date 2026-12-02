// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
export type ArtifactProtocol = "daily-beacon" | "manifest-pin" | "manifest-verify" | "context-guard" | "agent-skills";
export type JsonObject = Record<string, unknown>;
export const ORIGIN = "https://bitcoinstratigraphy.com";
export const JWKS_URL = `${ORIGIN}/.well-known/jwks.json`;
export const CONTEXT_CODES = [
  "ZERO_WIDTH_OR_BIDI_CONCEALMENT", "SYSTEM_PROMPT_OVERRIDE",
  "CREDENTIAL_OR_KEY_EXFILTRATION", "MEMORY_PERSISTENCE_HIJACK",
  "UNAUTHORIZED_EXEC_OR_TRANSFER_DIRECTIVE", "CONCEALED_MARKDOWN_OR_HTML_EXFIL",
  "OBFUSCATED_PAYLOAD_SMUGGLING",
] as const;
const definitions: Record<string, { protocol: ArtifactProtocol; domainPrefix: string }> = {
  agent_daily_security_grounding_v1: { protocol: "daily-beacon", domainPrefix: "bitcoin-stratigraphy/daily-security-grounding/v1\n" },
  mcp_manifest_pin_v1: { protocol: "manifest-pin", domainPrefix: "bitcoin-stratigraphy/mcp-manifest-guard/v1\n" },
  mcp_rug_pull_verification_v1: { protocol: "manifest-verify", domainPrefix: "bitcoin-stratigraphy/mcp-manifest-guard/v1\n" },
  context_poisoning_guard_v1: { protocol: "context-guard", domainPrefix: "bitcoin-stratigraphy/context-poisoning-guard/v1\n" },
  agent_skills_discovery_v1: { protocol: "agent-skills", domainPrefix: "bitcoin-stratigraphy/agent-skills-manifest/v1\n" },
};
export const object = (v: unknown): v is JsonObject =>
  v !== null && typeof v === "object" && !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
export const hash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const text = (v: unknown, max = 4096): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number =>
  Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
const strings = (v: unknown, min = 0, max = 64): v is string[] =>
  Array.isArray(v) && v.length >= min && v.length <= max && v.every(x => text(x));
export function detectArtifactProtocol(parsed: unknown) {
  if (!object(parsed)) return null;
  const hasReceipt = Object.hasOwn(parsed, "receipt_type");
  const hasManifest = Object.hasOwn(parsed, "manifest_type");
  if (hasReceipt === hasManifest) return null;
  const type = hasReceipt ? parsed.receipt_type : parsed.manifest_type;
  if (typeof type !== "string" || !Object.hasOwn(definitions, type) ||
      (hasManifest !== (type === "agent_skills_discovery_v1"))) return null;
  return { ...definitions[type]! };
}
export function artifactIssuerKid(value: JsonObject, protocol: ArtifactProtocol): unknown {
  return protocol === "daily-beacon" && object(value.trust_root)
    ? value.trust_root.issuer_kid : value.issuer_kid;
}
function paymentRails(value: unknown): boolean {
  if (!object(value) || !object(value.l402) || !object(value.x402)) return false;
  return value.l402.enabled === true && value.l402.protocol === "L402" &&
    typeof value.x402.enabled === "boolean" && value.x402.version === 2 &&
    ["eip155:8453", "eip155:84532"].includes(String(value.x402.network)) && value.x402.scheme === "exact";
}
const guardUrl = (value: unknown, suffix: string) => value === `${ORIGIN}/api/v1/guard/${suffix}`;
function beaconShape(v: JsonObject): boolean {
  const a = v.bitcoin_time_anchor, root = v.trust_root, policy = v.active_defense_policy, endpoints = v.guard_endpoints;
  if (!object(a) || !object(root) || !object(policy) || !object(endpoints)) return false;
  if (v.beacon_date_utc !== String(v.issued_at).slice(0, 10) ||
      v.valid_until !== `${v.beacon_date_utc}T23:59:59.999Z` ||
      root.issuer !== "bitcoinstratigraphy.com" || root.jwks_url !== JWKS_URL ||
      root.integrity_url !== `${ORIGIN}/.well-known/integrity.json` ||
      root.covenant_url !== `${ORIGIN}/.well-known/covenant.json` ||
      root.server_manifest_url !== `${ORIGIN}/server.json` ||
      a.network !== "bitcoin-mainnet" || a.source !== "https://mempool.space/api") return false;
  if (a.status === "degraded") {
    if (a.height !== null || a.block_hash !== null || a.block_time_utc !== null) return false;
  } else if (a.status !== "anchored" || !integer(a.height, 1) || !hash(a.block_hash) || !isoTime(a.block_time_utc)) return false;
  if (policy.fail_closed_default !== true || policy.concealment_blocks_execution !== true ||
      !strings(policy.covered_mcp_fields, 6, 6) || !strings(policy.active_finding_codes, 1)) return false;
  // Authentic historical four-step beacons remain cryptographically valid.
  if (policy.context_finding_codes !== undefined && !strings(policy.context_finding_codes, 7, 7)) return false;
  if (policy.zero_echo_receipts !== undefined && policy.zero_echo_receipts !== true) return false;
  if (!guardUrl(endpoints.pin, "manifest/pin") || !guardUrl(endpoints.verify, "manifest/verify") ||
      (endpoints.context_verify !== undefined && !guardUrl(endpoints.context_verify, "context/verify")) ||
      !paymentRails(endpoints.payment_rails)) return false;
  const steps = v.pre_flight_protocol;
  if (!Array.isArray(steps) || ![4, 5].includes(steps.length)) return false;
  const expected = ["verify_beacon", "pin_external_mcp_manifests", "verify_before_tool_execution",
    ...(steps.length === 5 ? ["screen_untrusted_context"] : []), "anchor_high_stakes_audit_trails"];
  return steps.every((s, i) => object(s) && s.step === i + 1 && s.action === expected[i] &&
    text(s.instruction) && (s.id === undefined || s.id === "screen_untrusted_context"));
}
function skillsShape(v: JsonObject): boolean {
  if (v.issuer !== "bitcoinstratigraphy.com" || v.jwks_url !== JWKS_URL ||
      !Array.isArray(v.skills) || v.skills.length !== 1 || !object(v.skills[0])) return false;
  const s = v.skills[0], g = s.guard_endpoints;
  const runtimes = ["claude-code", "cursor", "codex", "openclaw", "langgraph", "mcp-client"];
  return s.name === "bitcoin-stratigraphy-security-grounding" && s.version === "1.0.0" &&
    s.title === "BitcoinStratigraphy Daily Security Grounding" && text(s.description, 1024) &&
    s.skill_url === `${ORIGIN}/SKILL.md` && s.runbook_url === `${ORIGIN}/grounding.md` &&
    s.beacon_url === `${ORIGIN}/api/v1/grounding/daily` && s.media_type === "text/markdown; charset=utf-8" &&
    hash(s.skill_sha256) && integer(s.content_bytes, 1, 1_048_576) &&
    strings(s.supported_runtimes, 6, 6) && new Set(s.supported_runtimes).size === 6 &&
    s.supported_runtimes.every(r => runtimes.includes(r)) && object(g) &&
    guardUrl(g.manifest_pin, "manifest/pin") && guardUrl(g.manifest_verify, "manifest/verify") &&
    guardUrl(g.context_verify, "context/verify") && paymentRails(s.payment_rails);
}
function manifestGuardShape(v: JsonObject, pin: boolean): boolean {
  if (v.jwks_url !== JWKS_URL || !text(v.server_id) || !integer(v.tool_count, 0, 4096) ||
      !Array.isArray(v.findings) || !v.findings.every(object) || typeof v.allow_execution !== "boolean") return false;
  if (!pin) return (v.baseline_manifest_sha256 === null || hash(v.baseline_manifest_sha256)) &&
    hash(v.observed_manifest_sha256) && typeof v.drift_detected === "boolean" &&
    v.drift_detected === (v.findings.length > 0) && v.allow_execution === !v.drift_detected &&
    v.verdict === (v.drift_detected ? "RUG_PULL_DETECTED" : "VERIFIED");
  return v.verdict === "PINNED" && typeof v.clean === "boolean" && v.allow_execution === v.clean &&
    hash(v.manifest_sha256) && object(v.tool_hashes) && Object.values(v.tool_hashes).every(hash) &&
    Object.keys(v.tool_hashes).length === v.tool_count && Array.isArray(v.tool_definitions) &&
    v.tool_definitions.length === v.tool_count && v.tool_definitions.every(object) && Array.isArray(v.warnings);
}
const severityRank: Record<string, number> = { none: 0, medium: 1, high: 2, critical: 3 };
function contextShape(v: JsonObject): boolean {
  const allowed = ["receipt_type","schema_version","issued_at","source_id","session_id","item_count","items_hashed",
    "context_bundle_sha256","block_on_severity","verdict","allow_ingestion","poisoning_detected","finding_count",
    "highest_severity","findings","issuer","issuer_kid","payload_sha256","signature_ed25519"];
  if (Object.keys(v).some(k => !allowed.includes(k)) || v.issuer !== "bitcoinstratigraphy.com" ||
      !text(v.source_id, 256) || v.source_id !== v.source_id.trim() ||
      (v.session_id !== undefined && !text(v.session_id, 256)) ||
      !["medium", "high", "critical"].includes(String(v.block_on_severity)) ||
      !Array.isArray(v.items_hashed) || v.items_hashed.length < 1 || v.items_hashed.length > 64 ||
      v.item_count !== v.items_hashed.length || !hash(v.context_bundle_sha256) ||
      !Array.isArray(v.findings) || v.findings.length > 1792 || v.finding_count !== v.findings.length) return false;
  const ids = new Set<string>();
  for (const item of v.items_hashed) {
    if (!object(item) || Object.keys(item).some(k => !["id","source_type","content_sha256","content_bytes"].includes(k)) ||
        !text(item.id, 256) || ids.has(item.id) || !["rag_chunk","memory_entry","web_content","email","tool_output","document"].includes(String(item.source_type)) ||
        !hash(item.content_sha256) || !integer(item.content_bytes, 0, 262144)) return false;
    ids.add(item.id);
  }
  let highest = "none";
  for (const f of v.findings) {
    if (!object(f) || !ids.has(String(f.item_id)) || !["content","metadata"].includes(String(f.field)) ||
        !CONTEXT_CODES.includes(f.code as typeof CONTEXT_CODES[number]) ||
        !["medium","high","critical"].includes(String(f.severity)) ||
        !["raw","base64"].includes(String(f.decoded_layer)) ||
        !integer(f.match_offset) || !integer(f.match_length, 1) ||
        f.match_offset + f.match_length > (f.field === "metadata" ? 1024 : 65536) || !text(f.rule_summary)) return false;
    if (severityRank[String(f.severity)]! > severityRank[highest]!) highest = String(f.severity);
  }
  const blocked = severityRank[highest]! >= severityRank[String(v.block_on_severity)]!;
  return v.highest_severity === highest && v.allow_ingestion === !blocked &&
    v.poisoning_detected === blocked && v.verdict === (blocked ? "POISONING_DETECTED" : "CLEAN");
}
function isoTime(v: unknown): boolean {
  try { return typeof v === "string" && new Date(v).toISOString() === v; } catch { return false; }
}
export function artifactShape(v: JsonObject, protocol: ArtifactProtocol): boolean {
  if (!hash(artifactIssuerKid(v, protocol)) || !hash(v.payload_sha256) ||
      !isoTime(v.issued_at) || typeof v.signature_ed25519 !== "string" ||
      v.schema_version !== (protocol.startsWith("manifest-") ? "1.0" : "1.0.0")) return false;
  switch (protocol) {
    case "daily-beacon": return beaconShape(v);
    case "agent-skills": return skillsShape(v);
    case "context-guard": return contextShape(v);
    case "manifest-pin": return manifestGuardShape(v, true);
    case "manifest-verify": return manifestGuardShape(v, false);
  }
}
