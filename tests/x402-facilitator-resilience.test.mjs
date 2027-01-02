// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const root = path.resolve(import.meta.dirname, "..");
const apiRequire = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
);
const express = apiRequire("express");
const { slh_dsa_sha2_128s } = apiRequire("@noble/post-quantum/slh-dsa.js");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const {
  SETTLEMENT_RAILS_EXTENSION,
  extractFacilitatorErrorDiagnostics,
  isTransientVerifyError,
} = await load("lib/x402-guard");
const {
  FACILITATOR_SETTLE_TIMEOUT_MS,
  FACILITATOR_VERIFY_TIMEOUT_MS,
} = await load("lib/x402-facilitator-router");
const { registerContextPoisoningGuardRoutes } = await load(
  "routes/context-poisoning-guard",
);
const { registerRugPullGuardRoutes } = await load("routes/rug-pull-guard");
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerPreflightSealRoutes } = await load("routes/preflight-seal");
const { registerMandateWitnessRoutes } = await load("routes/mandate-witness");
const { registerMcpDriftStratumRoutes } = await load(
  "routes/mcp-drift-stratum",
);
const { guardDiscoveryInputs } = await load("lib/x402-guard-discovery");
const { pqcAttestDiscoveryInput } = await load("lib/pqc-guard-discovery");
const { preflightSealDiscoveryInput } = await load(
  "lib/preflight-guard-discovery",
);
const { mandateWitnessDiscoveryInput } = await load(
  "lib/mandate-witness-discovery",
);

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const PAYER = "0x1111111111111111111111111111111111111111";

const VALID_CONTEXT_BODY = {
  source_id: "resilience-test",
  items: [
    {
      id: "chunk-1",
      source_type: "rag_chunk",
      content: "Quarterly treasury reconciliation completed with zero variance.",
    },
  ],
};

function makeV2PaymentHeader(challenge) {
  const accepted = challenge.accepts[0];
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

async function createResilienceFixture(t, handlers) {
  const counts = { verify: 0, settle: 0 };
  const fac = express();
  fac.use(express.json());
  fac.get("/supported", (_req, res) => {
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: { "eip155:*": [PAY_TO] },
    });
  });
  fac.post("/verify", (req, res) => {
    counts.verify += 1;
    handlers.verify(req, res, counts.verify);
  });
  fac.post("/settle", (req, res) => {
    counts.settle += 1;
    handlers.settle(req, res, counts.settle);
  });
  const facSrv = fac.listen(0, "127.0.0.1");
  await once(facSrv, "listening");
  t.after(() => {
    facSrv.closeAllConnections?.();
    facSrv.close();
  });

  const env = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: `http://127.0.0.1:${facSrv.address().port}`,
  };
  const key = generateKeyPairSync("ed25519").privateKey;
  const app = express();
  registerContextPoisoningGuardRoutes(app, key, env);
  const srv = app.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => {
    srv.closeAllConnections?.();
    srv.close();
  });
  const base = `http://127.0.0.1:${srv.address().port}`;

  const unpaid = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(VALID_CONTEXT_BODY),
  });
  assert.equal(unpaid.status, 402);
  const challenge = JSON.parse(
    Buffer.from(unpaid.headers.get("payment-required"), "base64").toString("utf8"),
  );

  return { base, challenge, counts };
}

test("x402 facilitator timeouts are 4s verify / 15s settle and zero-PII diagnostic extractor scrubs sensitive tokens", () => {
  assert.equal(FACILITATOR_VERIFY_TIMEOUT_MS, 4_000);
  assert.equal(FACILITATOR_SETTLE_TIMEOUT_MS, 15_000);
  const src = readFileSync(
    path.join(root, "artifacts/api-server/src/lib/x402-guard.ts"),
    "utf8",
  );
  assert.ok(!src.includes("timeoutMs: 10_000"), "No legacy 10s facilitator timeout may remain");

  const fakeVerifyErr = Object.assign(
    new Error(`insufficient_funds for payer ${PAYER} sig ${"A".repeat(80)} ${"x".repeat(260)}`),
    {
      name: "VerifyError",
      statusCode: 400,
      invalidReason: "insufficient_funds",
      payer: PAYER,
    },
  );
  const diag = extractFacilitatorErrorDiagnostics(fakeVerifyErr);
  assert.equal(diag.errName, "VerifyError");
  assert.equal(diag.httpStatus, 400);
  assert.equal(diag.upstreamReason, "insufficient_funds");
  assert.ok(diag.errMessage.length <= 200);
  assert.ok(!diag.errMessage.includes(PAYER), "payer address must be scrubbed");
  assert.ok(!diag.errMessage.includes("A".repeat(48)), "long token must be scrubbed");
  assert.equal("payer" in diag, false);
  assert.equal(isTransientVerifyError(fakeVerifyErr), false);

  const timeoutErr = Object.assign(new Error("Facilitator verify request timed out after 25000ms"), {
    name: "FacilitatorTimeoutError",
  });
  assert.equal(isTransientVerifyError(timeoutErr), true);
  assert.equal(isTransientVerifyError(new Error("Facilitator verify failed (503): unavailable")), true);
  assert.equal(isTransientVerifyError(new Error("Facilitator verify failed (429): rate limited")), true);
  assert.equal(isTransientVerifyError(new Error("Facilitator verify failed (400): bad request")), false);
});

test("transient HTTP 502 on verify() retries once and settles with HTTP 200", async (t) => {
  const { base, challenge, counts } = await createResilienceFixture(t, {
    verify: (_req, res, attempt) => {
      if (attempt === 1) {
        res.status(502).send("Bad Gateway");
        return;
      }
      res.json({ isValid: true, payer: PAYER });
    },
    settle: (_req, res) => {
      res.json({
        success: true,
        payer: PAYER,
        transaction: `0x${"d".repeat(64)}`,
        network: "eip155:8453",
      });
    },
  });

  const paid = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": makeV2PaymentHeader(challenge),
    },
    body: JSON.stringify(VALID_CONTEXT_BODY),
  });
  assert.equal(paid.status, 200);
  assert.equal(counts.verify, 2, "transient 502 verify() must retry exactly once");
  assert.equal(counts.settle, 1);
  assert.ok(paid.headers.get("payment-response"));
  const body = await paid.json();
  assert.equal(body.ok, true);
  assert.ok(body.receipt?.signature_ed25519);
});

test("settle() NEVER retries on transient 502 failure and always denies receipt delivery", async (t) => {
  const { base, challenge, counts } = await createResilienceFixture(t, {
    verify: (_req, res) => {
      res.json({ isValid: true, payer: PAYER });
    },
    settle: (_req, res) => {
      res.status(502).send("Bad Gateway");
    },
  });

  const res = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": makeV2PaymentHeader(challenge),
    },
    body: JSON.stringify(VALID_CONTEXT_BODY),
  });
  assert.equal(res.status, 502, "uncertain settlement must never re-quote");
  assert.equal(res.headers.get("payment-required"), null);
  assert.equal(res.headers.get("payment-response"), null);
  assert.equal(counts.verify, 1);
  assert.equal(counts.settle, 1, "settle() must NEVER retry");
  const body = await res.json();
  assert.equal(body.receipt, undefined, "signed receipt must never leak on settlement failure");
});

test("structured non-2xx facilitator VerifyError does not retry and surfaces real invalidReason", async (t) => {
  const { base, challenge, counts } = await createResilienceFixture(t, {
    verify: (_req, res) => {
      res.status(400).json({
        isValid: false,
        invalidReason: "insufficient_funds",
        invalidMessage: "Payer balance below required amount",
        payer: PAYER,
      });
    },
    settle: (_req, res) => {
      res.status(500).json({ error: "must not settle" });
    },
  });

  const res = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": makeV2PaymentHeader(challenge),
    },
    body: JSON.stringify(VALID_CONTEXT_BODY),
  });
  assert.equal(res.status, 402);
  assert.equal(counts.verify, 1, "4xx VerifyError must NOT retry");
  assert.equal(counts.settle, 0);
  const body = await res.json();
  assert.equal(body.error, "insufficient_funds");
  assert.equal(body.receipt, undefined);
  const prHeader = JSON.parse(
    Buffer.from(res.headers.get("payment-required"), "base64").toString("utf8"),
  );
  assert.equal(prHeader.error, "insufficient_funds");
});

test("persistent facilitator 503 outage retries once then fails closed with facilitator_verification_unavailable", async (t) => {
  const { base, challenge, counts } = await createResilienceFixture(t, {
    verify: (_req, res) => {
      res.status(503).send("Service Unavailable");
    },
    settle: (_req, res) => {
      res.status(500).json({ error: "must not settle" });
    },
  });

  const res = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": makeV2PaymentHeader(challenge),
    },
    body: JSON.stringify(VALID_CONTEXT_BODY),
  });
  assert.equal(res.status, 402);
  assert.equal(counts.verify, 2, "verify() must attempt initial call + 1 retry only");
  assert.equal(counts.settle, 0);
  const body = await res.json();
  assert.equal(body.error, "facilitator_verification_unavailable");
  assert.equal(body.receipt, undefined);
  const prHeader = JSON.parse(
    Buffer.from(res.headers.get("payment-required"), "base64").toString("utf8"),
  );
  assert.equal(prHeader.error, "facilitator_verification_unavailable");
});

test("all 7 paid routes wrap extensions.settlement_rails in x402 V2 { info, schema } envelope and pass strict echoed extension validation", async (t) => {
  const pqcSecretHex = Buffer.from(
    slh_dsa_sha2_128s.keygen(new Uint8Array(randomBytes(48))).secretKey,
  ).toString("hex");
  const pqcEnv = { BS_PQC_SLH_DSA_SECRET_KEY_HEX: pqcSecretHex };

  let strictVerifyCount = 0;
  let strictSettleCount = 0;
  const fac = express();
  fac.use(express.json());
  fac.get("/supported", (_req, res) => {
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: { "eip155:*": [PAY_TO] },
    });
  });
  fac.post("/verify", (req, res) => {
    strictVerifyCount += 1;
    const echoed = req.body?.paymentPayload?.extensions;
    if (!echoed || typeof echoed !== "object") {
      res.status(400).json({ isValid: false, invalidReason: "missing_extensions" });
      return;
    }
    for (const [key, ext] of Object.entries(echoed)) {
      if (!ext || typeof ext !== "object" || !ext.info || typeof ext.info !== "object") {
        res.status(400).json({
          isValid: false,
          invalidReason: `Extension validation failed: ${key} missing info object`,
        });
        return;
      }
    }
    res.json({ isValid: true, payer: PAYER });
  });
  fac.post("/settle", (_req, res) => {
    strictSettleCount += 1;
    res.json({
      success: true,
      payer: PAYER,
      transaction: `0x${String(strictSettleCount).padStart(64, "e")}`,
      network: "eip155:8453",
    });
  });
  const facSrv = fac.listen(0, "127.0.0.1");
  await once(facSrv, "listening");
  t.after(() => {
    facSrv.closeAllConnections?.();
    facSrv.close();
  });

  const env = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: `http://127.0.0.1:${facSrv.address().port}`,
  };
  const tmpDir = mkdtempSync(path.join(tmpdir(), "x402-ext-envelope-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));

  const key = generateKeyPairSync("ed25519").privateKey;
  const app = express();
  registerRugPullGuardRoutes(app, key, env);
  registerContextPoisoningGuardRoutes(app, key, env);
  registerPqcAttestRoutes(app, key, env, pqcEnv);
  registerPreflightSealRoutes(app, key, env, pqcEnv);
  registerMandateWitnessRoutes(app, key, env, pqcEnv, {
    logPath: path.join(tmpDir, "mandate-witness.jsonl"),
  });
  registerMcpDriftStratumRoutes(app, key, env, pqcEnv, {
    logPath: path.join(tmpDir, "stratum.jsonl"),
  });
  const srv = app.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => {
    srv.closeAllConnections?.();
    srv.close();
  });
  const base = `http://127.0.0.1:${srv.address().port}`;

  const routes = [
    { path: "/api/v1/guard/context/verify", body: VALID_CONTEXT_BODY },
    { path: "/api/v1/guard/manifest/pin", body: guardDiscoveryInputs.pin },
    { path: "/api/v1/guard/manifest/verify", body: guardDiscoveryInputs.verify },
    { path: "/api/v1/guard/pqc/attest", body: pqcAttestDiscoveryInput },
    { path: "/api/v1/guard/preflight/seal", body: preflightSealDiscoveryInput },
    { path: "/api/v1/witness/mandate/seal", body: mandateWitnessDiscoveryInput },
    {
      path: "/api/v1/stratum/drift/query",
      body: { public_server_id: "com.bitcoinstratigraphy/mcp" },
    },
  ];

  for (let i = 0; i < routes.length; i++) {
    const route = routes[i];
    const unpaid = await fetch(`${base}${route.path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(route.body),
    });
    assert.equal(unpaid.status, 402, `${route.path} unpaid must return 402`);
    const challenge = JSON.parse(
      Buffer.from(unpaid.headers.get("payment-required"), "base64").toString("utf8"),
    );

    assert.ok(challenge.extensions && typeof challenge.extensions === "object");
    for (const [extKey, extVal] of Object.entries(challenge.extensions)) {
      assert.ok(
        extVal && typeof extVal === "object" && extVal.info && typeof extVal.info === "object",
        `${route.path} extensions.${extKey} must have a valid info object`,
      );
    }

    assert.deepEqual(
      challenge.extensions.settlement_rails,
      SETTLEMENT_RAILS_EXTENSION,
      `${route.path} settlement_rails must match canonical { info, schema } envelope`,
    );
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
    assert.equal(challenge.extensions.settlement_rails.schema.type, "object");
    assert.equal(
      challenge.extensions.settlement_rails.schema.additionalProperties,
      false,
    );
    assert.deepEqual(challenge.extensions.settlement_rails.schema.required, [
      "aws_billing_x402_quote_url",
      "circle_batch_quote_url",
    ]);

    const accepted = challenge.accepts[0];
    const paymentHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: challenge.resource,
        accepted,
        extensions: challenge.extensions,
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

    const paid = await fetch(`${base}${route.path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": paymentHeader,
        "Idempotency-Key": `ext-echo-${i}-${Date.now()}`,
      },
      body: JSON.stringify(route.body),
    });
    assert.equal(
      paid.status,
      200,
      `${route.path} echoing paymentRequired.extensions must pass validation and settle`,
    );
  }

  assert.equal(strictVerifyCount, 7);
  assert.equal(strictSettleCount, 7);
});
