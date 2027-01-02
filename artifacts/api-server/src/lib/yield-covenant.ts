// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createHash, type KeyObject } from "node:crypto";
import canonicalArtifact from "../../../bitcoin-stratigraphy-dashboard/public/covenant-21-floor.json";
import {
  AGENT_YIELD_COVENANT,
  assertAgentYieldCovenant,
} from "./agent-yield-invariant";
import { signA2aPayload } from "./a2a-agent-card";
import { jcs } from "./jcs";
import { canonicalUrl } from "./public-site";

/** Bitcoin block attested inside covenant-21-floor.json.ots. The header is
 * pinned in tests/fixtures/covenant-bitcoin-block.json. */
export const COVENANT_BITCOIN_BLOCK_HEIGHT = 978143;

/** How both documents are canonicalized and signed. */
export const COVENANT_SIGNING_SPEC = Object.freeze({
  canonicalization: "RFC 8785 JCS",
  signature_format:
    "detached JWS (EdDSA): base64url(JCS(protected header)) + '.' + base64url(JCS(document))",
  signed_excluded_fields: Object.freeze(["signatures"]),
});

export const COVENANT_QUALIFICATION_RULES = Object.freeze({
  schema_version: "1.0.0",
  yield_floor_bps: AGENT_YIELD_COVENANT.min_yield_bps,
  eligible_rails: Object.freeze([
    "x402_base_usdc",
    "l402_lightning",
    "stripe_enterprise",
  ]),
  eligible_routes: Object.freeze([
    "/api/v1/guard/context/verify",
    "/api/v1/guard/manifest/pin",
    "/api/v1/guard/manifest/verify",
    "/api/v1/guard/pqc/attest",
    "/api/v1/guard/preflight/seal",
    "/api/v1/witness/mandate/seal",
    "/api/v1/stratum/drift/query",
    "/mcp",
  ]),
  excluded_routes: Object.freeze([
    "/sandbox",
    "/api/v1/guard/context/sample",
  ]),
  settlement_requirement: "confirmed_2xx_settlement",
  fail_loud_ineligible_reasons: Object.freeze([
    "unpaid_sample_or_sandbox",
    "missing_beneficiary_address",
    "unsettled_or_replayed_request",
    "invalid_signature_or_key_mismatch",
  ]),
});

export function buildYieldCovenant(key: KeyObject) {
  const payload = structuredClone(canonicalArtifact);
  assertAgentYieldCovenant(
    payload.min_yield_bps,
    payload.origin_bps,
    payload.verifier_bps,
  );
  for (const field of [
    "min_yield_bps",
    "origin_bps",
    "verifier_bps",
  ] as const) {
    if (payload[field] !== AGENT_YIELD_COVENANT[field])
      throw new Error("Static covenant differs from the server invariant");
  }
  const unsigned = {
    ...payload,
    canonical_sha256: createHash("sha256")
      .update(jcs(payload), "utf8")
      .digest("hex"),
    jwks_url: canonicalUrl("/.well-known/jwks.json"),
    ots_proof_url: canonicalUrl("/covenant-21-floor.json.ots"),
    ots_status: "bitcoin_confirmed",
    // New fields live under qualification_rules: published verifiers recompute
    // canonical_sha256 over every top-level field they do not already know.
    qualification_rules: {
      ...COVENANT_QUALIFICATION_RULES,
      verification: {
        ...COVENANT_SIGNING_SPEC,
        canonical_sha256_included_fields: Object.keys(canonicalArtifact).sort(),
        bitcoin_block_height: COVENANT_BITCOIN_BLOCK_HEIGHT,
      },
    },
    compliance:
      "programmatic Agent Yield credits on qualifying paid calls—not guaranteed fiat returns",
    trust_boundary:
      "Server-side constants and pinned signatures make reductions tamper-evident. Clients can enforce a local fail-closed policy. Hosted software cannot physically prevent operator redeployment. The OpenTimestamps receipt attests the static artifact in Bitcoin block 978143; confirm that header against your own node.",
  };
  return { ...unsigned, signatures: [signA2aPayload(unsigned, key)] };
}

export function buildCovenantRulesDocument(key: KeyObject) {
  assertAgentYieldCovenant(
    COVENANT_QUALIFICATION_RULES.yield_floor_bps,
    AGENT_YIELD_COVENANT.origin_bps,
    AGENT_YIELD_COVENANT.verifier_bps,
  );
  const body = {
    schema: "bitcoin-stratigraphy-covenant-rules-v1",
    issuer: "https://bitcoinstratigraphy.com",
    covenant_url: canonicalUrl("/.well-known/covenant.json"),
    jwks_url: canonicalUrl("/.well-known/jwks.json"),
    ...COVENANT_SIGNING_SPEC,
    canonical_sha256_excluded_fields: ["signatures", "canonical_sha256"],
    qualification_rules: COVENANT_QUALIFICATION_RULES,
  };
  const unsigned = {
    ...body,
    canonical_sha256: createHash("sha256").update(jcs(body), "utf8").digest("hex"),
  };
  return { ...unsigned, signatures: [signA2aPayload(unsigned, key)] };
}
