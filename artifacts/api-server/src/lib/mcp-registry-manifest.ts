// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { buildSep2127Discovery } from "./sep2127-discovery";

export const OFFICIAL_REGISTRY_SCHEMA =
  "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json";

/** Registry publication metadata, not another tool or authentication contract. */
export function buildOfficialRegistryServerJson() {
  const card = buildSep2127Discovery().serverCard;
  return {
    $schema: OFFICIAL_REGISTRY_SCHEMA,
    name: card.name,
    title: card.title,
    description: card.description,
    version: card.version,
    websiteUrl: card.websiteUrl,
    remotes: card.remotes.map(({ type, url }) => ({ type, url })),
  };
}

/** Accept only canonical standard Base64 of a raw 32-byte public key. */
export function parseMcpRegistryAuthPublicKey(raw?: string): string | null {
  const value = raw?.trim();
  if (!value || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== value) return null;
  return `v=MCPv1; k=ed25519; p=${value}\n`;
}
