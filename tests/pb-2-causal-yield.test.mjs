// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { parse as parseYaml } from "../artifacts/api-server/node_modules/yaml/dist/index.js";
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const { registerContextPoisoningGuardRoutes } = await load(
  "routes/context-poisoning-guard",
);
const { registerRugPullGuardRoutes } = await load("routes/rug-pull-guard");
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerPreflightSealRoutes } = await load("routes/preflight-seal");
const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
const { registerGatewayTelemetryRoute } = await load("routes/gateway-telemetry");
const { registerAwsBillingX402Routes } = await load("routes/aws-billing-x402");
const { buildSignedAwsBillingQuote, computeAwsBillingEntitlementHmac } = await load(
  "lib/aws-billing-x402",
);
const { verifyCausalChain } = await load("lib/causal-yield-receipt");
const { gatewayTelemetry } = await load("lib/gateway-telemetry");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const classicalKey = generateKeyPairSync("ed25519").privateKey;
const pqcKeys = slh_dsa_sha2_128s.keygen(Buffer.alloc(48, 0x4c));
const pqcEnv = {
  BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(pqcKeys.secretKey).toString("hex"),
  BS_PQC_SLH_DSA_KID: "pqc-pb2-kid-1",
};

const CLEAN_MANIFEST = {
  server_id: "pb2-mcp-server",
  tools: [
    {
      name: "stratigraphy.list",
      description: "List archived Bitcoin stratigraphy snapshots.",
      inputSchema: { type: "object", properties: {} },
    },
  ],
};

const CLEAN_CONTEXT = {
  source_id: "pb2-rag-source",
  items: [
    {
      id: "chunk-1",
      source_type: "rag_chunk",
      content: "Quarterly treasury reconciliation completed with zero variance.",
    },
  ],
};

async function listen(t, app) {
  const srv = app.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        srv.close(resolve);
        srv.closeAllConnections();
      }),
  );
  return `http://127.0.0.1:${srv.address().port}`;
}

test("PB-2 Step 1: backward compatibility, pre-payment 400 validation, 4-step causal chain R0->R1->R2->R3, tamper detection, and Idempotency-Key 409 conflict", async (t) => {
  gatewayTelemetry.resetForTesting();
  const app = express();
  registerA2aDiscoveryRoutes(app, classicalKey);
  registerContextPoisoningGuardRoutes(app, classicalKey, {});
  registerRugPullGuardRoutes(app, classicalKey, {});
  registerPqcAttestRoutes(app, classicalKey, {}, pqcEnv);
  registerPreflightSealRoutes(app, classicalKey, {}, pqcEnv);
  registerGatewayTelemetryRoute(app);
  const base = await listen(t, app);

  const jwks = await (await fetch(`${base}/.well-known/jwks.json`)).json();
  const pubKey = createPublicKey({ key: jwks.keys[0], format: "jwk" });

  // Pre-payment HTTP 400 validation on malformed causal/yield metadata
  for (const [body, expectedError] of [
    [{ ...CLEAN_CONTEXT, parent_receipt_hash: "not-hex" }, "invalid_parent_receipt_hash"],
    [{ ...CLEAN_CONTEXT, yield_beneficiary_sha256: "0x1234" }, "invalid_yield_beneficiary_sha256"],
    [{ ...CLEAN_CONTEXT, chain_depth: 1 }, "chain_depth_requires_parent_receipt_hash"],
    [
      { ...CLEAN_CONTEXT, parent_receipt_hash: "a".repeat(64), chain_depth: 0 },
      "parent_receipt_hash_requires_positive_chain_depth",
    ],
  ]) {
    const res = await fetch(`${base}/api/v1/guard/context/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.equal(json.error, expectedError);
  }

  // R0 (manifest/pin) — omitted parent_receipt_hash & yield_beneficiary_sha256 (backward compatibility)
  const r0Res = await fetch(`${base}/api/v1/guard/manifest/pin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(CLEAN_MANIFEST),
  });
  assert.equal(r0Res.status, 200);
  const r0 = await r0Res.json();
  assert.equal(r0.ok, true);
  assert.equal(r0.causal_chain.schema_version, "bs.causal.v1");
  assert.equal(r0.causal_chain.chain_depth, 0);
  assert.equal(r0.causal_chain.parent_receipt_hash, null);
  assert.equal(r0.yield_receipt.schema_version, "bs.yield.v1");
  assert.equal(r0.yield_receipt.eligible, false);
  assert.equal(r0.yield_receipt.ineligible_reason, "unsettled_or_dormant_mode");
  assert.equal(r0.yield_receipt.accrued_yield_micro_usd, 0);
  assert.equal(r0.yield_receipt.accrued_yield_usd, "0.000000");

  // R1 (context/verify) linked to R0 with Idempotency-Key
  const idemKey = "pb2-idem-key-0001";
  const r1Payload = {
    ...CLEAN_CONTEXT,
    parent_receipt_hash: r0.causal_chain.receipt_hash,
    chain_depth: 1,
  };
  const r1Res = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idemKey,
    },
    body: JSON.stringify(r1Payload),
  });
  assert.equal(r1Res.status, 200);
  const r1 = await r1Res.json();
  assert.equal(r1.causal_chain.chain_depth, 1);
  assert.equal(r1.causal_chain.parent_receipt_hash, r0.causal_chain.receipt_hash);

  // Mutating parent_receipt_hash under same Idempotency-Key fails closed with HTTP 409 Conflict
  const conflictRes = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idemKey,
    },
    body: JSON.stringify({
      ...r1Payload,
      parent_receipt_hash: "f".repeat(64),
    }),
  });
  assert.equal(conflictRes.status, 409);

  // R2 (preflight/seal) linked to R1
  const r2Res = await fetch(`${base}/api/v1/guard/preflight/seal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      manifest: CLEAN_MANIFEST,
      context: CLEAN_CONTEXT,
      parent_receipt_hash: r1.causal_chain.receipt_hash,
      chain_depth: 2,
    }),
  });
  assert.equal(r2Res.status, 200);
  const r2 = await r2Res.json();
  assert.equal(r2.causal_chain.chain_depth, 2);
  assert.equal(r2.causal_chain.parent_receipt_hash, r1.causal_chain.receipt_hash);

  // R3 (pqc/attest) linked to R2
  const r3Res = await fetch(`${base}/api/v1/guard/pqc/attest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      artifact_sha256: r2.receipt.preflight_bundle_sha256,
      artifact_type: "agent_decision",
      parent_receipt_hash: r2.causal_chain.receipt_hash,
      chain_depth: 3,
    }),
  });
  assert.equal(r3Res.status, 200);
  const r3 = await r3Res.json();
  assert.equal(r3.causal_chain.chain_depth, 3);
  assert.equal(r3.causal_chain.parent_receipt_hash, r2.causal_chain.receipt_hash);

  // Pure offline verification of full 4-step chain R0 -> R1 -> R2 -> R3
  const verified = verifyCausalChain([r0, r1, r2, r3], pubKey);
  assert.equal(verified.valid, true, JSON.stringify(verified.errors));
  assert.equal(verified.verified_depth, 4);

  // Tamper checks: parent_receipt_hash, chain_depth, accrued_yield_micro_usd, and signature
  const tamperedParent = structuredClone([r0, r1, r2, r3]);
  tamperedParent[2].causal_chain.parent_receipt_hash = "0".repeat(64);
  assert.equal(verifyCausalChain(tamperedParent, pubKey).valid, false);

  const tamperedDepth = structuredClone([r0, r1, r2, r3]);
  tamperedDepth[1].causal_chain.chain_depth = 9;
  assert.equal(verifyCausalChain(tamperedDepth, pubKey).valid, false);

  const tamperedYield = structuredClone([r0, r1, r2, r3]);
  tamperedYield[2].yield_receipt.accrued_yield_micro_usd = 99999;
  assert.equal(verifyCausalChain(tamperedYield, pubKey).valid, false);

  const tamperedSig = structuredClone([r0, r1, r2, r3]);
  tamperedSig[3].causal_chain.signature.sig_base64url = "A".repeat(86);
  assert.equal(verifyCausalChain(tamperedSig, pubKey).valid, false);

  // Zero-PII telemetry counters incremented cleanly
  const telem = await (await fetch(`${base}/api/v1/telemetry/gateway`)).json();
  assert.equal(telem.pii_collected, false);
  assert.equal(telem.payload_custody, false);
  assert.equal(telem.totals.causal_chained_calls, 3);
  assert.equal(telem.totals.yield_receipts_issued, 4);
  assert.equal(telem.totals.yield_receipts_ineligible, 4);
});

test("PB-2 Step 2: exact 2100 bps integer micro-USD yield accounting across all 3 tiers (5000->1050, 15000->3150, 18000->3780), missing beneficiary fail-loud, and discovery size bounds", async (t) => {
  gatewayTelemetry.resetForTesting();
  const awsSecret = "test-pb2-aws-hmac-secret-32bytes!";
  const paidEnv = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: "http://127.0.0.1:9",
    AWS_BILLING_X402_HMAC_SECRET: awsSecret,
  };

  const app = express();
  registerA2aDiscoveryRoutes(app, classicalKey);
  registerX402DiscoveryRoutes(app, paidEnv);
  registerAwsBillingX402Routes(app, classicalKey, paidEnv);
  registerContextPoisoningGuardRoutes(app, classicalKey, paidEnv);
  registerPqcAttestRoutes(app, classicalKey, paidEnv, pqcEnv);
  registerPreflightSealRoutes(app, classicalKey, paidEnv, pqcEnv);
  registerGatewayTelemetryRoute(app);
  const base = await listen(t, app);

  const jwks = await (await fetch(`${base}/.well-known/jwks.json`)).json();
  const pubKey = createPublicKey({ key: jwks.keys[0], format: "jwk" });
  const beneficiary = "e".repeat(64);

  const makeAwsHeader = (route) => {
    const signedQuote = buildSignedAwsBillingQuote(
      { route, quantity: 1 },
      classicalKey,
      paidEnv,
    );
    return JSON.stringify({
      jws_compact: signedQuote.jws_compact,
      entitlement_hmac: computeAwsBillingEntitlementHmac(
        signedQuote.jws_compact,
        awsSecret,
      ),
    });
  };

  // Tier 1: $0.005 (5000 micro-USD) -> 1050 micro-USD ("0.001050")
  const t1Res = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": makeAwsHeader("/api/v1/guard/context/verify"),
    },
    body: JSON.stringify({
      ...CLEAN_CONTEXT,
      yield_beneficiary_sha256: beneficiary,
    }),
  });
  assert.equal(t1Res.status, 200);
  const t1 = await t1Res.json();
  assert.equal(t1.yield_receipt.eligible, true);
  assert.equal(t1.yield_receipt.ineligible_reason, null);
  assert.equal(t1.yield_receipt.settlement_rail, "aws_billing_x402");
  assert.equal(t1.yield_receipt.gross_fee_micro_usd, 5000);
  assert.equal(t1.yield_receipt.accrued_yield_micro_usd, 1050);
  assert.equal(t1.yield_receipt.accrued_yield_usd, "0.001050");

  // Tier 2: $0.015 (15000 micro-USD) -> 3150 micro-USD ("0.003150")
  const t2Res = await fetch(`${base}/api/v1/guard/pqc/attest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": makeAwsHeader("/api/v1/guard/pqc/attest"),
    },
    body: JSON.stringify({
      artifact_sha256: "a".repeat(64),
      artifact_type: "mcp_manifest",
      parent_receipt_hash: t1.causal_chain.receipt_hash,
      chain_depth: 1,
      yield_beneficiary_sha256: beneficiary,
    }),
  });
  assert.equal(t2Res.status, 200);
  const t2 = await t2Res.json();
  assert.equal(t2.yield_receipt.eligible, true);
  assert.equal(t2.yield_receipt.gross_fee_micro_usd, 15000);
  assert.equal(t2.yield_receipt.accrued_yield_micro_usd, 3150);
  assert.equal(t2.yield_receipt.accrued_yield_usd, "0.003150");

  // Tier 3: $0.018 (18000 micro-USD) -> 3780 micro-USD ("0.003780")
  const t3Res = await fetch(`${base}/api/v1/guard/preflight/seal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": makeAwsHeader("/api/v1/guard/preflight/seal"),
    },
    body: JSON.stringify({
      manifest: CLEAN_MANIFEST,
      context: CLEAN_CONTEXT,
      parent_receipt_hash: t2.causal_chain.receipt_hash,
      chain_depth: 2,
      yield_beneficiary_sha256: beneficiary,
    }),
  });
  assert.equal(t3Res.status, 200);
  const t3 = await t3Res.json();
  assert.equal(t3.yield_receipt.eligible, true);
  assert.equal(t3.yield_receipt.gross_fee_micro_usd, 18000);
  assert.equal(t3.yield_receipt.accrued_yield_micro_usd, 3780);
  assert.equal(t3.yield_receipt.accrued_yield_usd, "0.003780");

  // Verify entire paid 3-step chain offline: 1050 + 3150 + 3780 = 7980 micro-USD
  const paidChainCheck = verifyCausalChain([t1, t2, t3], pubKey);
  assert.equal(paidChainCheck.valid, true, JSON.stringify(paidChainCheck.errors));
  assert.equal(paidChainCheck.verified_depth, 3);
  assert.equal(paidChainCheck.total_accrued_yield_micro_usd, 7980);

  // Settled qualifying rail WITHOUT beneficiary binding -> fail loud missing_beneficiary_binding
  const noBenRes = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": makeAwsHeader("/api/v1/guard/context/verify"),
    },
    body: JSON.stringify(CLEAN_CONTEXT),
  });
  assert.equal(noBenRes.status, 200);
  const noBen = await noBenRes.json();
  assert.equal(noBen.yield_receipt.eligible, false);
  assert.equal(noBen.yield_receipt.ineligible_reason, "missing_beneficiary_binding");
  assert.equal(noBen.yield_receipt.accrued_yield_micro_usd, 0);

  // Telemetry & discovery bounds
  const telem = await (await fetch(`${base}/api/v1/telemetry/gateway`)).json();
  assert.equal(telem.totals.yield_receipts_eligible, 3);
  assert.equal(telem.totals.yield_receipts_ineligible, 1);

  const x402Text = await (await fetch(`${base}/.well-known/x402.json`)).text();
  assert.ok(Buffer.byteLength(x402Text, "utf8") < 16 * 1024);

  const oas = parseYaml(
    readFileSync(path.join(root, "lib/api-spec/openapi.yaml"), "utf8"),
  );
  assert.ok(Buffer.byteLength(JSON.stringify(oas), "utf8") < 1024 * 1024);
});
