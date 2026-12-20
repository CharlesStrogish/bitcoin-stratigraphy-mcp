// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";

const root = path.resolve(import.meta.dirname, "..");
const apiRequire = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
);
const express = apiRequire("express");
const { slh_dsa_sha2_128s } = apiRequire("@noble/post-quantum/slh-dsa.js");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const { guardDiscoveryInputs } = await load("lib/x402-guard-discovery");
const { pqcAttestDiscoveryInput } = await load("lib/pqc-guard-discovery");
const { preflightSealDiscoveryInput } = await load("lib/preflight-guard-discovery");
const { mandateWitnessDiscoveryInput } = await load("lib/mandate-witness-discovery");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const PAYER = "0x1111111111111111111111111111111111111111";

const pqcSecretHex = Buffer.from(
  slh_dsa_sha2_128s.keygen(new Uint8Array(randomBytes(48))).secretKey,
).toString("hex");
const pqcEnv = { BS_PQC_SLH_DSA_SECRET_KEY_HEX: pqcSecretHex };

const ALL_SEVEN_ROUTES = [
  {
    path: "/api/v1/guard/context/verify",
    body: {
      source_id: "proxy-context-test",
      items: [
        {
          id: "chunk-1",
          source_type: "rag_chunk",
          content: "Quarterly treasury reconciliation completed with zero variance.",
        },
      ],
    },
  },
  {
    path: "/api/v1/guard/manifest/pin",
    body: guardDiscoveryInputs.pin,
  },
  {
    path: "/api/v1/guard/manifest/verify",
    body: guardDiscoveryInputs.verify,
  },
  {
    path: "/api/v1/guard/pqc/attest",
    body: pqcAttestDiscoveryInput,
  },
  {
    path: "/api/v1/guard/preflight/seal",
    body: preflightSealDiscoveryInput,
  },
  {
    path: "/api/v1/witness/mandate/seal",
    body: mandateWitnessDiscoveryInput,
  },
  {
    path: "/api/v1/stratum/drift/query",
    body: {
      public_server_id: "com.bitcoinstratigraphy/mcp",
    },
  },
];

function makeV2PaymentHeader(challenge, overrides = {}) {
  const accepted = { ...challenge.accepts[0], ...(overrides.accepted ?? {}) };
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      resource: challenge.resource,
      accepted,
      payload: {
        signature: `0x${"11".repeat(64)}1b`,
        authorization: {
          from: PAYER,
          to: accepted.payTo,
          value: accepted.amount,
          validAfter: "0",
          validBefore: "9999999999",
          nonce: `0x${"12".repeat(32)}`,
        },
      },
    }),
    "utf8",
  ).toString("base64");
}

async function createProxyToApiFixture(t) {
  const facilitatorState = {
    verifyCalls: 0,
    settleCalls: 0,
    rejectVerifyReason: null,
  };

  const fac = express();
  fac.use(express.json());
  fac.get("/supported", (_req, res) => {
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: { "eip155:*": [PAY_TO] },
    });
  });
  fac.post("/verify", (_req, res) => {
    facilitatorState.verifyCalls += 1;
    if (facilitatorState.rejectVerifyReason) {
      res.json({
        isValid: false,
        invalidReason: facilitatorState.rejectVerifyReason,
        payer: PAYER,
      });
      return;
    }
    res.json({ isValid: true, payer: PAYER });
  });
  fac.post("/settle", (_req, res) => {
    facilitatorState.settleCalls += 1;
    res.json({
      success: true,
      payer: PAYER,
      transaction: `0x${String(facilitatorState.settleCalls).padStart(64, "c")}`,
      network: "eip155:8453",
    });
  });
  const facSrv = fac.listen(0, "127.0.0.1");
  await once(facSrv, "listening");
  t.after(() => {
    facSrv.closeAllConnections?.();
    facSrv.close();
  });
  const facilitatorUrl = `http://127.0.0.1:${facSrv.address().port}`;

  const env = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: facilitatorUrl,
  };

  const { registerPublicCors } = await load("middleware/publicCors");
  const { registerRugPullGuardRoutes } = await load("routes/rug-pull-guard");
  const { registerContextPoisoningGuardRoutes } = await load(
    "routes/context-poisoning-guard",
  );
  const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
  const { registerPreflightSealRoutes } = await load("routes/preflight-seal");
  const { registerMandateWitnessRoutes } = await load("routes/mandate-witness");
  const { registerMcpDriftStratumRoutes } = await load(
    "routes/mcp-drift-stratum",
  );

  const tmpDir = mkdtempSync(path.join(tmpdir(), "x402-proxy-test-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));

  const key = generateKeyPairSync("ed25519").privateKey;
  const apiApp = express();
  registerPublicCors(apiApp);
  registerRugPullGuardRoutes(apiApp, key, env);
  registerContextPoisoningGuardRoutes(apiApp, key, env);
  registerPqcAttestRoutes(apiApp, key, env, pqcEnv);
  registerPreflightSealRoutes(apiApp, key, env, pqcEnv);
  registerMandateWitnessRoutes(apiApp, key, env, pqcEnv, {
    logPath: path.join(tmpDir, "mandate-witness.jsonl"),
  });
  registerMcpDriftStratumRoutes(apiApp, key, env, pqcEnv, {
    logPath: path.join(tmpDir, "stratum.jsonl"),
  });

  const apiSrv = apiApp.listen(0, "127.0.0.1");
  await once(apiSrv, "listening");
  t.after(() => {
    apiSrv.closeAllConnections?.();
    apiSrv.close();
  });
  const apiOrigin = `http://127.0.0.1:${apiSrv.address().port}`;

  const proxyApp = createFrontendApp({
    discoveryOrigin: apiOrigin,
    apiOrigin,
  });
  const proxySrv = proxyApp.listen(0, "127.0.0.1");
  await once(proxySrv, "listening");
  t.after(() => {
    proxySrv.closeAllConnections?.();
    proxySrv.close();
  });
  const proxyOrigin = `http://127.0.0.1:${proxySrv.address().port}`;

  return { proxyOrigin, apiOrigin, facilitatorState };
}

test("Test 1 (Proxy header survival): malformed and facilitator-rejected PAYMENT-SIGNATURE headers reach x402 verifier and surface real errors, never 'PAYMENT-SIGNATURE header is required'", async (t) => {
  const { proxyOrigin, facilitatorState } = await createProxyToApiFixture(t);

  // 1a. Live probe reproduction: PAYMENT-SIGNATURE: Z2FyYmFnZQ== through dashboard proxy
  for (const route of ALL_SEVEN_ROUTES) {
    const res = await fetch(`${proxyOrigin}${route.path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": "Z2FyYmFnZQ==",
      },
      body: JSON.stringify(route.body),
    });
    assert.equal(res.status, 402, `${route.path} malformed signature must return 402`);
    const body = await res.json();
    assert.notEqual(
      body.error,
      "PAYMENT-SIGNATURE header is required",
      `${route.path} MUST NOT mask malformed PAYMENT-SIGNATURE as missing header`,
    );
    assert.match(body.error, /Invalid PAYMENT-SIGNATURE header/i);

    const prHeader = res.headers.get("payment-required");
    assert.ok(prHeader, `${route.path} must return PAYMENT-REQUIRED header`);
    const decodedChallenge = JSON.parse(
      Buffer.from(prHeader, "base64").toString("utf8"),
    );
    assert.equal(decodedChallenge.error, body.error);
    assert.notEqual(decodedChallenge.error, "PAYMENT-SIGNATURE header is required");
  }

  // 1b. Facilitator rejection (e.g., invalid signature) surfaces real invalidReason
  const challengeRes = await fetch(
    `${proxyOrigin}/api/v1/guard/context/verify`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ALL_SEVEN_ROUTES[0].body),
    },
  );
  assert.equal(challengeRes.status, 402);
  const challenge = JSON.parse(
    Buffer.from(challengeRes.headers.get("payment-required"), "base64").toString(
      "utf8",
    ),
  );

  facilitatorState.rejectVerifyReason = "invalid_exact_evm_payload_signature";
  const rejectedRes = await fetch(
    `${proxyOrigin}/api/v1/guard/context/verify`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "payment-signature": makeV2PaymentHeader(challenge),
      },
      body: JSON.stringify(ALL_SEVEN_ROUTES[0].body),
    },
  );
  assert.equal(rejectedRes.status, 402);
  assert.equal(facilitatorState.verifyCalls, 1, "facilitator /verify must have been invoked");
  const rejectedBody = await rejectedRes.json();
  assert.equal(rejectedBody.error, "invalid_exact_evm_payload_signature");
  const rejectedHeader = JSON.parse(
    Buffer.from(rejectedRes.headers.get("payment-required"), "base64").toString(
      "utf8",
    ),
  );
  assert.equal(rejectedHeader.error, "invalid_exact_evm_payload_signature");

  // 1c. Payment requirement mismatch surfaces real @x402/core reason
  facilitatorState.rejectVerifyReason = null;
  const mismatchRes = await fetch(
    `${proxyOrigin}/api/v1/guard/context/verify`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": makeV2PaymentHeader(challenge, {
          accepted: { amount: "1" },
        }),
      },
      body: JSON.stringify(ALL_SEVEN_ROUTES[0].body),
    },
  );
  assert.equal(mismatchRes.status, 402);
  const mismatchBody = await mismatchRes.json();
  assert.equal(mismatchBody.error, "No matching payment requirements");
});

test("Test 2 (Full settlement parity): valid x402 V2 PAYMENT-SIGNATURE through dashboard proxy settles with HTTP 200 and preserves PAYMENT-RESPONSE & CORS headers across all 7 paid routes", async (t) => {
  const { proxyOrigin, facilitatorState } = await createProxyToApiFixture(t);

  for (let i = 0; i < ALL_SEVEN_ROUTES.length; i++) {
    const route = ALL_SEVEN_ROUTES[i];
    const unpaid = await fetch(`${proxyOrigin}${route.path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(route.body),
    });
    assert.equal(unpaid.status, 402, `${route.path} unpaid challenge failed`);
    const challenge = JSON.parse(
      Buffer.from(unpaid.headers.get("payment-required"), "base64").toString(
        "utf8",
      ),
    );

    const idemKey = `proxy-idem-${i}-${Date.now()}`;
    const paid = await fetch(`${proxyOrigin}${route.path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": makeV2PaymentHeader(challenge),
        "Idempotency-Key": idemKey,
      },
      body: JSON.stringify(route.body),
    });
    assert.equal(paid.status, 200, `${route.path} paid settlement via proxy failed`);

    const paymentResponse = paid.headers.get("payment-response");
    assert.ok(paymentResponse, `${route.path} missing PAYMENT-RESPONSE through proxy`);
    assert.equal(
      paid.headers.get("x-payment-response"),
      paymentResponse,
      `${route.path} missing X-PAYMENT-RESPONSE mirror through proxy`,
    );
    const decodedSettlement = JSON.parse(
      Buffer.from(paymentResponse, "base64").toString("utf8"),
    );
    assert.equal(decodedSettlement.success, true);
    assert.equal(decodedSettlement.network, "eip155:8453");

    const allowHeaders = paid.headers.get("access-control-allow-headers") ?? "";
    const exposeHeaders = paid.headers.get("access-control-expose-headers") ?? "";
    assert.ok(allowHeaders.includes("PAYMENT-SIGNATURE"));
    assert.ok(exposeHeaders.includes("PAYMENT-REQUIRED"));
    assert.ok(exposeHeaders.includes("PAYMENT-RESPONSE"));
    assert.ok(exposeHeaders.includes("X-PAYMENT-RESPONSE"));
    assert.ok(exposeHeaders.includes("Idempotency-Key"));
  }

  assert.equal(facilitatorState.verifyCalls, 7);
  assert.equal(facilitatorState.settleCalls, 7);
});

test("Test 3 (Missing-header baseline): calling all 7 paid routes without PAYMENT-SIGNATURE returns HTTP 402 with PAYMENT-REQUIRED and 'PAYMENT-SIGNATURE header is required'", async (t) => {
  const { proxyOrigin } = await createProxyToApiFixture(t);

  for (const route of ALL_SEVEN_ROUTES) {
    const res = await fetch(`${proxyOrigin}${route.path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(route.body),
    });
    assert.equal(res.status, 402, `${route.path} missing-header must return 402`);
    const prHeader = res.headers.get("payment-required");
    assert.ok(prHeader, `${route.path} missing PAYMENT-REQUIRED header`);
    const decoded = JSON.parse(
      Buffer.from(prHeader, "base64").toString("utf8"),
    );
    assert.equal(decoded.x402Version, 2);
    assert.equal(decoded.error, "PAYMENT-SIGNATURE header is required");

    const body = await res.json();
    assert.equal(body.x402Version, 2);
    assert.equal(body.error, "PAYMENT-SIGNATURE header is required");
  }
});
