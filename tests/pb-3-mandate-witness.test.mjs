// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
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

const { registerMandateWitnessRoutes } = await load("routes/mandate-witness");
const { registerPreflightSealRoutes } = await load("routes/preflight-seal");
const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
const { registerPaycheckDiscoveryRoutes } = await load(
  "routes/paycheck-discovery",
);
const { registerYieldCovenantRoute } = await load("routes/yield-covenant");
const { registerGatewayTelemetryRoute } = await load("routes/gateway-telemetry");
const { registerAwsBillingX402Routes } = await load("routes/aws-billing-x402");
const { registerCircleBatchedSettlementRoutes } = await load(
  "routes/circle-batched-settlement",
);
const { registerPublicCors } = await load("middleware/publicCors");
const { buildSignedAwsBillingQuote, computeAwsBillingEntitlementHmac } =
  await load("lib/aws-billing-x402");
const { jcs } = await load("lib/jcs");
const { verifyMandateWitness } = await load("lib/mandate-witness");
const { gatewayTelemetry } = await load("lib/gateway-telemetry");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const classicalKey = generateKeyPairSync("ed25519").privateKey;
const pqcKeys = slh_dsa_sha2_128s.keygen(Buffer.alloc(48, 0x5d));
const pqcEnv = {
  BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(pqcKeys.secretKey).toString("hex"),
  BS_PQC_SLH_DSA_KID: "pqc-pb3-kid-1",
};

function makeCounterpartyKey() {
  const pair = generateKeyPairSync("ed25519");
  const jwk = pair.publicKey.export({ format: "jwk" });
  return {
    privateKey: pair.privateKey,
    publicKeyBase64url: jwk.x,
  };
}

function makeBaseMandate(overrides = {}) {
  return {
    schema_version: "bs.mandate.v1",
    mandate_id: "mnd_2030_pb3_test_0001",
    protocol: "x402",
    buyer_ref_sha256: "a".repeat(64),
    seller_ref_sha256: "b".repeat(64),
    terms_sha256: "c".repeat(64),
    spend_cap: {
      max_amount_micro_usd: 500000,
      currency: "USDC",
      max_amount_atomic: "500000",
      expires_at: "2030-01-01T00:00:00.000Z",
    },
    privacy_bounds: {
      zero_pii: true,
      payload_custody: "none",
      allowed_retention_seconds: 0,
    },
    ...overrides,
  };
}

function signMandateCounterparty(mandate, counterpartyKey) {
  const canonical = {
    schema_version: mandate.schema_version ?? "bs.mandate.v1",
    mandate_id: mandate.mandate_id,
    protocol: mandate.protocol,
    buyer_ref_sha256: mandate.buyer_ref_sha256,
    seller_ref_sha256: mandate.seller_ref_sha256,
    terms_sha256: mandate.terms_sha256,
    spend_cap: mandate.spend_cap,
    privacy_bounds: mandate.privacy_bounds,
  };
  const bytes = Buffer.from(jcs(canonical), "utf8");
  return {
    alg: "EdDSA",
    public_key_base64url: counterpartyKey.publicKeyBase64url,
    sig_base64url: sign(null, bytes, counterpartyKey.privateKey).toString(
      "base64url",
    ),
  };
}

async function listen(t, app) {
  const srv = app.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => srv.close());
  return `http://127.0.0.1:${srv.address().port}`;
}

test("PB-3 Step 1 & Step 2: MIT schema, pre-payment fail-closed 400s, x402 402 challenge, dual-signature witness + PB-2 chaining + tamper rejection", async (t) => {
  gatewayTelemetry.resetForTesting();
  const buyerKey = makeCounterpartyKey();
  const sellerKey = makeCounterpartyKey();

  // 1. Paid x402 app (for pre-payment 400 + 402 challenge + AWS/Circle quotes + CORS + discovery)
  const facilitatorApp = express();
  facilitatorApp.get("/supported", (_req, res) => {
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    });
  });
  const facilitatorUrl = await listen(t, facilitatorApp);

  const paidApp = express();
  registerPublicCors(paidApp);
  const paidEnv = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: facilitatorUrl,
    AWS_BILLING_X402_HMAC_SECRET: "pb3-aws-test-secret-32-chars-min!!",
  };
  registerA2aDiscoveryRoutes(paidApp, classicalKey);
  registerX402DiscoveryRoutes(paidApp, paidEnv);
  registerPaycheckDiscoveryRoutes(paidApp);
  registerYieldCovenantRoute(paidApp, classicalKey);
  registerGatewayTelemetryRoute(paidApp);
  registerMandateWitnessRoutes(paidApp, classicalKey, paidEnv, pqcEnv);
  registerPreflightSealRoutes(paidApp, classicalKey, {}, pqcEnv);
  registerAwsBillingX402Routes(paidApp, classicalKey, paidEnv);
  registerCircleBatchedSettlementRoutes(paidApp, classicalKey, paidEnv);
  const paidBase = await listen(t, paidApp);

  // 1a. GET /schemas/bs.mandate.v1.json (free MIT Draft 2020-12 JSON Schema)
  const schemaRes = await fetch(`${paidBase}/schemas/bs.mandate.v1.json`);
  assert.equal(schemaRes.status, 200);
  assert.match(
    schemaRes.headers.get("content-type") ?? "",
    /application\/schema\+json/i,
  );
  const schemaDoc = await schemaRes.json();
  assert.equal(
    schemaDoc.$schema,
    "https://json-schema.org/draft/2020-12/schema",
  );
  assert.equal(
    schemaDoc.$id,
    "https://bitcoinstratigraphy.com/schemas/bs.mandate.v1.json",
  );
  assert.equal(schemaDoc["x-license"], "MIT");
  assert.equal(schemaDoc["x-spdx-license-identifier"], "MIT");

  // 1b. Pre-payment fail-closed HTTP 400 validation cases (must NEVER return 402!)
  const tamperedSellerSig = signMandateCounterparty(makeBaseMandate(), sellerKey);
  tamperedSellerSig.sig_base64url =
    (tamperedSellerSig.sig_base64url[0] === "A" ? "B" : "A") +
    tamperedSellerSig.sig_base64url.slice(1);

  const invalidCases = [
    ["missing required hashes", { mandate_id: "mnd_missing_001", protocol: "x402" }],
    ["non-hex buyer_ref_sha256", makeBaseMandate({ buyer_ref_sha256: "not-hex" })],
    ["non-hex seller_ref_sha256", makeBaseMandate({ seller_ref_sha256: "G".repeat(64) })],
    ["non-hex terms_sha256", makeBaseMandate({ terms_sha256: "1234" })],
    [
      "expired spend_cap.expires_at",
      makeBaseMandate({
        spend_cap: {
          max_amount_micro_usd: 1000,
          currency: "USDC",
          expires_at: "2020-01-01T00:00:00.000Z",
        },
      }),
    ],
    [
      "privacy_bounds.zero_pii false",
      makeBaseMandate({
        privacy_bounds: {
          zero_pii: false,
          payload_custody: "none",
          allowed_retention_seconds: 0,
        },
      }),
    ],
    [
      "payload_custody !== none",
      makeBaseMandate({
        privacy_bounds: {
          zero_pii: true,
          payload_custody: "transient",
          allowed_retention_seconds: 0,
        },
      }),
    ],
    [
      "tampered seller counterparty signature",
      makeBaseMandate({
        counterparty_signatures: { seller: tamperedSellerSig },
      }),
    ],
    [
      "malformed PB-2 parent_receipt_hash",
      { ...makeBaseMandate(), parent_receipt_hash: "bad-parent" },
    ],
  ];

  for (const [label, body] of invalidCases) {
    const res = await fetch(`${paidBase}/api/v1/witness/mandate/seal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 400, `Expected pre-payment 400 for: ${label}`);
    const errBody = await res.json();
    assert.equal(errBody.ok, false);
    assert.equal(errBody.allow_execution, false);
  }

  // 1c. Unpaid valid bs.mandate.v1 request -> HTTP 402 with x402 v2 Base USDC 15000 atomic challenge
  const unpaidRes = await fetch(`${paidBase}/api/v1/witness/mandate/seal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(makeBaseMandate()),
  });
  assert.equal(unpaidRes.status, 402);
  const payReqHeader = unpaidRes.headers.get("payment-required");
  assert.ok(payReqHeader, "Missing PAYMENT-REQUIRED header");
  const challenge = JSON.parse(
    Buffer.from(payReqHeader, "base64").toString("utf8"),
  );
  assert.equal(challenge.x402Version, 2);
  assert.equal(challenge.accepts[0].network, "eip155:8453");
  assert.equal(challenge.accepts[0].amount, "15000");
  assert.ok(challenge.extensions.bazaar, "Missing extensions.bazaar");
  assert.equal(
    challenge.extensions.bazaar.schema.$schema,
    "https://json-schema.org/draft/2020-12/schema",
  );
  assert.ok(
    challenge.extensions.settlement_rails?.info?.aws_billing_x402_quote_url,
    "Missing extensions.settlement_rails.info.aws_billing_x402_quote_url",
  );
  assert.ok(
    challenge.extensions.settlement_rails?.info?.circle_batch_quote_url,
    "Missing extensions.settlement_rails.info.circle_batch_quote_url",
  );
  assert.equal(
    challenge.extensions.settlement_rails?.schema?.$schema,
    "https://json-schema.org/draft/2020-12/schema",
  );

  // 2. Settled execution via isolated AWS_BILLING_X402 test secret + chained to real PB-1 preflight/seal
  const preflightRes = await fetch(`${paidBase}/api/v1/guard/preflight/seal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      context: {
        source_id: "pb3-chain-parent",
        items: [
          {
            id: "chunk-1",
            source_type: "rag_chunk",
            content: "All procurement constraints satisfied cleanly.",
          },
        ],
      },
    }),
  });
  assert.equal(preflightRes.status, 200);
  const preflightBody = await preflightRes.json();
  const parentHash = preflightBody.causal_chain.receipt_hash;
  assert.match(parentHash, /^[a-f0-9]{64}$/);

  const signedQuote = buildSignedAwsBillingQuote(
    { route: "/api/v1/witness/mandate/seal", quantity: 1 },
    classicalKey,
    paidEnv,
  );
  const awsToken = JSON.stringify({
    jws_compact: signedQuote.jws_compact,
    entitlement_hmac: computeAwsBillingEntitlementHmac(
      signedQuote.jws_compact,
      paidEnv.AWS_BILLING_X402_HMAC_SECRET,
    ),
  });

  const baseMandate = makeBaseMandate();
  const beneficiary = "d".repeat(64);
  const fullPayload = {
    ...baseMandate,
    counterparty_signatures: {
      buyer: signMandateCounterparty(baseMandate, buyerKey),
      seller: signMandateCounterparty(baseMandate, sellerKey),
    },
    parent_receipt_hash: parentHash,
    chain_depth: 1,
    yield_beneficiary_sha256: beneficiary,
  };

  const idempKey = "pb3-idem-key-0001";
  const sealedRes = await fetch(`${paidBase}/api/v1/witness/mandate/seal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": awsToken,
      "Idempotency-Key": idempKey,
    },
    body: JSON.stringify(fullPayload),
  });
  assert.equal(sealedRes.status, 200);
  assert.equal(
    sealedRes.headers.get("x-stratigraphy-mandate-verdict"),
    "SEALED",
  );
  const sealedBody = await sealedRes.json();

  assert.equal(sealedBody.ok, true);
  assert.equal(sealedBody.verdict, "SEALED");
  assert.equal(sealedBody.witness.schema_version, "bs.mandate.witness.v1");
  assert.equal(sealedBody.witness.license, "MIT");
  assert.equal(sealedBody.witness.counterparty_verification.buyer_verified, true);
  assert.equal(
    sealedBody.witness.counterparty_verification.seller_verified,
    true,
  );
  assert.equal(
    sealedBody.witness.bitcoin_time_anchor.anchor_protocol,
    "rfc6962_ots_bitcoin",
  );
  assert.equal(
    sealedBody.witness.bitcoin_time_anchor.ots_calendar_status,
    "queued_for_bitcoin_anchor",
  );
  assert.equal(sealedBody.causal_chain.parent_receipt_hash, parentHash);
  assert.equal(sealedBody.causal_chain.chain_depth, 1);
  assert.equal(sealedBody.yield_receipt.eligible, true);
  assert.equal(sealedBody.yield_receipt.gross_fee_micro_usd, 15000);
  assert.equal(sealedBody.yield_receipt.accrued_yield_micro_usd, 3150);
  assert.equal(sealedBody.yield_receipt.accrued_yield_usd, "0.003150");
  assert.equal(sealedBody.yield_receipt.yield_floor_bps, 2100);

  // Verify against live GET /.well-known/jwks.json + PQC public key
  const jwksDoc = await (await fetch(`${paidBase}/.well-known/jwks.json`)).json();
  const jwksPubKey = createPublicKey({ key: jwksDoc.keys[0], format: "jwk" });
  const verified = verifyMandateWitness(
    sealedBody,
    jwksPubKey,
    pqcKeys.publicKey,
  );
  assert.equal(verified.valid, true, `Errors: ${verified.errors.join(", ")}`);
  assert.equal(verified.ed25519_valid, true);
  assert.equal(verified.fips_205_valid, true);
  assert.equal(verified.mandate_sha256, sealedBody.witness.mandate_sha256);
  assert.equal(
    verified.rfc6962_leaf_sha256,
    sealedBody.witness.bitcoin_time_anchor.rfc6962_leaf_sha256,
  );

  // Tamper checks (must all fail closed: valid === false)
  const tamperAmount = structuredClone(sealedBody);
  tamperAmount.witness.mandate.spend_cap.max_amount_micro_usd = 999999;
  assert.equal(
    verifyMandateWitness(tamperAmount, jwksPubKey, pqcKeys.publicKey).valid,
    false,
  );

  const tamperTerms = structuredClone(sealedBody);
  tamperTerms.witness.mandate.terms_sha256 = "f".repeat(64);
  assert.equal(
    verifyMandateWitness(tamperTerms, jwksPubKey, pqcKeys.publicKey).valid,
    false,
  );

  const tamperLeaf = structuredClone(sealedBody);
  tamperLeaf.witness.bitcoin_time_anchor.rfc6962_leaf_sha256 = "0".repeat(64);
  assert.equal(
    verifyMandateWitness(tamperLeaf, jwksPubKey, pqcKeys.publicKey).valid,
    false,
  );

  const tamperEd = structuredClone(sealedBody);
  tamperEd.signatures.ed25519.sig_base64url =
    (tamperEd.signatures.ed25519.sig_base64url[0] === "A" ? "B" : "A") +
    tamperEd.signatures.ed25519.sig_base64url.slice(1);
  const edCheck = verifyMandateWitness(tamperEd, jwksPubKey, pqcKeys.publicKey);
  assert.equal(edCheck.valid, false);
  assert.equal(edCheck.ed25519_valid, false);

  const tamperPqc = structuredClone(sealedBody);
  tamperPqc.signatures.slh_dsa_sha2_128s.sig_base64url =
    (tamperPqc.signatures.slh_dsa_sha2_128s.sig_base64url[0] === "A" ? "B" : "A") +
    tamperPqc.signatures.slh_dsa_sha2_128s.sig_base64url.slice(1);
  const pqcCheck = verifyMandateWitness(
    tamperPqc,
    jwksPubKey,
    pqcKeys.publicKey,
  );
  assert.equal(pqcCheck.valid, false);
  assert.equal(pqcCheck.fips_205_valid, false);

  // 3. Idempotency-Key replay (200 + Idempotency-Replayed: true) & mutation (409 Conflict)
  const replayRes = await fetch(`${paidBase}/api/v1/witness/mandate/seal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempKey,
    },
    body: JSON.stringify(fullPayload),
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.headers.get("idempotency-replayed"), "true");

  const mutatedMandate = makeBaseMandate({
    spend_cap: {
      max_amount_micro_usd: 750000,
      currency: "USDC",
      max_amount_atomic: "750000",
      expires_at: "2030-01-01T00:00:00.000Z",
    },
  });
  const conflictRes = await fetch(`${paidBase}/api/v1/witness/mandate/seal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempKey,
    },
    body: JSON.stringify(mutatedMandate),
  });
  assert.equal(conflictRes.status, 409);

  // 4. AWS_BILLING_X402 quote (quantity 100 -> 1.500 USD / 1500000 micro-USD), Circle quote, CORS preflight
  const awsQuoteRes = await fetch(`${paidBase}/api/v1/billing/aws-x402/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      route: "/api/v1/witness/mandate/seal",
      quantity: 100,
    }),
  });
  assert.equal(awsQuoteRes.status, 200);
  const awsQuote = await awsQuoteRes.json();
  assert.equal(awsQuote.quote.unit_price_usd, "0.015");
  assert.equal(awsQuote.quote.total_price_usd, "1.500");
  assert.equal(awsQuote.quote.total_micro_usd, 1500000);

  const circleQuoteRes = await fetch(
    `${paidBase}/api/v1/settlement/circle-batch/quote`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        route: "/api/v1/witness/mandate/seal",
        estimated_calls: 10,
      }),
    },
  );
  assert.equal(circleQuoteRes.status, 200);
  const circleQuote = await circleQuoteRes.json();
  assert.equal(circleQuote.quote.estimated_total_atomic_usdc, "150000");

  const corsRes = await fetch(`${paidBase}/api/v1/witness/mandate/seal`, {
    method: "OPTIONS",
    headers: { Origin: "https://bitcoinstratigraphy.com" },
  });
  assert.equal(corsRes.status, 200);
  const allowHeaders = corsRes.headers.get("access-control-allow-headers") ?? "";
  assert.match(allowHeaders, /PAYMENT-SIGNATURE/);
  assert.match(allowHeaders, /X-AWS-Billing-X402-Token/);
  assert.match(allowHeaders, /X-Circle-Batch-Voucher/);

  // 5. Discovery, covenant-rules, telemetry, paycheck untouched, and OpenAPI size bounds
  const x402Text = await (
    await fetch(`${paidBase}/.well-known/x402.json`)
  ).text();
  assert.ok(
    Buffer.byteLength(x402Text, "utf8") < 16384,
    `x402.json exceeded 16 KB: ${Buffer.byteLength(x402Text, "utf8")}`,
  );
  const x402Doc = JSON.parse(x402Text);
  assert.equal(x402Doc.resources.length, 7);
  const witnessResource = x402Doc.resources.find((r) =>
    r.url.endsWith("/api/v1/witness/mandate/seal"),
  );
  assert.ok(witnessResource);
  assert.equal(witnessResource.accepts[0].amount, "15000");

  const agentCard = await (
    await fetch(`${paidBase}/.well-known/agent-card.json`)
  ).json();
  assert.equal(
    agentCard.mandate_schema_url,
    "https://bitcoinstratigraphy.com/schemas/bs.mandate.v1.json",
  );
  assert.equal(
    agentCard.mandate_witness_url,
    "https://bitcoinstratigraphy.com/api/v1/witness/mandate/seal",
  );

  const covenantRules = await (
    await fetch(`${paidBase}/.well-known/covenant-rules.json`)
  ).json();
  assert.ok(
    covenantRules.qualification_rules.eligible_routes.includes(
      "/api/v1/witness/mandate/seal",
    ),
  );
  assert.equal(covenantRules.qualification_rules.yield_floor_bps, 2100);

  const paycheck = await (
    await fetch(`${paidBase}/.well-known/paycheck.json`)
  ).json();
  assert.equal(paycheck.endpoints.length, 4);

  const telemetry = await (
    await fetch(`${paidBase}/api/v1/telemetry/gateway`)
  ).json();
  assert.equal(telemetry.pii_collected, false);
  assert.equal(telemetry.payload_custody, false);
  assert.ok(telemetry.totals.mandate_witness_seals >= 1);
  assert.ok(telemetry.totals.mandate_counterparty_verified >= 1);

  const spec = parseYaml(
    readFileSync(path.join(root, "lib/api-spec/openapi.yaml"), "utf8"),
  );
  assert.ok(spec.paths["/schemas/bs.mandate.v1.json"]?.get);
  assert.ok(spec.paths["/v1/witness/mandate/seal"]?.post);
  assert.ok(
    Buffer.byteLength(JSON.stringify(spec), "utf8") < 1024 * 1024,
    "OpenAPI JSON must stay under 1 MB",
  );

  // Permanent PB-4 regression guard: production reverse proxy MUST route /schemas to api-server
  const apiToml = readFileSync(
    path.join(root, "artifacts/api-server/.replit-artifact/artifact.toml"),
    "utf8",
  );
  assert.ok(
    apiToml.includes('"/schemas"'),
    'artifacts/api-server/.replit-artifact/artifact.toml must include "/schemas" in paths',
  );
});
