// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const {
  FACILITATOR_TIMEOUT_MS,
  extractFacilitatorErrorDiagnostics,
  isTransientVerifyError,
} = await load("lib/x402-guard");
const { registerContextPoisoningGuardRoutes } = await load(
  "routes/context-poisoning-guard",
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

test("x402 facilitator timeout is 25s across all guard instances and zero-PII diagnostic extractor scrubs sensitive tokens", () => {
  assert.equal(FACILITATOR_TIMEOUT_MS, 25_000);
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
  assert.equal(res.status, 402);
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
