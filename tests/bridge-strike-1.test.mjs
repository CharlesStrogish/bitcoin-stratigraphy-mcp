import assert from "node:assert/strict";
import {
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
const { registerPaycheckDiscoveryRoutes } = await load("routes/paycheck-discovery");
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerYieldCovenantRoute } = await load("routes/yield-covenant");
const { registerGatewayTelemetryRoute } = await load("routes/gateway-telemetry");
const { registerPublicCors } = await load("middleware/publicCors");
const { gatewayTelemetry } = await load("lib/gateway-telemetry");
const { jcs } = await load("lib/jcs");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const PAYER = "0x9876543210987654321098765432109876543210";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const GUARD_PATHS = [
  "/api/v1/guard/context/verify",
  "/api/v1/guard/manifest/pin",
  "/api/v1/guard/manifest/verify",
  "/api/v1/guard/pqc/attest",
];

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

async function createBridgeFixture(t) {
  const facilitatorState = {
    verifyOk: true,
    settleOk: true,
    verifyCalls: 0,
    settleCalls: 0,
  };
  const facilitator = express();
  facilitator.use(express.json());
  facilitator.get("/supported", (_req, res) =>
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  );
  facilitator.post("/verify", (_req, res) => {
    facilitatorState.verifyCalls += 1;
    res.json({
      isValid: facilitatorState.verifyOk,
      payer: PAYER,
      ...(facilitatorState.verifyOk ? {} : { invalidReason: "rejected" }),
    });
  });
  facilitator.post("/settle", (_req, res) => {
    facilitatorState.settleCalls += 1;
    res.json({
      success: facilitatorState.settleOk,
      transaction: facilitatorState.settleOk ? `0x${"cd".repeat(32)}` : "",
      network: "eip155:8453",
      payer: PAYER,
      ...(facilitatorState.settleOk ? {} : { errorReason: "unsettled" }),
    });
  });
  const facilitatorUrl = await listen(t, facilitator);

  const paidEnv = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: facilitatorUrl,
  };
  const app = express();
  registerPublicCors(app);
  registerPaycheckDiscoveryRoutes(app, paidEnv);
  registerX402DiscoveryRoutes(app, paidEnv);
  registerA2aDiscoveryRoutes(app, key);
  registerYieldCovenantRoute(app, key);
  registerContextPoisoningGuardRoutes(app, key, paidEnv);
  registerRugPullGuardRoutes(app, key, paidEnv);
  registerPqcAttestRoutes(app, key, paidEnv, pqcEnv);
  registerGatewayTelemetryRoute(app);
  const base = await listen(t, app);

  const dormantApp = express();
  registerContextPoisoningGuardRoutes(dormantApp, key, {});
  registerRugPullGuardRoutes(dormantApp, key, {});
  registerPqcAttestRoutes(dormantApp, key, {}, pqcEnv);
  const dormantBase = await listen(t, dormantApp);

  return { base, dormantBase, facilitatorState };
}

function makePaymentHeader(challenge, { version = 2, legacyNetwork = false } = {}) {
  const accepted = {
    ...challenge.accepts[0],
    ...(legacyNetwork ? { network: "base" } : {}),
  };
  return Buffer.from(
    JSON.stringify({
      x402Version: version,
      resource: challenge.resource,
      accepted,
      payload: {
        signature: `0x${"22".repeat(65)}`,
        authorization: {
          from: PAYER,
          to: PAY_TO,
          value: challenge.accepts[0].amount,
          validAfter: "0",
          validBefore: "9999999999",
          nonce: `0x${"03".repeat(32)}`,
        },
      },
    }),
    "utf8",
  ).toString("base64");
}

test("Step 1: all 4 guard routes emit x402 V2 PAYMENT-REQUIRED + Draft 2020-12 extensions.bazaar, accept V1 X-PAYMENT & V2 PAYMENT-SIGNATURE, and expose CORS headers", async (t) => {
  gatewayTelemetry.resetForTesting();
  const { base, facilitatorState } = await createBridgeFixture(t);

  // Check /.well-known/x402.json includes extensions.bazaar and stays < 16 KB
  const x402Res = await fetch(`${base}/.well-known/x402.json`);
  assert.equal(x402Res.status, 200);
  const x402Text = await x402Res.text();
  assert.ok(Buffer.byteLength(x402Text) < 16 * 1024, "x402.json must remain < 16 KB");
  const x402Doc = JSON.parse(x402Text);
  assert.ok(x402Doc.resources.length >= 4);
  for (const res of x402Doc.resources) {
    assert.ok(res.extensions?.bazaar?.info?.input?.body, `missing bazaar info.input.body on ${res.url}`);
    assert.equal(
      res.extensions.bazaar.schema.$schema,
      "https://json-schema.org/draft/2020-12/schema",
    );
  }

  const paycheckDoc = await (await fetch(`${base}/.well-known/paycheck.json`)).json();

  for (const routePath of GUARD_PATHS) {
    const sampleBody = paycheckDoc.requests[routePath].body;
    const unpaid = await fetch(`${base}${routePath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sampleBody),
    });
    assert.equal(unpaid.status, 402, `${routePath} should return 402 unpaid`);

    const exposed = unpaid.headers.get("access-control-expose-headers") ?? "";
    for (const h of [
      "PAYMENT-REQUIRED",
      "PAYMENT-RESPONSE",
      "X-PAYMENT-RESPONSE",
      "Idempotency-Key",
      "Idempotency-Replayed",
    ]) {
      assert.ok(exposed.includes(h), `CORS expose missing ${h}`);
    }

    const prHeader = unpaid.headers.get("payment-required");
    assert.ok(prHeader, `${routePath} missing PAYMENT-REQUIRED header`);
    const challenge = JSON.parse(Buffer.from(prHeader, "base64").toString("utf8"));
    assert.equal(challenge.x402Version, 2);
    assert.equal(challenge.error, "PAYMENT-SIGNATURE header is required");
    assert.equal(challenge.resource.serviceName, "Bitcoin Stratigraphy");
    assert.equal(challenge.resource.mimeType, "application/json");
    assert.ok(Array.isArray(challenge.resource.tags) && challenge.resource.tags.length >= 1 && challenge.resource.tags.length <= 5);
    const lowerTags = new Set();
    for (const tag of challenge.resource.tags) {
      assert.match(tag, /^[\x20-\x7E]{1,32}$/);
      assert.equal(lowerTags.has(tag.toLowerCase()), false, `duplicate tag ${tag}`);
      lowerTags.add(tag.toLowerCase());
    }

    const accept = challenge.accepts[0];
    assert.equal(accept.scheme, "exact");
    assert.equal(accept.network, "eip155:8453");
    assert.equal(accept.asset.toLowerCase(), BASE_USDC.toLowerCase());
    assert.equal(accept.payTo.toLowerCase(), PAY_TO.toLowerCase());
    assert.equal(
      accept.amount,
      routePath === "/api/v1/guard/pqc/attest" ? "15000" : "5000",
    );

    const bazaar = challenge.extensions?.bazaar;
    assert.ok(bazaar?.info?.input?.body);
    assert.equal(bazaar.info.input.type, "http");
    assert.equal(bazaar.info.input.method, "POST");
    assert.equal(bazaar.info.input.bodyType, "json");
    assert.equal(bazaar.info.output?.type, "json");
    assert.ok(bazaar.info.output?.example);
    assert.equal(bazaar.schema?.$schema, "https://json-schema.org/draft/2020-12/schema");

    // 402 JSON body preserves error and adds V2 extensions.bazaar cleanly
    const body402 = await unpaid.json();
    assert.equal(body402.x402Version, 2);
    assert.equal(body402.error, "PAYMENT-SIGNATURE header is required");
    assert.ok(body402.extensions?.bazaar);
    assert.equal(body402.receipt, undefined);

    // Paid request via canonical V2 PAYMENT-SIGNATURE
    const v2Paid = await fetch(`${base}${routePath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": makePaymentHeader(challenge, { version: 2 }),
      },
      body: JSON.stringify(sampleBody),
    });
    assert.equal(v2Paid.status, 200, `${routePath} V2 paid failed`);
    assert.ok(v2Paid.headers.get("payment-response"), "expected PAYMENT-RESPONSE on V2 paid 200");
    assert.equal(
      v2Paid.headers.get("x-payment-response"),
      v2Paid.headers.get("payment-response"),
      "expected X-PAYMENT-RESPONSE mirror on settled 200",
    );

    // Paid request via legacy V1 X-PAYMENT with network="base"
    const v1Paid = await fetch(`${base}${routePath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-PAYMENT": makePaymentHeader(challenge, { version: 1, legacyNetwork: true }),
      },
      body: JSON.stringify(sampleBody),
    });
    assert.equal(v1Paid.status, 200, `${routePath} V1 X-PAYMENT paid failed`);
    assert.ok(v1Paid.headers.get("payment-response"));
    assert.ok(v1Paid.headers.get("x-payment-response"));
  }
  assert.equal(facilitatorState.verifyCalls, 8);
  assert.equal(facilitatorState.settleCalls, 8);
});

test("Step 2: /.well-known/paycheck.json conforms to Lumiere PayCheck Grade A with top-level requests map and zero stripped auth headers", async (t) => {
  const { base, dormantBase } = await createBridgeFixture(t);
  const res = await fetch(`${base}/.well-known/paycheck.json`);
  assert.equal(res.status, 200);
  const doc = await res.json();

  assert.deepEqual(doc.payTo, [PAY_TO]);
  assert.equal(doc.endpoints.length, 4);
  assert.deepEqual(Object.keys(doc.requests).sort(), [...GUARD_PATHS].sort());

  const forbiddenHeaderRe = /authorization|cookie|key|token|secret|session|auth|signature/i;
  for (const routePath of GUARD_PATHS) {
    const reqSpec = doc.requests[routePath];
    assert.equal(reqSpec.method, "POST");
    assert.deepEqual(reqSpec.headers, { "Content-Type": "application/json" });
    for (const headerName of Object.keys(reqSpec.headers)) {
      assert.equal(
        forbiddenHeaderRe.test(headerName),
        false,
        `paycheck.json must not include stripped header: ${headerName}`,
      );
    }

    const unpaid = await fetch(`${base}${routePath}`, {
      method: reqSpec.method,
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
    });
    assert.equal(unpaid.status, 402);

    const dormant = await fetch(`${dormantBase}${routePath}`, {
      method: reqSpec.method,
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
    });
    assert.equal(dormant.status, 200, `${routePath} paycheck body must pass live validator`);
  }
});

test("Step 3: free GET/HEAD /api/v1/guard/context/sample returns real deterministic 200 shape and is wired into /.well-known/agent-card.json", async (t) => {
  const { base, facilitatorState } = await createBridgeFixture(t);

  const headRes = await fetch(`${base}/api/v1/guard/context/sample`, { method: "HEAD" });
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), "");

  const getRes = await fetch(`${base}/api/v1/guard/context/sample`);
  assert.equal(getRes.status, 200);
  assert.match(getRes.headers.get("content-type") ?? "", /application\/json/i);
  assert.equal(getRes.headers.get("cache-control"), "no-store");
  const sample = await getRes.json();
  assert.equal(sample.ok, true);
  assert.equal(sample.sample, true);
  assert.equal(sample.evaluation_only, true);
  assert.equal(sample.verdict, "CLEAN");
  assert.equal(sample.allow_ingestion, true);
  assert.equal(sample.poisoning_detected, false);
  assert.deepEqual(sample.findings, []);
  assert.equal(sample.receipt.receipt_type, "context_poisoning_guard_v1");
  assert.match(sample.receipt.signature_ed25519, /^[A-Za-z0-9_-]{86}$/);
  assert.equal(facilitatorState.verifyCalls, 0);
  assert.equal(facilitatorState.settleCalls, 0);

  const card = await (await fetch(`${base}/.well-known/agent-card.json`)).json();
  const trust = card.capabilities.extensions.find((entry) => entry.uri.endsWith("/extensions/trust/v1")).params;
  assert.equal(trust.sample_url, "https://bitcoinstratigraphy.com/api/v1/guard/context/sample");
  assert.equal(trust.sampleUrl, "https://bitcoinstratigraphy.com/api/v1/guard/context/sample");
  assert.equal(trust.sampleInvocationUrl, "https://bitcoinstratigraphy.com/api/v1/guard/context/verify");
  assert.equal(trust.links.covenantRules, "https://bitcoinstratigraphy.com/.well-known/covenant-rules.json");
});

test("Step 4: Idempotency-Key replays settled 200 without re-charging, fails closed 409 on payload mutation, rejects malformed keys 400, and never caches 402", async (t) => {
  gatewayTelemetry.resetForTesting();
  const { base, facilitatorState } = await createBridgeFixture(t);
  const paycheckDoc = await (await fetch(`${base}/.well-known/paycheck.json`)).json();
  const routePath = "/api/v1/guard/context/verify";
  const bodyA = paycheckDoc.requests[routePath].body;
  const bodyB = {
    ...bodyA,
    source_id: "finance-rag-mutated",
  };

  // 1. Malformed key -> 400 before payment
  const badKeyRes = await fetch(`${base}${routePath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": "short",
    },
    body: JSON.stringify(bodyA),
  });
  assert.equal(badKeyRes.status, 400);
  assert.equal((await badKeyRes.json()).error, "invalid_idempotency_key");
  assert.equal(facilitatorState.verifyCalls, 0);

  // 2. Unpaid 402 with valid Idempotency-Key must NOT be cached
  const key1 = "idem-bridge-strike-0001";
  const unpaid = await fetch(`${base}${routePath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key1,
    },
    body: JSON.stringify(bodyA),
  });
  assert.equal(unpaid.status, 402);
  const challenge = JSON.parse(
    Buffer.from(unpaid.headers.get("payment-required"), "base64").toString("utf8"),
  );

  // 3. Failed settlement with valid Idempotency-Key must NOT be cached
  facilitatorState.settleOk = false;
  const failedSettle = await fetch(`${base}${routePath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key1,
      "PAYMENT-SIGNATURE": makePaymentHeader(challenge),
    },
    body: JSON.stringify(bodyA),
  });
  assert.equal(failedSettle.status, 402);
  facilitatorState.settleOk = true;

  // 4. First settled 200 succeeds and caches
  const firstPaid = await fetch(`${base}${routePath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key1,
      "PAYMENT-SIGNATURE": makePaymentHeader(challenge),
    },
    body: JSON.stringify(bodyA),
  });
  assert.equal(firstPaid.status, 200);
  assert.equal(firstPaid.headers.get("idempotency-replayed"), null);
  const firstJson = await firstPaid.json();
  const callsAfterFirst = {
    verify: facilitatorState.verifyCalls,
    settle: facilitatorState.settleCalls,
  };

  // 5. Exact replay short-circuits BEFORE payment settlement
  const replayed = await fetch(`${base}${routePath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key1,
    },
    body: JSON.stringify(bodyA),
  });
  assert.equal(replayed.status, 200);
  assert.equal(replayed.headers.get("idempotency-replayed"), "true");
  assert.equal(replayed.headers.get("idempotency-key"), key1);
  assert.deepEqual(await replayed.json(), firstJson);
  assert.equal(facilitatorState.verifyCalls, callsAfterFirst.verify, "replay must not re-verify payment");
  assert.equal(facilitatorState.settleCalls, callsAfterFirst.settle, "replay must not re-settle payment");

  // 6. Reuse of same key with different payload -> 409 Conflict before settlement
  const conflict = await fetch(`${base}${routePath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key1,
    },
    body: JSON.stringify(bodyB),
  });
  assert.equal(conflict.status, 409);
  const conflictBody = await conflict.json();
  assert.equal(conflictBody.ok, false);
  assert.equal(conflictBody.error, "idempotency_key_conflict");
  assert.equal(facilitatorState.verifyCalls, callsAfterFirst.verify);
  assert.equal(facilitatorState.settleCalls, callsAfterFirst.settle);
});

test("Step 5: covenant.json and /.well-known/covenant-rules.json expose Ed25519-signed qualification_rules preserving 2100 bps floor", async (t) => {
  const { base } = await createBridgeFixture(t);
  const jwks = await (await fetch(`${base}/.well-known/jwks.json`)).json();
  const publicKey = createPublicKey({ key: jwks.keys[0], format: "jwk" });

  for (const route of ["/.well-known/covenant.json", "/.well-known/covenant-rules.json"]) {
    const res = await fetch(`${base}${route}`);
    assert.equal(res.status, 200);
    const { signatures, ...unsigned } = await res.json();
    assert.equal(signatures.length, 1);
    const verified = verify(
      null,
      Buffer.from(
        `${signatures[0].protected}.${Buffer.from(jcs(unsigned)).toString("base64url")}`,
        "ascii",
      ),
      publicKey,
      Buffer.from(signatures[0].signature, "base64url"),
    );
    assert.equal(verified, true, `${route} detached Ed25519 signature must verify`);
    const rules = unsigned.qualification_rules;
    assert.equal(rules.yield_floor_bps, 2100);
    for (const rail of ["x402_base_usdc", "l402_lightning", "stripe_enterprise"]) {
      assert.ok(rules.eligible_rails.includes(rail), `missing eligible rail ${rail}`);
    }
    assert.ok(rules.eligible_routes.includes("/api/v1/guard/context/verify"));
    assert.ok(rules.excluded_routes.includes("/api/v1/guard/context/sample"));
    assert.equal(rules.settlement_requirement, "confirmed_2xx_settlement");
    assert.ok(rules.fail_loud_ineligible_reasons.includes("unpaid_sample_or_sandbox"));
  }
});

test("Step 6a: OpenAPI 3.1.0 spec documents all 4 guard routes + context/sample + Idempotency-Key + discovery routes and is strictly under 1 MB", () => {
  const oas = parseYaml(readFileSync(path.join(root, "lib/api-spec/openapi.yaml"), "utf8"));
  assert.match(oas.openapi, /^3\.(0\.3|1\.0)$/);
  const jsonBytes = Buffer.byteLength(JSON.stringify(oas), "utf8");
  assert.ok(jsonBytes < 1024 * 1024, `openapi.json (${jsonBytes} bytes) must be < 1 MB`);

  for (const guardPath of [
    "/v1/guard/context/verify",
    "/v1/guard/manifest/pin",
    "/v1/guard/manifest/verify",
    "/v1/guard/pqc/attest",
  ]) {
    const op = oas.paths[guardPath]?.post;
    assert.ok(op, `missing POST ${guardPath} in openapi.yaml`);
    const paramNames = (op.parameters ?? []).map((p) => p.name);
    assert.ok(paramNames.includes("Idempotency-Key"), `${guardPath} missing Idempotency-Key param`);
    assert.ok(paramNames.includes("PAYMENT-SIGNATURE"), `${guardPath} missing PAYMENT-SIGNATURE param`);
    assert.ok(op.responses["200"], `${guardPath} missing 200 response`);
    assert.ok(op.responses["402"]?.headers?.["PAYMENT-REQUIRED"], `${guardPath} missing 402 PAYMENT-REQUIRED`);
    assert.ok(op.responses["409"], `${guardPath} missing 409 response`);
  }

  assert.ok(oas.paths["/v1/guard/context/sample"]?.get?.responses?.["200"]);
  assert.ok(oas.paths["/v1/telemetry/gateway"]?.get?.responses?.["200"]);
  assert.ok(oas.paths["/.well-known/paycheck.json"]?.get?.responses?.["200"]);
  assert.ok(oas.paths["/.well-known/agent-card.json"]?.get?.responses?.["200"]);
  assert.ok(oas.paths["/.well-known/covenant-rules.json"]?.get?.responses?.["200"]);
});

test("Step 6b: GET /api/v1/telemetry/gateway reports accurate zero-PII aggregate counters without leaking payloads or client identifiers", async (t) => {
  gatewayTelemetry.resetForTesting();
  const { base } = await createBridgeFixture(t);
  const secretCanary = "TOP-SECRET-CUSTOMER-PAYLOAD-CANARY-998877";

  await fetch(`${base}/api/v1/guard/context/sample`);
  const unpaid = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": "203.0.113.42",
    },
    body: JSON.stringify({
      source_id: "telemetry-test",
      items: [{ id: "t1", source_type: "rag_chunk", content: secretCanary }],
    }),
  });
  assert.equal(unpaid.status, 402);
  await unpaid.text();

  const telRes = await fetch(`${base}/api/v1/telemetry/gateway`);
  assert.equal(telRes.status, 200);
  assert.equal(telRes.headers.get("cache-control"), "no-store");
  const telText = await telRes.text();
  assert.equal(telText.includes(secretCanary), false, "telemetry must never leak request payloads");
  assert.equal(telText.includes("203.0.113.42"), false, "telemetry must never leak IP addresses");
  assert.equal(telText.includes(PAY_TO), false, "telemetry must never leak wallet addresses");

  const tel = JSON.parse(telText);
  assert.equal(tel.ok, true);
  assert.equal(tel.pii_collected, false);
  assert.equal(tel.payload_custody, false);
  assert.ok(typeof tel.process_started_at === "string");
  assert.equal(tel.routes["/api/v1/guard/context/sample"].sample_route_hits, 1);
  assert.equal(tel.routes["/api/v1/guard/context/sample"].status_200, 1);
  assert.equal(tel.routes["/api/v1/guard/context/verify"].status_402, 1);
  assert.ok(tel.totals.total_requests >= 2);
});
