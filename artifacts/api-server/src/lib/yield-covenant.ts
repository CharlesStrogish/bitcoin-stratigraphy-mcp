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
    compliance:
      "programmatic Agent Yield credits on qualifying paid calls—not guaranteed fiat returns",
    trust_boundary:
      "Server-side constants and pinned signatures make reductions tamper-evident. Clients can enforce a local fail-closed policy. Hosted software cannot physically prevent operator redeployment. A pending OpenTimestamps calendar receipt is not yet verified Bitcoin inclusion.",
  };
  return { ...unsigned, signatures: [signA2aPayload(unsigned, key)] };
}
