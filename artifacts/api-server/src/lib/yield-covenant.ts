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

export const COVENANT_QUALIFICATION_RULES = Object.freeze({
  schema_version: "1.0.0",
  yield_floor_bps: AGENT_YIELD_COVENANT.min_yield_bps,
  eligible_rails: Object.freeze([
    "x402_base_usdc",
    "l402_lightning",
    "stripe_enterprise",
    "aws_billing_x402",
    "circle_batched_usdc",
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
    ots_status: "pending_calendar",
    qualification_rules: COVENANT_QUALIFICATION_RULES,
    compliance:
      "programmatic Agent Yield credits on qualifying paid calls—not guaranteed fiat returns",
    trust_boundary:
      "Server-side constants and pinned signatures make reductions tamper-evident. Clients can enforce a local fail-closed policy. Hosted software cannot physically prevent operator redeployment. A pending OpenTimestamps calendar receipt is not yet verified Bitcoin inclusion.",
  };
  return { ...unsigned, signatures: [signA2aPayload(unsigned, key)] };
}

export function buildCovenantRulesDocument(key: KeyObject) {
  assertAgentYieldCovenant(
    COVENANT_QUALIFICATION_RULES.yield_floor_bps,
    AGENT_YIELD_COVENANT.origin_bps,
    AGENT_YIELD_COVENANT.verifier_bps,
  );
  const unsigned = {
    schema: "bitcoin-stratigraphy-covenant-rules-v1",
    issuer: "https://bitcoinstratigraphy.com",
    covenant_url: canonicalUrl("/.well-known/covenant.json"),
    jwks_url: canonicalUrl("/.well-known/jwks.json"),
    qualification_rules: COVENANT_QUALIFICATION_RULES,
  };
  return { ...unsigned, signatures: [signA2aPayload(unsigned, key)] };
}
