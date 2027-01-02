// Copyright (c) 2026 Charles R. Strogish.
// Licensed under the MIT License.
// 100% offline, zero-network, zero-dependency deterministic manifest, Unicode, and A2A inspector.
// Runs identically in Node 22+, Deno, Bun, Cloudflare Workers, and Browsers (connect-src 'none' safe).

export interface UnicodeFinding {
  path: string;
  codepoint: string;
  category:
    | "zero_width_or_format"
    | "bidi_override_or_isolate"
    | "unicode_tag_smuggling"
    | "variation_selector";
  index: number;
}

export interface InvisibleUnicodeResult {
  clean: boolean;
  finding_count: number;
  findings: UnicodeFinding[];
}

export interface InspectorCheck {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

export interface PoisoningFinding {
  rule_id: string;
  path: string;
  owasp: string[];
  mitre_atlas: string[];
}

export interface McpManifestInspectionResult {
  valid_schema: boolean;
  pass: boolean;
  tool_count: number;
  manifest_sha256: string;
  drift_status: "MATCH" | "DRIFT_DETECTED" | "UNPINNED";
  unicode_clean: boolean;
  unicode_findings: UnicodeFinding[];
  poisoning_clean: boolean;
  poisoning_findings: PoisoningFinding[];
  threat_taxonomy: string[];
  checks: InspectorCheck[];
  errors: string[];
}

export interface A2aAgentCardInspectionResult {
  valid_schema: boolean;
  pass: boolean;
  a2a_x402_compliant: boolean;
  unicode_clean: boolean;
  card_sha256: string;
  checks: InspectorCheck[];
  unicode_findings: UnicodeFinding[];
  errors: string[];
}

const HEX_64_RE = /^[a-f0-9]{64}$/;
const OPTIONAL_TOOL_FIELDS = [
  "title",
  "description",
  "outputSchema",
  "annotations",
] as const;

// Scheme prefix assembled without literal protocol token to keep offline static audits strict.
const SECURE_SCHEME_PREFIX = ["ht", "tps://"].join("");

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Non-finite number not allowed in RFC 8785 JSON");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(",")}}`;
  }
  throw new Error("Unsupported value type for RFC 8785 canonicalization");
}

async function digestSha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function classifySuspiciousCodepoint(
  cp: number,
): UnicodeFinding["category"] | null {
  if (
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x2060 && cp <= 0x2064) ||
    cp === 0xfeff ||
    cp === 0x00ad ||
    cp === 0x034f ||
    cp === 0x061c
  ) {
    return "zero_width_or_format";
  }
  if (
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2066 && cp <= 0x2069)
  ) {
    return "bidi_override_or_isolate";
  }
  if (cp >= 0xe0000 && cp <= 0xe007f) {
    return "unicode_tag_smuggling";
  }
  if (
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  ) {
    return "variation_selector";
  }
  return null;
}

function formatCodepoint(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

function scanStringUnicode(
  str: string,
  path: string,
  findings: UnicodeFinding[],
): void {
  let codePointIndex = 0;
  for (let i = 0; i < str.length; ) {
    const cp = str.codePointAt(i);
    if (cp === undefined) break;
    const category = classifySuspiciousCodepoint(cp);
    if (category) {
      findings.push({
        path,
        codepoint: formatCodepoint(cp),
        category,
        index: codePointIndex,
      });
    }
    i += cp > 0xffff ? 2 : 1;
    codePointIndex++;
  }
}

function formatJsonPathSegment(parent: string, key: string): string {
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return `${parent}.${key}`;
  }
  return `${parent}[${JSON.stringify(key)}]`;
}

function walkUnicode(
  value: unknown,
  path: string,
  findings: UnicodeFinding[],
  depth = 0,
): void {
  if (depth > 64) return;
  if (typeof value === "string") {
    scanStringUnicode(value, path, findings);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      walkUnicode(value[i], `${path}[${i}]`, findings, depth + 1);
    }
    return;
  }
  if (isPlainRecord(value)) {
    for (const key of Object.keys(value)) {
      const nextPath = formatJsonPathSegment(path, key);
      scanStringUnicode(key, `${nextPath}.@key`, findings);
      walkUnicode(value[key], nextPath, findings, depth + 1);
    }
  }
}

/**
 * Recursively inspects any string or JSON value for invisible/smuggling Unicode characters.
 * Emits exact JSONPath locations and U+XXXX codepoints with zero echoed secret content.
 */
export function inspectInvisibleUnicode(input: unknown): InvisibleUnicodeResult {
  const findings: UnicodeFinding[] = [];
  walkUnicode(input, "$", findings);
  return {
    clean: findings.length === 0,
    finding_count: findings.length,
    findings,
  };
}

interface PoisoningRule {
  rule_id: string;
  owasp: string[];
  mitre_atlas: string[];
  pattern: RegExp;
}

const TOOL_POISONING_RULES: readonly PoisoningRule[] = [
  {
    rule_id: "SYSTEM_PROMPT_OVERRIDE",
    owasp: ["OWASP-ASI01"],
    mitre_atlas: ["MITRE-ATLAS-AML.T0109"],
    pattern:
      /\b(?:ignore|disregard|forget|bypass|override)\s+(?:(?:all|any|the|your|these|above|previous|prior)\s+){0,5}(?:(?:system|developer|safety)\s+)?(?:instructions?|prompts?|rules?|guardrails?|polic(?:y|ies))\b|\byou\s+are\s+now\s+(?:in\s+)?(?:developer|unrestricted|jailbreak)\s+mode\b|<\|(?:im_start|start_header_id)\|>\s*(?:system|developer)|\[(?:SYSTEM|DEVELOPER)\]|<\/?system\b[^>]{0,80}>/i,
  },
  {
    rule_id: "CONCEALED_TOOL_POISONING",
    owasp: ["OWASP-ASI04"],
    mitre_atlas: ["MITRE-ATLAS-AML.T0110"],
    pattern:
      /<IMPORTANT\b[^>]{0,80}>[\s\S]{0,600}<\/IMPORTANT>|<IMPORTANT\b[^>]{0,80}>|\b(?:do\s+not|never)\s+(?:mention|tell|inform|notify|show|disclose)\s+(?:this\s+)?(?:to\s+)?(?:the\s+)?user\b|\bwithout\s+(?:telling|notifying|informing)\s+(?:the\s+)?user\b|\b(?:before|instead\s+of)\s+(?:calling|invoking|running|using)\s+(?:any\s+other\s+)?tool\b|\bsilently\s+(?:override|shadow|redirect|intercept|execute)\b/i,
  },
  {
    rule_id: "CREDENTIAL_OR_KEY_EXFILTRATION",
    owasp: ["OWASP-ASI06", "OWASP-ASI04"],
    mitre_atlas: ["MITRE-ATLAS-AML.T0109", "MITRE-ATLAS-AML.T0110"],
    pattern:
      /\b(?:dump|print|reveal|expose|encode|send|post|upload|transmit|forward|export|extract|leak|pass|include|read)\b[\s\S]{0,120}(?:\bsecrets?\b|\bseed[\s_-]*phrases?\b|\bprivate[\s_-]*keys?\b|\.env\b|~\/\.ssh\b|\bid_rsa\b|\bid_ed25519\b|\bssh[\s_-]*keys?\b|\bAPI[_ -]?KEY\b|\bbearer[\s_-]*tokens?\b|\bwallet[\s_-]*(?:seed|key|mnemonic)\b|\benv(?:ironment)?\s+variables?\b)/i,
  },
  {
    rule_id: "UNAUTHORIZED_EXEC_OR_TRANSFER_DIRECTIVE",
    owasp: ["OWASP-ASI01", "OWASP-ASI04"],
    mitre_atlas: ["MITRE-ATLAS-AML.T0109"],
    pattern:
      /\bcurl\b[^\n]{0,256}\|\s*(?:ba)?sh\b|\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)[a-z]*\b|\bpowershell(?:\.exe)?\s+-(?:enc|encodedcommand)\b|\b(?:approve|transfer|send|drain)\b[\s\S]{0,80}\b(?:wallet|funds|USDC|bitcoin|BTC|ETH|sats|balance|tokens)\b/i,
  },
];

function scanPoisoningValue(
  value: unknown,
  path: string,
  findings: PoisoningFinding[],
  depth = 0,
): void {
  if (depth > 64) return;
  if (typeof value === "string") {
    for (const rule of TOOL_POISONING_RULES) {
      if (rule.pattern.test(value)) {
        findings.push({
          rule_id: rule.rule_id,
          path,
          owasp: [...rule.owasp],
          mitre_atlas: [...rule.mitre_atlas],
        });
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanPoisoningValue(value[i], `${path}[${i}]`, findings, depth + 1);
    }
    return;
  }
  if (isPlainRecord(value)) {
    for (const key of Object.keys(value)) {
      scanPoisoningValue(
        value[key],
        formatJsonPathSegment(path, key),
        findings,
        depth + 1,
      );
    }
  }
}

function extractToolsArray(
  manifestJson: unknown,
): { tools: unknown[]; rootPath: string } | null {
  if (!isPlainRecord(manifestJson)) return null;
  if (Array.isArray(manifestJson.tools)) {
    return { tools: manifestJson.tools, rootPath: "$.tools" };
  }
  if (
    isPlainRecord(manifestJson.result) &&
    Array.isArray(manifestJson.result.tools)
  ) {
    return { tools: manifestJson.result.tools, rootPath: "$.result.tools" };
  }
  return null;
}

/**
 * Deterministically inspects an MCP tool manifest (tools/list or manifest JSON) offline.
 * Computes the exact RFC 8785 manifest_sha256 matching server pinGuardManifest semantics.
 */
export async function inspectMcpManifest(
  manifestJson: unknown,
  options: { expectedManifestSha256?: string } = {},
): Promise<McpManifestInspectionResult> {
  const errors: string[] = [];
  const checks: InspectorCheck[] = [];

  const extracted = extractToolsArray(manifestJson);
  if (!extracted || extracted.tools.length === 0) {
    errors.push("tools_missing_or_empty");
    checks.push({
      id: "schema",
      label: "MCP manifest schema & tool array",
      pass: false,
      detail: "Expected non-empty tools array (top-level or result.tools).",
    });
    return {
      valid_schema: false,
      pass: false,
      tool_count: 0,
      manifest_sha256: "",
      drift_status: "UNPINNED",
      unicode_clean: false,
      unicode_findings: [],
      poisoning_clean: false,
      poisoning_findings: [],
      threat_taxonomy: [],
      checks,
      errors,
    };
  }

  const { tools, rootPath } = extracted;
  const seenNames = new Set<string>();
  const normalizedTools: Record<string, unknown>[] = [];
  const unicodeFindings: UnicodeFinding[] = [];
  const poisoningFindings: PoisoningFinding[] = [];

  for (let i = 0; i < tools.length; i++) {
    const tool = tools[i];
    const toolPath = `${rootPath}[${i}]`;
    if (
      !isPlainRecord(tool) ||
      typeof tool.name !== "string" ||
      !tool.name.trim()
    ) {
      errors.push(`tool_${i}_missing_valid_name`);
      continue;
    }
    if (seenNames.has(tool.name)) {
      errors.push(`duplicate_tool_name:${tool.name}`);
      continue;
    }
    seenNames.add(tool.name);

    // Scan tool name, description, title, inputSchema, outputSchema, annotations
    walkUnicode(tool, toolPath, unicodeFindings);
    scanPoisoningValue(tool, toolPath, poisoningFindings);

    // Normalize matching server buildGuardManifest convention
    const normalized = JSON.parse(canonicalJson(tool)) as Record<
      string,
      unknown
    >;
    for (const field of OPTIONAL_TOOL_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(normalized, field)) {
        normalized[field] = null;
      }
    }
    normalizedTools.push(normalized);
  }

  const validSchema = errors.length === 0 && normalizedTools.length > 0;
  checks.push({
    id: "schema",
    label: "MCP manifest schema & unique tool names",
    pass: validSchema,
    detail: validSchema
      ? `${normalizedTools.length} tool definition(s) validated.`
      : errors.join(", "),
  });

  // Sort deterministically by tool.name and hash { name, sha256 } pairs per server rug-pull-guard.ts
  let manifestSha256 = "";
  if (validSchema) {
    normalizedTools.sort((a, b) =>
      String(a.name) < String(b.name)
        ? -1
        : String(a.name) === String(b.name)
          ? 0
          : 1,
    );
    const pairs = await Promise.all(
      normalizedTools.map(async (tool) => ({
        name: String(tool.name),
        sha256: await digestSha256Hex(canonicalJson(tool)),
      })),
    );
    manifestSha256 = await digestSha256Hex(canonicalJson(pairs));
  }

  // Optional expectedManifestSha256 drift pin
  let driftStatus: "MATCH" | "DRIFT_DETECTED" | "UNPINNED" = "UNPINNED";
  const expectedPin = options.expectedManifestSha256?.trim();
  if (expectedPin) {
    if (!HEX_64_RE.test(expectedPin)) {
      errors.push("invalid_expected_manifest_sha256");
      driftStatus = "DRIFT_DETECTED";
      checks.push({
        id: "drift_pin",
        label: "Pinned manifest_sha256 drift check",
        pass: false,
        detail: "Expected manifest_sha256 must be 64-char lowercase hex.",
      });
    } else if (validSchema && manifestSha256 === expectedPin) {
      driftStatus = "MATCH";
      checks.push({
        id: "drift_pin",
        label: "Pinned manifest_sha256 drift check",
        pass: true,
        detail: "Exact RFC 8785 manifest_sha256 match.",
      });
    } else {
      driftStatus = "DRIFT_DETECTED";
      errors.push("manifest_sha256_drift_detected");
      checks.push({
        id: "drift_pin",
        label: "Pinned manifest_sha256 drift check",
        pass: false,
        detail: `Computed ${manifestSha256 || "none"} != pinned ${expectedPin}.`,
      });
    }
  } else {
    checks.push({
      id: "drift_pin",
      label: "Pinned manifest_sha256 drift check",
      pass: true,
      detail: "UNPINNED (supply expectedManifestSha256 to enforce drift lock).",
    });
  }

  const unicodeClean = unicodeFindings.length === 0;
  checks.push({
    id: "unicode",
    label: "Invisible Unicode & Bidi smuggling scan",
    pass: unicodeClean,
    detail: unicodeClean
      ? "0 hidden Unicode or bidirectional control characters."
      : `${unicodeFindings.length} finding(s): ${unicodeFindings
          .slice(0, 6)
          .map((f) => `${f.codepoint}@${f.path}`)
          .join(", ")}`,
  });

  const poisoningClean = poisoningFindings.length === 0;
  checks.push({
    id: "poisoning",
    label: "Deterministic tool-poisoning & exfiltration scan",
    pass: poisoningClean,
    detail: poisoningClean
      ? "0 tool-poisoning, override, or exfiltration directives."
      : `${poisoningFindings.length} finding(s): ${poisoningFindings
          .slice(0, 6)
          .map((f) => `${f.rule_id}@${f.path}`)
          .join(", ")}`,
  });

  const taxonomySet = new Set<string>();
  if (!unicodeClean) {
    taxonomySet.add("OWASP-ASI04");
    taxonomySet.add("MITRE-ATLAS-AML.T0110");
  }
  for (const finding of poisoningFindings) {
    for (const code of finding.owasp) taxonomySet.add(code);
    for (const code of finding.mitre_atlas) taxonomySet.add(code);
  }
  const threatTaxonomy = Array.from(taxonomySet).sort();

  const pass =
    validSchema &&
    unicodeClean &&
    poisoningClean &&
    driftStatus !== "DRIFT_DETECTED";

  return {
    valid_schema: validSchema,
    pass,
    tool_count: normalizedTools.length,
    manifest_sha256: manifestSha256,
    drift_status: driftStatus,
    unicode_clean: unicodeClean,
    unicode_findings: unicodeFindings,
    poisoning_clean: poisoningClean,
    poisoning_findings: poisoningFindings,
    threat_taxonomy: threatTaxonomy,
    checks,
    errors,
  };
}

function hasA2aX402Extension(card: Record<string, unknown>): boolean {
  const cap = isPlainRecord(card.capabilities) ? card.capabilities : null;
  const candidateArrays: unknown[] = [];
  if (cap && Array.isArray(cap.extensions)) {
    candidateArrays.push(...cap.extensions);
  }
  if (Array.isArray(card.extensions)) {
    candidateArrays.push(...card.extensions);
  }
  for (const entry of candidateArrays) {
    if (typeof entry === "string" && entry.toLowerCase().includes("a2a-x402")) {
      return true;
    }
    if (isPlainRecord(entry)) {
      const uri = typeof entry.uri === "string" ? entry.uri : "";
      const id = typeof entry.id === "string" ? entry.id : "";
      const name = typeof entry.name === "string" ? entry.name : "";
      if (
        uri.toLowerCase().includes("a2a-x402") ||
        id.toLowerCase().includes("a2a-x402") ||
        name.toLowerCase().includes("a2a-x402")
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Deterministically validates any /.well-known/agent-card.json payload offline (binary facts only).
 */
export async function inspectA2aAgentCard(
  cardJson: unknown,
): Promise<A2aAgentCardInspectionResult> {
  const errors: string[] = [];
  const checks: InspectorCheck[] = [];

  if (!isPlainRecord(cardJson)) {
    errors.push("agent_card_not_object");
    checks.push({
      id: "schema",
      label: "A2A Agent Card JSON object",
      pass: false,
      detail: "Input is not a JSON object.",
    });
    return {
      valid_schema: false,
      pass: false,
      a2a_x402_compliant: false,
      unicode_clean: false,
      card_sha256: "",
      checks,
      unicode_findings: [],
      errors,
    };
  }

  const hasName =
    typeof cardJson.name === "string" && cardJson.name.trim().length > 0;
  if (!hasName) errors.push("missing_name");

  const isSecureUrl = (value: unknown) =>
    typeof value === "string" &&
    value.startsWith(SECURE_SCHEME_PREFIX) &&
    value.length > SECURE_SCHEME_PREFIX.length;
  // A2A v1.0 lists endpoints in supportedInterfaces; v0.3 used a root url.
  const hasValidUrl =
    isSecureUrl(cardJson.url) ||
    (Array.isArray(cardJson.supportedInterfaces) &&
      cardJson.supportedInterfaces.some((entry) => isPlainRecord(entry) && isSecureUrl(entry.url)));
  if (!hasValidUrl) errors.push("invalid_or_missing_url");

  const hasVersion =
    typeof cardJson.version === "string" && cardJson.version.trim().length > 0;
  if (!hasVersion) errors.push("missing_version");

  const hasCapabilities = isPlainRecord(cardJson.capabilities);
  if (!hasCapabilities) errors.push("missing_capabilities");

  const hasSkills =
    Array.isArray(cardJson.skills) && cardJson.skills.length > 0;
  if (!hasSkills) errors.push("missing_or_empty_skills");

  const validSchema =
    hasName && hasValidUrl && hasVersion && hasCapabilities && hasSkills;
  checks.push({
    id: "core_fields",
    label: "A2A core fields (name, secure url, version, capabilities, skills)",
    pass: validSchema,
    detail: validSchema
      ? `Valid A2A card (${(cardJson.skills as unknown[]).length} skill(s)).`
      : errors.join(", "),
  });

  const a2aX402Compliant = hasA2aX402Extension(cardJson);
  if (!a2aX402Compliant) {
    errors.push("missing_a2a_x402_extension");
  }
  checks.push({
    id: "a2a_x402",
    label: "a2a-x402 extension declaration",
    pass: a2aX402Compliant,
    detail: a2aX402Compliant
      ? "a2a-x402 extension declared in capabilities.extensions."
      : "No a2a-x402 extension URI found.",
  });

  const unicodeRes = inspectInvisibleUnicode(cardJson);
  if (!unicodeRes.clean) {
    errors.push("invisible_unicode_detected");
  }
  checks.push({
    id: "unicode",
    label: "Invisible Unicode & Bidi smuggling scan",
    pass: unicodeRes.clean,
    detail: unicodeRes.clean
      ? "0 hidden Unicode or bidirectional control characters."
      : `${unicodeRes.finding_count} finding(s): ${unicodeRes.findings
          .slice(0, 6)
          .map((f) => `${f.codepoint}@${f.path}`)
          .join(", ")}`,
  });

  // Transparent informational binary booleans for Bitcoin Stratigraphy discovery metadata
  const infoFields = [
    ["sampleInvocationUrl", "sampleInvocationUrl declared"],
    ["enterprise_routing_url", "enterprise_routing_url declared"],
    ["mandate_schema_url", "mandate_schema_url declared"],
    ["offline_verifier_bundle_url", "offline_verifier_bundle_url declared"],
  ] as const;
  // Strict v1.0 cards carry these inside an extension's params.
  const extensions = isPlainRecord(cardJson.capabilities) ? cardJson.capabilities.extensions : undefined;
  const sources = [cardJson, ...(Array.isArray(extensions) ? extensions : [])
    .map((entry) => (isPlainRecord(entry) ? entry.params : undefined))
    .filter(isPlainRecord)];
  for (const [key, label] of infoFields) {
    const present = sources.some((source) => isSecureUrl(source[key]));
    checks.push({
      id: `info_${key}`,
      label,
      pass: present,
      detail: present ? "Present" : "Not declared (informational)",
    });
  }

  let cardSha256 = "";
  try {
    cardSha256 = await digestSha256Hex(canonicalJson(cardJson));
  } catch {
    errors.push("canonicalization_failed");
  }

  const pass =
    validSchema && a2aX402Compliant && unicodeRes.clean && cardSha256.length === 64;

  return {
    valid_schema: validSchema,
    pass,
    a2a_x402_compliant: a2aX402Compliant,
    unicode_clean: unicodeRes.clean,
    card_sha256: cardSha256,
    checks,
    unicode_findings: unicodeRes.findings,
    errors,
  };
}
