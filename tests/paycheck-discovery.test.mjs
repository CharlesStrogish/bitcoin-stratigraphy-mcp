import assert from "node:assert/strict";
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

const { registerPaycheckDiscoveryRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/paycheck-discovery.ts",
  import.meta.url,
);
const { registerContextPoisoningGuardRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/context-poisoning-guard.ts",
  import.meta.url,
);
const { registerX402DiscoveryRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/x402-discovery.ts",
  import.meta.url,
);
const { loadToolIntegrityKey } = await tsImport(
  "../artifacts/api-server/src/lib/tool-integrity.ts",
  import.meta.url,
);

const TEST_PAY_TO = "0x50eB4c189B24fDcD9fE9Aed1AAef205E047d79dB";
const TEST_ENV = {
  X402_PAY_TO: `  ${TEST_PAY_TO}  `,
  X402_NETWORK: "eip155:84532",
};

function createTestServer(env) {
  const app = express();
  registerPaycheckDiscoveryRoutes(app, env);
  registerX402DiscoveryRoutes(app, env);
  registerContextPoisoningGuardRoutes(app, loadToolIntegrityKey(), env);
  return app;
}

test("GET /.well-known/paycheck.json matches exact HTTP 402 payTo quote from /api/v1/guard/context/verify", async (t) => {
  const server = createTestServer({
    ...TEST_ENV,
    X402_PAY_TO: TEST_PAY_TO,
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;

  const paycheckRes = await fetch(`${base}/.well-known/paycheck.json`);
  assert.equal(paycheckRes.status, 200);
  assert.match(paycheckRes.headers.get("content-type") ?? "", /application\/json/i);
  assert.equal(paycheckRes.headers.get("cache-control"), "public, max-age=300");
  assert.equal(paycheckRes.headers.get("access-control-allow-origin"), "*");

  const body = await paycheckRes.json();
  assert.deepEqual(Object.keys(body), ["payTo", "endpoints", "requests"]);
  assert.ok(Array.isArray(body.payTo) && body.payTo.length === 1);
  assert.match(body.payTo[0], /^0x[a-fA-F0-9]{40}$/);
  assert.ok(Array.isArray(body.endpoints) && body.endpoints.length === 4);

  // Compare against live HTTP 402 quote from POST /api/v1/guard/context/verify
  const quoteRes = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_id: "paycheck-contract-test",
      items: [{ id: "c1", source_type: "rag_chunk", content: "hello" }],
    }),
  });
  assert.equal(quoteRes.status, 402);
  const paymentRequiredHeader = quoteRes.headers.get("payment-required");
  assert.ok(paymentRequiredHeader, "expected PAYMENT-REQUIRED header on 402 quote");
  const decodedQuote = JSON.parse(
    Buffer.from(paymentRequiredHeader, "base64").toString("utf8"),
  );
  const quotedPayTo = decodedQuote?.accepts?.[0]?.payTo;
  assert.ok(typeof quotedPayTo === "string" && /^0x[a-fA-F0-9]{40}$/.test(quotedPayTo));
  assert.equal(
    body.payTo[0].toLowerCase(),
    quotedPayTo.toLowerCase(),
    "paycheck.json payTo must match HTTP 402 quote payTo case-insensitively",
  );
});

test("GET /.well-known/paycheck.json trims whitespace and fails closed with HTTP 503 when unset or malformed", async (t) => {
  // Trimmed whitespace succeeds
  const trimmedApp = express();
  registerPaycheckDiscoveryRoutes(trimmedApp, TEST_ENV);
  const trimmedServer = trimmedApp.listen(0, "127.0.0.1");
  t.after(() => trimmedServer.close());
  await once(trimmedServer, "listening");
  const okRes = await fetch(
    `http://127.0.0.1:${trimmedServer.address().port}/.well-known/paycheck.json`,
  );
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.deepEqual(okBody.payTo, [TEST_PAY_TO]);
  assert.equal(okBody.endpoints.length, 4);

  // Unset or malformed fails closed with 503
  for (const badEnv of [
    {},
    { X402_PAY_TO: "   " },
    { X402_PAY_TO: "not-an-evm-address" },
    { X402_PAY_TO: "0x1234" },
  ]) {
    const app = express();
    registerPaycheckDiscoveryRoutes(app, badEnv);
    const srv = app.listen(0, "127.0.0.1");
    t.after(() => srv.close());
    await once(srv, "listening");
    const res = await fetch(
      `http://127.0.0.1:${srv.address().port}/.well-known/paycheck.json`,
    );
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const errBody = await res.json();
    assert.equal(errBody.payTo, undefined);
    assert.ok(typeof errBody.error === "string" && errBody.error.length > 0);
  }
});

test("GET /.well-known/x402.json lists all 4 live guard endpoints with $0.015 pqc/attest and artifact.toml routes paycheck.json", async (t) => {
  const server = createTestServer({
    X402_PAY_TO: TEST_PAY_TO,
    X402_NETWORK: "eip155:84532",
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const res = await fetch(
    `http://127.0.0.1:${server.address().port}/.well-known/x402.json`,
  );
  assert.equal(res.status, 200);
  const doc = await res.json();
  const urls = doc.resources.map((r) => new URL(r.url).pathname);
  for (const expected of [
    "/api/v1/guard/context/verify",
    "/api/v1/guard/manifest/pin",
    "/api/v1/guard/manifest/verify",
    "/api/v1/guard/pqc/attest",
  ]) {
    assert.ok(urls.includes(expected), `missing ${expected} in /.well-known/x402.json`);
  }
  const pqc = doc.resources.find((r) => r.url.endsWith("/api/v1/guard/pqc/attest"));
  assert.equal(pqc.accepts[0].amount, "15000");

  const toml = readFileSync(
    path.join(root, "artifacts/api-server/.replit-artifact/artifact.toml"),
    "utf8",
  );
  assert.ok(
    toml.includes('"/.well-known/paycheck.json"'),
    "api-server artifact.toml must register /.well-known/paycheck.json",
  );
});
