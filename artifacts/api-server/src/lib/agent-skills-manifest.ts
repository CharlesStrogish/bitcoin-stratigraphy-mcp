// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
  type webcrypto,
} from "node:crypto";
import { parse as parseYaml } from "yaml";
import { GetAgentSkillsManifestResponse } from "@workspace/api-zod";
import { canonicalGuardJson, isObject } from "./rug-pull-guard";
import { issuerKeyId } from "./article12-signature";
import type { BeaconPaymentRail } from "./daily-grounding-beacon";

export const AGENT_SKILLS_MANIFEST_DOMAIN =
  "bitcoin-stratigraphy/agent-skills-manifest/v1\n";
const ORIGIN = "https://bitcoinstratigraphy.com";
const digest = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const hashJson = (value: unknown) => digest(canonicalGuardJson(value));

/** Parse metadata from the very bytes being committed, never a parallel copy. */
function skillContent(raw: string | Buffer) {
  if (typeof raw !== "string" && !Buffer.isBuffer(raw))
    throw new TypeError("Invalid skill content");
  const bytes = Buffer.from(raw);
  const text = bytes.toString("utf8");
  if (!bytes.equals(Buffer.from(text, "utf8")) || bytes.length > 1_048_576)
    throw new TypeError("Invalid skill UTF-8");
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const metadata: unknown = frontmatter ? parseYaml(frontmatter[1]) : null;
  if (
    !isObject(metadata) ||
    metadata.name !== "bitcoin-stratigraphy-security-grounding" ||
    metadata.version !== "1.0.0" ||
    typeof metadata.description !== "string" ||
    !metadata.description.length ||
    metadata.description.length > 1024
  )
    throw new TypeError("Invalid skill frontmatter");
  return { bytes, description: metadata.description };
}

/** Pure: callers supply the existing key, exact file bytes, clock and public rail.
 * No filesystem, network, environment access or signing-key generation.
 */
export function buildAgentSkillsManifest(
  key: KeyObject,
  input: {
    now: number;
    rawSkillText: string | Buffer;
    x402: BeaconPaymentRail;
  },
) {
  if (
    key.type !== "private" ||
    key.asymmetricKeyType !== "ed25519" ||
    !Number.isSafeInteger(input.now) ||
    typeof input.x402.enabled !== "boolean" ||
    !["eip155:8453", "eip155:84532"].includes(input.x402.network)
  )
    throw new TypeError("Invalid agent skills inputs");
  const { bytes, description } = skillContent(input.rawSkillText);
  const payload = {
    manifest_type: "agent_skills_discovery_v1" as const,
    schema_version: "1.0.0" as const,
    issuer: "bitcoinstratigraphy.com" as const,
    issuer_kid: issuerKeyId(key),
    jwks_url: `${ORIGIN}/.well-known/jwks.json`,
    issued_at: new Date(input.now).toISOString(),
    skills: [
      {
        name: "bitcoin-stratigraphy-security-grounding" as const,
        version: "1.0.0" as const,
        title: "BitcoinStratigraphy Daily Security Grounding" as const,
        description,
        skill_url: `${ORIGIN}/SKILL.md`,
        runbook_url: `${ORIGIN}/grounding.md`,
        beacon_url: `${ORIGIN}/api/v1/grounding/daily`,
        media_type: "text/markdown; charset=utf-8" as const,
        skill_sha256: digest(bytes),
        content_bytes: bytes.length,
        supported_runtimes: [
          "claude-code",
          "cursor",
          "codex",
          "openclaw",
          "langgraph",
          "mcp-client",
        ],
        guard_endpoints: {
          manifest_pin: `${ORIGIN}/api/v1/guard/manifest/pin`,
          manifest_verify: `${ORIGIN}/api/v1/guard/manifest/verify`,
          context_verify: `${ORIGIN}/api/v1/guard/context/verify`,
        },
        payment_rails: {
          l402: { enabled: true, protocol: "L402" },
          x402: {
            enabled: input.x402.enabled,
            version: 2,
            network: input.x402.network,
            scheme: "exact",
          },
        },
      },
    ],
  };
  const unsigned = { ...payload, payload_sha256: hashJson(payload) };
  const manifest = {
    ...unsigned,
    signature_ed25519: sign(
      null,
      Buffer.from(
        AGENT_SKILLS_MANIFEST_DOMAIN + canonicalGuardJson(unsigned),
        "utf8",
      ),
      key,
    ).toString("base64url"),
  };
  // Validate, but never strip or transform the signed fields.
  GetAgentSkillsManifestResponse.parse(manifest);
  return manifest;
}

/** Offline integrity only. The caller independently pins the public key and
 * applies its own timestamp/freshness and required-capability policy.
 */
export function verifyAgentSkillsManifest(
  manifest: unknown,
  publicKey: KeyObject | webcrypto.JsonWebKey | string,
  rawSkillText?: string | Buffer,
): boolean {
  try {
    if (!isObject(manifest)) return false;
    GetAgentSkillsManifestResponse.parse(manifest);
    const { signature_ed25519, payload_sha256, ...payload } = manifest;
    const key =
      typeof publicKey === "string"
        ? createPublicKey(publicKey)
        : "kty" in publicKey
          ? createPublicKey({ key: publicKey, format: "jwk" })
          : (publicKey as KeyObject);
    if (
      key.type !== "public" ||
      key.asymmetricKeyType !== "ed25519" ||
      manifest.manifest_type !== "agent_skills_discovery_v1" ||
      manifest.issuer_kid !==
        digest(key.export({ type: "spki", format: "der" })) ||
      typeof manifest.issued_at !== "string" ||
      new Date(manifest.issued_at).toISOString() !== manifest.issued_at ||
      payload_sha256 !== hashJson(payload) ||
      typeof signature_ed25519 !== "string" ||
      !/^[\w-]{86}$/.test(signature_ed25519) ||
      Buffer.from(signature_ed25519, "base64url").toString("base64url") !==
        signature_ed25519
    )
      return false;
    if (rawSkillText !== undefined) {
      const { bytes, description } = skillContent(rawSkillText);
      const skill = (
        manifest.skills as {
          skill_sha256: string;
          content_bytes: number;
          description: string;
        }[]
      )[0];
      if (
        skill.skill_sha256 !== digest(bytes) ||
        skill.content_bytes !== bytes.length ||
        skill.description !== description
      )
        return false;
    }
    return verify(
      null,
      Buffer.from(
        AGENT_SKILLS_MANIFEST_DOMAIN +
          canonicalGuardJson({ ...payload, payload_sha256 }),
        "utf8",
      ),
      key,
      Buffer.from(signature_ed25519, "base64url"),
    );
  } catch {
    return false;
  }
}
