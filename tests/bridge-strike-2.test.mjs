// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  verify,
} from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";
import { parse as parseYaml } from "../artifacts/api-server/node_modules/yaml/dist/index.js";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const { registerContextPoisoningGuardRoutes } = await load("routes/context-poisoning-guard");
const { registerRugPullGuardRoutes } = await load("routes/rug-pull-guard");
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerAwsBillingX402Routes } = await load("routes/aws-billing-x402");
const { registerCircleBatchedSettlementRoutes } = await load("routes/circle-batched-settlement");
const { registerPaycheckDiscoveryRoutes } = await load("routes/paycheck-discovery");
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerYieldCovenantRoute } = await load("routes/yield-covenant");
const { registerGatewayTelemetryRoute } = await load("routes/gateway-telemetry");
const { registerPublicCors } = await load("middleware/publicCors");
const { gatewayTelemetry } = await load("lib/gateway-telemetry");
const {
  computeAwsBillingEntitlementHmac,
  buildSignedAwsBillingQuote,
} = await load("lib/aws-billing-x402");
const {
  circleBatchLedger,
  computeCircleBatchVoucherHmac,
} = await load("lib/circle-batched-settlement");
const { jcs } = await load("lib/jcs");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const key = generateKeyPairSync("ed25519").privateKey;
const pqcSecretHex = Buffer.from(
  slh_dsa_sha2_128s.keygen(new Uint8Array(randomBytes(48))).secretKey,
).toString("hex");
const pqcEnv = { BS_PQC_SLH_DSA_SECRET_KEY_HEX: pqcSecretHex };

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

async function createBridge2Fixture(t, extraEnv = {}) {
  const facilitator = express();
  facilitator.use(express.json());
  facilitator.get("/supported", (_req, res) =>
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  );
  facilitator.post("/verify", (_req, res) =>
    res.json({ isValid: false, invalidReason: "unpaid" }),
  );
  facilitator.post("/settle", (_req, res) =>
    res.json({ success: false, transaction: "", network: "eip155:8453" }),
  );
  const facilitatorUrl = await listen(t, facilitator);

  const env = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: facilitatorUrl,
    ...extraEnv,
  };

  const app = express();
  registerPublicCors(app);
  registerPaycheckDiscoveryRoutes(app, env);
  registerX402DiscoveryRoutes(app, env);
  registerA2aDiscoveryRoutes(app, key);
  registerYieldCovenantRoute(app, key);
  registerAwsBillingX402Routes(app, key, env);
  registerCircleBatchedSettlementRoutes(app, key, env);
  registerContextPoisoningGuardRoutes(app, key, env);
  registerRugPullGuardRoutes(app, key, env);
  registerPqcAttestRoutes(app, key, env, pqcEnv);
  registerGatewayTelemetryRoute(app);
  const base = await listen(t, app);
  return { base, env };
}

test("Step 1a: POST /api/v1/billing/aws-x402/quote issues JWKS-verifiable Ed25519-signed USD quotes with exact integer micro-USD math and strict 400 validation", async (t) => {
  gatewayTelemetry.resetForTesting();
  const { base } = await createBridge2Fixture(t);
  const jwks = await (await fetch(`${base}/.well-known/jwks.json`)).json();
  const publicKey = createPublicKey({ key: jwks.keys[0], format: "jwk" });

  // Valid quote for context/verify (5000 * 7 = 35000 -> "0.035")
  const accountRef = createHash("sha256").update("aws-acct-test").digest("hex");
  const res = await fetch(`${base}/api/v1/billing/aws-x402/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      route: "/api/v1/guard/context/verify",
      quantity: 7,
      account_ref_sha256: accountRef,
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const doc = await res.json();
  assert.equal(doc.ok, true);
  assert.equal(doc.quote.rail, "AWS_BILLING_X402");
  assert.equal(doc.quote.route, "/api/v1/guard/context/verify");
  assert.equal(doc.quote.quantity, 7);
  assert.equal(doc.quote.unit_price_usd, "0.005");
  assert.equal(doc.quote.total_micro_usd, 35000);
  assert.equal(doc.quote.total_price_usd, "0.035");
  assert.equal(doc.quote.currency, "USD");
  assert.equal(doc.quote.yield_floor_bps, 2100);
  assert.equal(doc.quote.settlement_mode, "quote_only_fail_closed");
  assert.equal(doc.quote.account_ref_sha256, accountRef);
  assert.equal(doc.quote.jwks_uri, "https://bitcoinstratigraphy.com/.well-known/jwks.json");
  assert.equal(doc.signature.alg, "EdDSA");
  assert.equal(doc.signature.kid, jwks.keys[0].kid);
  assert.equal(doc.signature.canonicalization, "RFC8785");

  // Verify jws_compact directly against live JWKS public key
  const [hB64, pB64, sB64] = doc.jws_compact.split(".");
  assert.equal(sB64, doc.signature.sig_base64url);
  assert.equal(
    verify(null, Buffer.from(`${hB64}.${pB64}`, "ascii"), publicKey, Buffer.from(sB64, "base64url")),
    true,
    "jws_compact must verify cryptographically against /.well-known/jwks.json",
  );
  assert.equal(
    createHash("sha256").update(jcs(doc.quote), "utf8").digest("hex"),
    doc.signature.payload_sha256,
  );

  // Valid quote for pqc/attest (15000 * 3 = 45000 -> "0.045")
  const pqcRes = await fetch(`${base}/api/v1/billing/aws-x402/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ route: "/api/v1/guard/pqc/attest", quantity: 3 }),
  });
  assert.equal(pqcRes.status, 200);
  const pqcDoc = await pqcRes.json();
  assert.equal(pqcDoc.quote.unit_price_usd, "0.015");
  assert.equal(pqcDoc.quote.total_micro_usd, 45000);
  assert.equal(pqcDoc.quote.total_price_usd, "0.045");

  // Reject invalid route, out-of-range quantity, and raw non-hex account_ref_sha256 with 400
  for (const badBody of [
    { route: "/api/v1/guard/unknown" },
    { route: "/api/v1/guard/context/verify", quantity: 0 },
    { route: "/api/v1/guard/context/verify", quantity: 100001 },
    { route: "/api/v1/guard/context/verify", account_ref_sha256: "123456789012" },
  ]) {
    const bad = await fetch(`${base}/api/v1/billing/aws-x402/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(badBody),
    });
    assert.equal(bad.status, 400);
  }
});

test("Step 1b: AWS_BILLING_X402 guard verification fails closed (402 + Base USDC fallback) on tampered/expired/unprovisioned quotes and settles cleanly when provisioned", async (t) => {
  gatewayTelemetry.resetForTesting();
  const sampleBody = {
    source_id: "bridge2-aws-test",
    items: [{ id: "c1", source_type: "rag_chunk", content: "Quarterly revenue increased." }],
  };

  // Unprovisioned fixture
  const unprov = await createBridge2Fixture(t);
  const quoteDoc = await (
    await fetch(`${unprov.base}/api/v1/billing/aws-x402/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ route: "/api/v1/guard/context/verify", quantity: 1 }),
    })
  ).json();

  // Unprovisioned -> 402 aws_billing_x402_not_provisioned + Base USDC PAYMENT-REQUIRED fallback
  const unprovRes = await fetch(`${unprov.base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": JSON.stringify({ jws_compact: quoteDoc.jws_compact }),
    },
    body: JSON.stringify(sampleBody),
  });
  assert.equal(unprovRes.status, 402);
  assert.ok(unprovRes.headers.get("payment-required"), "must emit Base USDC PAYMENT-REQUIRED fallback");
  const unprovJson = await unprovRes.json();
  assert.equal(unprovJson.error, "aws_billing_x402_not_provisioned");
  assert.equal(unprovJson.accepts[0].network, "eip155:8453");

  // Tampered JWS -> 402 aws_billing_x402_invalid_quote
  const tamperedJws = `${quoteDoc.jws_compact.slice(0, -4)}AAAA`;
  const tamperedRes = await fetch(`${unprov.base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": JSON.stringify({ jws_compact: tamperedJws }),
    },
    body: JSON.stringify(sampleBody),
  });
  assert.equal(tamperedRes.status, 402);
  assert.equal((await tamperedRes.json()).error, "aws_billing_x402_invalid_quote");

  // Expired quote -> 402 aws_billing_x402_invalid_quote
  const expiredQuote = buildSignedAwsBillingQuote(
    { route: "/api/v1/guard/context/verify", quantity: 1 },
    key,
    {},
    Date.now() - 20 * 60 * 1000,
  );
  const expiredRes = await fetch(`${unprov.base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": JSON.stringify({ jws_compact: expiredQuote.jws_compact }),
    },
    body: JSON.stringify(sampleBody),
  });
  assert.equal(expiredRes.status, 402);
  assert.equal((await expiredRes.json()).error, "aws_billing_x402_invalid_quote");

  // Provisioned fixture with isolated test HMAC secret -> settles 200 with PAYMENT-RESPONSE
  const testSecret = "isolated-bridge2-aws-test-secret-0123456789";
  const prov = await createBridge2Fixture(t, { AWS_BILLING_X402_HMAC_SECRET: testSecret });
  const provQuote = await (
    await fetch(`${prov.base}/api/v1/billing/aws-x402/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ route: "/api/v1/guard/context/verify", quantity: 1 }),
    })
  ).json();
  assert.equal(provQuote.quote.settlement_mode, "active");
  const hmac = computeAwsBillingEntitlementHmac(provQuote.jws_compact, testSecret);

  const settled = await fetch(`${prov.base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": JSON.stringify({
        jws_compact: provQuote.jws_compact,
        entitlement_hmac: hmac,
      }),
    },
    body: JSON.stringify(sampleBody),
  });
  assert.equal(settled.status, 200);
  const pr = JSON.parse(
    Buffer.from(settled.headers.get("payment-response"), "base64").toString("utf8"),
  );
  assert.equal(pr.success, true);
  assert.equal(pr.rail, "AWS_BILLING_X402");
  const body = await settled.json();
  assert.equal(body.ok, true);
  assert.equal(body.verdict, "CLEAN");
});

test("Step 2: Circle batched USDC status, JWKS-verifiable quotes, fail-closed unprovisioned 402, 409 voucher conflict, and zero-echo provisioned settlement", async (t) => {
  gatewayTelemetry.resetForTesting();
  circleBatchLedger.resetForTesting();
  const sampleBody = {
    source_id: "bridge2-circle-test",
    items: [{ id: "c1", source_type: "rag_chunk", content: "Quarterly revenue increased." }],
  };

  // Unprovisioned fixture
  const unprov = await createBridge2Fixture(t);
  const jwks = await (await fetch(`${unprov.base}/.well-known/jwks.json`)).json();
  const publicKey = createPublicKey({ key: jwks.keys[0], format: "jwk" });

  // Status check
  const statusRes = await fetch(`${unprov.base}/api/v1/settlement/circle-batch/status`);
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.headers.get("cache-control"), "no-store");
  const status = await statusRes.json();
  assert.equal(status.ok, true);
  assert.equal(status.rail, "circle_batched_usdc");
  assert.equal(status.network, "eip155:8453");
  assert.equal(status.asset, BASE_USDC);
  assert.equal(status.payTo, PAY_TO);
  assert.equal(status.batch_threshold_usdc, "1.00");
  assert.equal(status.batch_window_seconds, 3600);
  assert.equal(status.yield_floor_bps, 2100);
  assert.equal(status.live_settlement_enabled, false);
  assert.equal(status.pii_collected, false);
  assert.equal(status.payload_custody, false);

  // Quote check + JWKS signature verification
  const quoteRes = await fetch(`${unprov.base}/api/v1/settlement/circle-batch/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ route: "/api/v1/guard/pqc/attest", estimated_calls: 200 }),
  });
  assert.equal(quoteRes.status, 200);
  const quoteDoc = await quoteRes.json();
  assert.equal(quoteDoc.quote.unit_atomic_usdc, "15000");
  assert.equal(quoteDoc.quote.estimated_total_atomic_usdc, "3000000");
  assert.equal(quoteDoc.quote.estimated_total_usdc, "3.000");
  assert.equal(quoteDoc.quote.yield_floor_bps, 2100);
  const [hB64, pB64, sB64] = quoteDoc.jws_compact.split(".");
  assert.equal(
    verify(null, Buffer.from(`${hB64}.${pB64}`, "ascii"), publicKey, Buffer.from(sB64, "base64url")),
    true,
  );

  // Unprovisioned voucher fails closed 402 with Base USDC fallback
  const baseVoucher = {
    scheme: "circle_batched_usdc",
    voucher_id: "cbv-001",
    network: "eip155:8453",
    asset: BASE_USDC,
    payTo: PAY_TO,
    amount: "5000",
    route: "/api/v1/guard/context/verify",
    expires_at: new Date(Date.now() + 600_000).toISOString(),
  };
  const unprovVoucherRes = await fetch(`${unprov.base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Circle-Batch-Voucher": JSON.stringify(baseVoucher),
    },
    body: JSON.stringify(sampleBody),
  });
  assert.equal(unprovVoucherRes.status, 402);
  assert.ok(unprovVoucherRes.headers.get("payment-required"));
  assert.equal((await unprovVoucherRes.json()).error, "circle_batch_settlement_not_provisioned");

  // Provisioned fixture: settles 200, increments pending_voucher_count, and rejects conflicting voucher 409
  const circleSecret = "isolated-bridge2-circle-secret-9876543210";
  const prov = await createBridge2Fixture(t, { CIRCLE_BATCH_SETTLEMENT_SECRET: circleSecret });
  const proofHmac = computeCircleBatchVoucherHmac(baseVoucher, circleSecret);
  const settled = await fetch(`${prov.base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Circle-Batch-Voucher": JSON.stringify({ ...baseVoucher, proof_hmac: proofHmac }),
    },
    body: JSON.stringify(sampleBody),
  });
  assert.equal(settled.status, 200);
  const pr = JSON.parse(
    Buffer.from(settled.headers.get("payment-response"), "base64").toString("utf8"),
  );
  assert.equal(pr.scheme, "circle_batched_usdc");
  assert.equal(pr.success, true);

  const statusAfter = await (
    await fetch(`${prov.base}/api/v1/settlement/circle-batch/status`)
  ).json();
  assert.equal(statusAfter.live_settlement_enabled, true);
  assert.equal(statusAfter.pending_voucher_count, 1);

  // Conflicting amount on same voucher_id -> 409 circle_batch_voucher_conflict
  const conflictingVoucher = { ...baseVoucher, amount: "10000" };
  const conflictRes = await fetch(`${prov.base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Circle-Batch-Voucher": JSON.stringify({
        ...conflictingVoucher,
        proof_hmac: computeCircleBatchVoucherHmac(conflictingVoucher, circleSecret),
      }),
    },
    body: JSON.stringify(sampleBody),
  });
  assert.equal(conflictRes.status, 409);
  assert.equal((await conflictRes.json()).error, "circle_batch_voucher_conflict");
});

test("Step 3: OPTIONS preflight on guard, billing, settlement, and well-known routes returns 204 with explicit Access-Control-Allow-Headers and zero 402", async (t) => {
  const { base } = await createBridge2Fixture(t);
  for (const routePath of [
    "/api/v1/guard/context/verify",
    "/api/v1/guard/pqc/attest",
    "/api/v1/billing/aws-x402/quote",
    "/api/v1/settlement/circle-batch/quote",
    "/.well-known/x402.json",
  ]) {
    const preflight = await fetch(`${base}${routePath}`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://bitcoinstratigraphy.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers":
          "Content-Type, PAYMENT-SIGNATURE, Idempotency-Key, X-AWS-Billing-X402-Token, X-Circle-Batch-Voucher",
      },
    });
    assert.ok(preflight.status === 204 || preflight.status === 200, `${routePath} preflight status`);
    const allowHeaders = preflight.headers.get("access-control-allow-headers") ?? "";
    for (const expected of [
      "Content-Type",
      "PAYMENT-SIGNATURE",
      "X-PAYMENT",
      "Idempotency-Key",
      "X-AWS-Billing-X402-Token",
      "X-Circle-Batch-Voucher",
      "Authorization",
    ]) {
      assert.ok(allowHeaders.includes(expected), `${routePath} missing ${expected} in ${allowHeaders}`);
    }
    const exposeHeaders = preflight.headers.get("access-control-expose-headers") ?? "";
    for (const exposed of [
      "PAYMENT-REQUIRED",
      "PAYMENT-RESPONSE",
      "X-PAYMENT-RESPONSE",
      "Idempotency-Key",
      "Idempotency-Replayed",
    ]) {
      assert.ok(exposeHeaders.includes(exposed), `${routePath} missing exposed ${exposed}`);
    }
  }
});

test("Step 4: Discovery, 402 extensions, covenant rules, telemetry, OpenAPI (< 1 MB), paycheck, and README docs copy link all pass", async (t) => {
  gatewayTelemetry.resetForTesting();
  const { base } = await createBridge2Fixture(t);

  // x402.json < 16 KB + enterprise_settlement_rails
  const x402Text = await (await fetch(`${base}/.well-known/x402.json`)).text();
  assert.ok(Buffer.byteLength(x402Text, "utf8") < 16 * 1024);
  const x402Doc = JSON.parse(x402Text);
  assert.equal(
    x402Doc.enterprise_settlement_rails.aws_billing_x402.quote_url,
    "https://bitcoinstratigraphy.com/api/v1/billing/aws-x402/quote",
  );
  assert.equal(
    x402Doc.enterprise_settlement_rails.circle_batched_usdc.status_url,
    "https://bitcoinstratigraphy.com/api/v1/settlement/circle-batch/status",
  );

  // agent-card.json + enterprise_settlement_rails
  const card = await (await fetch(`${base}/.well-known/agent-card.json`)).json();
  assert.equal(
    card.enterprise_settlement_rails.aws_billing_x402.currency,
    "USD",
  );
  assert.equal(
    card.enterprise_settlement_rails.circle_batched_usdc.network,
    "eip155:8453",
  );

  // 402 challenge advertises extensions.settlement_rails alongside extensions.bazaar
  const unpaid = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_id: "bridge2-402",
      items: [{ id: "1", source_type: "rag_chunk", content: "hello" }],
    }),
  });
  assert.equal(unpaid.status, 402);
  const challenge = JSON.parse(
    Buffer.from(unpaid.headers.get("payment-required"), "base64").toString("utf8"),
  );
  assert.ok(challenge.extensions.bazaar);
  assert.equal(
    challenge.extensions.settlement_rails.info.aws_billing_x402_quote_url,
    "https://bitcoinstratigraphy.com/api/v1/billing/aws-x402/quote",
  );
  assert.equal(
    challenge.extensions.settlement_rails.info.circle_batch_quote_url,
    "https://bitcoinstratigraphy.com/api/v1/settlement/circle-batch/quote",
  );
  assert.equal(
    challenge.extensions.settlement_rails.schema.$schema,
    "https://json-schema.org/draft/2020-12/schema",
  );
  assert.equal(challenge.extensions.settlement_rails.schema.additionalProperties, false);

  // covenant-rules.json lists no unprovisioned rail and preserves 2100 bps floor
  const rulesDoc = await (await fetch(`${base}/.well-known/covenant-rules.json`)).json();
  assert.equal(rulesDoc.qualification_rules.yield_floor_bps, 2100);
  assert.equal(rulesDoc.qualification_rules.eligible_rails.includes("aws_billing_x402"), false);
  assert.equal(rulesDoc.qualification_rules.eligible_rails.includes("circle_batched_usdc"), false);

  // paycheck.json remains untouched with 4 endpoints and 4 requests
  const paycheck = await (await fetch(`${base}/.well-known/paycheck.json`)).json();
  assert.equal(paycheck.endpoints.length, 4);
  assert.equal(Object.keys(paycheck.requests).length, 4);

  // Telemetry exposes new zero-PII counters
  await fetch(`${base}/api/v1/billing/aws-x402/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ route: "/api/v1/guard/context/verify" }),
  });
  await fetch(`${base}/api/v1/settlement/circle-batch/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ route: "/api/v1/guard/context/verify" }),
  });
  const tel = await (await fetch(`${base}/api/v1/telemetry/gateway`)).json();
  assert.equal(tel.pii_collected, false);
  assert.equal(tel.payload_custody, false);
  assert.equal(tel.totals.aws_billing_x402_quotes, 1);
  assert.equal(tel.totals.circle_batch_quotes, 1);
  assert.equal(typeof tel.totals.aws_billing_x402_attempts, "number");
  assert.equal(typeof tel.totals.circle_batch_attempts, "number");

  // OpenAPI documents all 3 new paths and stays < 1 MB
  const oas = parseYaml(readFileSync(path.join(root, "lib/api-spec/openapi.yaml"), "utf8"));
  assert.ok(Buffer.byteLength(JSON.stringify(oas), "utf8") < 1024 * 1024);
  assert.ok(oas.paths["/v1/billing/aws-x402/quote"]?.post?.responses?.["200"]);
  assert.ok(oas.paths["/v1/settlement/circle-batch/quote"]?.post?.responses?.["200"]);
  assert.ok(oas.paths["/v1/settlement/circle-batch/status"]?.get?.responses?.["200"]);

  // README.md includes 1-line copy-ready docs link right above ## 1-Line Installation
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  assert.ok(
    readme.includes(
      "> **One-click Copy buttons:** For clipboard-ready JSON configs and SDK snippets without mobile copy/paste truncation, copy directly from [https://bitcoinstratigraphy.com/docs](https://bitcoinstratigraphy.com/docs).",
    ),
  );
});
