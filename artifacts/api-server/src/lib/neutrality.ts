// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
// The unsigned neutrality statement. Signing lives in the route so that MCP
// server metadata can import the digest without an import cycle.
import { createHash } from "node:crypto";
import covenantArtifact from "../../../bitcoin-stratigraphy-dashboard/public/covenant-21-floor.json";
import { jcs } from "./jcs";
import { canonicalUrl, CANONICAL_ORIGIN } from "./public-site";

export const NEUTRALITY_PATH = "/.well-known/neutrality.json" as const;
export const NEUTRALITY_URL = canonicalUrl(NEUTRALITY_PATH);

const sha256 = (value: unknown) =>
  createHash("sha256").update(jcs(value), "utf8").digest("hex");

const body = {
  schema: "bitcoin-stratigraphy-neutrality-v1",
  issuer: CANONICAL_ORIGIN,
  jwks_url: canonicalUrl("/.well-known/jwks.json"),
  canonicalization: "RFC 8785 JCS",
  signature_format:
    "detached JWS (EdDSA): base64url(JCS(protected header)) + '.' + base64url(JCS(document))",
  signed_excluded_fields: ["signatures"],
  canonical_sha256_excluded_fields: ["signatures", "canonical_sha256"],
  core_principle: "Make doing the right security check easier than skipping it.",
  non_discrimination:
    "No AI agent shall be disadvantaged because of its developer, model provider, organizational affiliation, or economic scale.",
  invariants: {
    zero_pii_zero_custody: {
      scope: "x402 guard, attestation, witness and drift routes",
      local_hashing: true,
      accounts_required: false,
      kyc_required: false,
      payload_retention: "none",
      outside_scope: "Stripe fiat checkout collects the details Stripe and receipt delivery require.",
    },
    strict_offline_verification: {
      package: "@bitcoinstratigraphy/verify",
      verifier_url: canonicalUrl("/static/verify.html"),
      algorithms: ["Ed25519", "SLH-DSA-SHA2-128s (NIST FIPS 205, stateless hash-based)"],
      post_quantum_routes: [
        canonicalUrl("/api/v1/guard/pqc/attest"),
        canonicalUrl("/api/v1/guard/preflight/seal"),
      ],
      phone_home: false,
    },
    self_host_exit_ramp: {
      repository: "https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp",
      license: "AGPL-3.0-only OR LicenseRef-Commercial",
      container: "node:24-slim pinned by digest, dependencies pinned by lockfile",
      files: ["Dockerfile", "SELF_HOST.md", "BUILD_CHECKSUMS.sha256", "sbom.cdx.json"],
      scope: "Stateless guard and verification edition; database-backed routes, Python features and clearing are excluded.",
    },
    multi_rail_independence: {
      rails: [
        "x402 V2 (ordered facilitator failover: Coinbase CDP when configured, then PayAI)",
        "L402 Lightning",
        "Stripe fiat bridge",
        "single-use BIP-84 BTC commercial license waiver",
      ],
      active_facilitators_url: canonicalUrl("/health"),
    },
    economic_covenant: {
      min_yield_bps: covenantArtifact.min_yield_bps,
      price_range_usd: { min: "0.005", max: "0.018", asset: "USDC on Base" },
      covenant_url: canonicalUrl("/.well-known/covenant.json"),
      covenant_sha256: sha256(covenantArtifact),
      audit_url: "https://lumierepaycheck.org",
      audit_scope: "Third-party scoring of paid endpoints; not an audit of source code, custody or this covenant.",
    },
  },
};

export const NEUTRALITY_SHA256 = sha256(body);
export const NEUTRALITY_STATEMENT = Object.freeze({
  ...body,
  canonical_sha256: NEUTRALITY_SHA256,
});
