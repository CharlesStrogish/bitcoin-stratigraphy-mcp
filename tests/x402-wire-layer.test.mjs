// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const root = path.resolve(import.meta.dirname, "..");
const apiRequire = createRequire(path.join(root, "artifacts/api-server/package.json"));
const express = apiRequire("express");
const { slh_dsa_sha2_128s } = apiRequire("@noble/post-quantum/slh-dsa.js");
const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const guard = await load("lib/x402-guard");
const { createFacilitatorRouter } = await load("lib/x402-facilitator-router");
const { PAID_X402_ROUTES } = await load("lib/x402-paid-routes");
const { registerPublicCors } = await load("middleware/publicCors");
const { createPublicRateLimiter, createPublicWebRateLimitMiddleware } =
  await load("middleware/rateLimiter");
const { registerRugPullGuardRoutes } = await load("routes/rug-pull-guard");
const { registerContextPoisoningGuardRoutes } = await load("routes/context-poisoning-guard");
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerPreflightSealRoutes } = await load("routes/preflight-seal");
const { registerMandateWitnessRoutes } = await load("routes/mandate-witness");
const { registerMcpDriftStratumRoutes } = await load("routes/mcp-drift-stratum");
const { guardDiscoveryInputs } = await load("lib/x402-guard-discovery");
const { pqcAttestDiscoveryInput } = await load("lib/pqc-guard-discovery");
const { preflightSealDiscoveryInput } = await load("lib/preflight-guard-discovery");
const { mandateWitnessDiscoveryInput } = await load("lib/mandate-witness-discovery");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const BODIES = [
  {
    source_id: "wire-test",
    items: [{ id: "a", source_type: "rag_chunk", content: "Totals reconcile." }],
  },
  guardDiscoveryInputs.pin,
  guardDiscoveryInputs.verify,
  pqcAttestDiscoveryInput,
  preflightSealDiscoveryInput,
  mandateWitnessDiscoveryInput,
  { public_server_id: "com.bitcoinstratigraphy/mcp" },
];
const AMOUNTS = ["5000", "5000", "5000", "15000", "18000", "15000", "5000"];

async function listen(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

/** Paid app whose facilitator never answers: any wait on it would hang. */
async function paidApp(t) {
  const calls = { verify: 0, settle: 0 };
  const facilitator = express();
  facilitator.get("/supported", () => {});
  facilitator.post("/verify", () => (calls.verify += 1));
  facilitator.post("/settle", () => (calls.settle += 1));
  const env = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: await listen(t, facilitator),
  };
  const pqc = {
    BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(
      slh_dsa_sha2_128s.keygen(new Uint8Array(randomBytes(48))).secretKey,
    ).toString("hex"),
  };
  const dir = mkdtempSync(path.join(tmpdir(), "x402-wire-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = generateKeyPairSync("ed25519").privateKey;
  const app = express();
  registerPublicCors(app, createPublicWebRateLimitMiddleware(createPublicRateLimiter()));
  registerRugPullGuardRoutes(app, key, env);
  registerContextPoisoningGuardRoutes(app, key, env);
  registerPqcAttestRoutes(app, key, env, pqc);
  registerPreflightSealRoutes(app, key, env, pqc);
  registerMandateWitnessRoutes(app, key, env, pqc, { logPath: path.join(dir, "m.jsonl") });
  registerMcpDriftStratumRoutes(app, key, env, pqc, { logPath: path.join(dir, "s.jsonl") });
  return { base: await listen(t, app), calls };
}

const post = (url, body, headers = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3_000),
  });

test("unpaid quotes for all 7 routes return 402 under 200 ms without the facilitator", async (t) => {
  const { base, calls } = await paidApp(t);
  // Quotes are built at boot; give that local, network-free work a moment.
  await new Promise((resolve) => setTimeout(resolve, 250));
  for (const [i, route] of PAID_X402_ROUTES.entries()) {
    const started = performance.now();
    const response = await post(base + route, BODIES[i]);
    const body = await response.json();
    const elapsed = performance.now() - started;
    t.diagnostic(`${route} 402 in ${elapsed.toFixed(1)} ms`);
    assert.equal(response.status, 402, route);
    assert.ok(elapsed < 200, `${route} took ${elapsed} ms`);
    const challenge = JSON.parse(
      Buffer.from(response.headers.get("payment-required"), "base64").toString("utf8"),
    );
    assert.equal(challenge.x402Version, 2);
    assert.equal(challenge.error, "PAYMENT-SIGNATURE header is required");
    assert.equal(challenge.resource.url, base + route);
    assert.equal(challenge.accepts[0].network, "eip155:8453");
    assert.equal(challenge.accepts[0].payTo, PAY_TO);
    assert.equal(challenge.accepts[0].amount, AMOUNTS[i]);
    assert.deepEqual(body.accepts, challenge.accepts);
    assert.deepEqual(body.extensions, challenge.extensions);
  }
  assert.deepEqual(calls, { verify: 0, settle: 0 });
});

test("cached quotes are byte-identical to the SDK-built challenge", async (t) => {
  const facilitator = express();
  facilitator.get("/supported", (_req, res) =>
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  );
  const env = { X402_PAY_TO: PAY_TO, X402_FACILITATOR_URL: await listen(t, facilitator) };
  const app = express();
  registerContextPoisoningGuardRoutes(app, generateKeyPairSync("ed25519").privateKey, env);
  const url = (await listen(t, app)) + "/api/v1/guard/context/verify";
  await new Promise((resolve) => setTimeout(resolve, 250));
  const cached = await post(url, BODIES[0]);
  // A browser-style Accept and User-Agent takes the SDK path instead.
  const sdk = await post(url, BODIES[0], { Accept: "text/html", "User-Agent": "Mozilla/5.0" });
  const decode = (response) =>
    Buffer.from(response.headers.get("payment-required"), "base64").toString("utf8");
  assert.equal(cached.status, 402);
  assert.equal(sdk.status, 402);
  assert.equal(decode(cached), decode(sdk));
});

test("paid routes answer preflight with 204, scoped CORS and draft-12 RateLimit fields", async (t) => {
  const { base } = await paidApp(t);
  for (const [i, route] of PAID_X402_ROUTES.entries()) {
    const preflight = await fetch(base + route, {
      method: "OPTIONS",
      headers: { Origin: "https://agent.example", "Access-Control-Request-Method": "POST" },
    });
    assert.equal(preflight.status, 204, route);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.equal(preflight.headers.get("access-control-allow-methods"), "POST, GET, OPTIONS");
    assert.match(preflight.headers.get("access-control-allow-headers"), /X-BS-Receipt/);
    const quoted = await post(base + route, BODIES[i], { Origin: "https://bitcoinstratigraphy.com" });
    assert.equal(quoted.headers.get("access-control-allow-origin"), "*");
    for (const response of [preflight, quoted]) {
      const exposed = response.headers.get("access-control-expose-headers").split(", ");
      for (const name of ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE", "RateLimit-Policy", "RateLimit"])
        assert.ok(exposed.includes(name), `${route} ${name}`);
    }
    assert.match(
      quoted.headers.get("ratelimit-policy"),
      /^"public";q=100;w=900, "[a-z-]+";q=60;w=60$/,
    );
    assert.match(
      quoted.headers.get("ratelimit"),
      /^"public";a=\d+;w=900, "[a-z-]+";a=\d+;w=60$/,
    );
  }
  const other = await fetch(base + "/static/verify.html", { method: "OPTIONS" });
  assert.equal(other.status, 200);
  assert.equal(other.headers.get("ratelimit"), null);
});

test("a 429 on a paid route reports zero available quota", async (t) => {
  const { base } = await paidApp(t);
  const url = base + "/api/v1/guard/context/verify";
  let response;
  for (let i = 0; i < 61; i++) response = await post(url, BODIES[0]);
  assert.equal(response.status, 429);
  assert.match(response.headers.get("ratelimit"), /"context-guard";a=0;w=60$/);
});

const reply = (status, body) => (_req, res) =>
  typeof body === "string" ? res.status(status).send(body) : res.status(status).json(body);
const verified = reply(200, { isValid: true, payer: "0x1" });
const settled = reply(200, { success: true, transaction: "0xabc", network: "eip155:8453" });

async function peer(t, name, handlers) {
  const calls = { verify: 0, settle: 0 };
  const app = express();
  app.use(express.json());
  for (const op of ["verify", "settle"])
    app.post(`/${op}`, (req, res) => {
      calls[op] += 1;
      handlers[op]?.(req, res);
    });
  return { name, calls, config: { url: await listen(t, app) } };
}

const router = (peers, options = {}) =>
  createFacilitatorRouter(peers, {
    isTransient: guard.isTransientVerifyError,
    describe: guard.extractFacilitatorErrorDiagnostics,
    ...options,
  });
const payment = () => ({ x402Version: 2, payload: {} });

test("verify fails over on 503, 429 and timeout, and a cooling peer goes last", async (t) => {
  for (const verify of [reply(503, "down"), reply(429, "slow down"), () => {}]) {
    const first = await peer(t, "cdp", { verify });
    const second = await peer(t, "payai", { verify: verified });
    const client = router([first, second], { verifyTimeoutMs: 150 });
    assert.equal((await client.verify(payment(), {})).isValid, true);
    await client.verify(payment(), {});
    assert.equal(first.calls.verify, 1, "circuit breaker deprioritizes the failed peer");
    assert.equal(second.calls.verify, 2);
  }
});

test("verify rejection is final and is never shopped to another facilitator", async (t) => {
  for (const status of [200, 400]) {
    const first = await peer(t, "cdp", {
      verify: reply(status, { isValid: false, invalidReason: "insufficient_funds" }),
    });
    const second = await peer(t, "payai", { verify: verified });
    const outcome = await router([first, second])
      .verify(payment(), {})
      .catch((error) => error);
    assert.equal(outcome.invalidReason, "insufficient_funds");
    assert.equal(second.calls.verify, 0);
  }
});

test("settle fails over only when nothing can have been submitted", async (t) => {
  const closed = express().listen(0, "127.0.0.1");
  await once(closed, "listening");
  const closedUrl = `http://127.0.0.1:${closed.address().port}`;
  await new Promise((resolve) => closed.close(resolve));
  const refused = { name: "cdp", config: { url: closedUrl } };
  const safe = [
    refused,
    await peer(t, "cdp", { settle: reply(429, "slow down") }),
    await peer(t, "cdp", { settle: reply(503, { success: false, transaction: "", network: "eip155:8453" }) }),
  ];
  for (const first of safe) {
    const second = await peer(t, "payai", { settle: settled });
    assert.equal((await router([first, second]).settle(payment(), {})).success, true);
    assert.equal(second.calls.settle, 1);
  }
  const ambiguous = [
    () => {},
    reply(502, "Bad Gateway"),
    reply(503, "Service Unavailable"),
    reply(500, { success: false, transaction: "", network: "eip155:8453" }),
    reply(503, { success: false, transaction: "0xabc", network: "eip155:8453" }),
  ];
  for (const settle of ambiguous) {
    const first = await peer(t, "cdp", { settle });
    const second = await peer(t, "payai", { settle: settled });
    await assert.rejects(router([first, second], { settleTimeoutMs: 150 }).settle(payment(), {}));
    assert.equal(second.calls.settle, 0);
  }
});

test("CDP 401/403 fails over on verify and settle and cools CDP down", async (t) => {
  const bodies = [
    "Unauthorized",
    { error: "unauthorized" },
    { isValid: false, invalidReason: "unauthorized", success: false, errorReason: "unauthorized", transaction: "", network: "eip155:8453" },
  ];
  for (const status of [401, 403]) {
    for (const body of bodies) {
      for (const operation of ["verify", "settle"]) {
        const first = await peer(t, "cdp", { [operation]: reply(status, body) });
        const second = await peer(t, "payai", { verify: verified, settle: settled });
        const client = router([first, second]);
        const result = await client[operation](payment(), {});
        assert.equal(result.isValid ?? result.success, true, `${operation} ${status}`);
        await client[operation](payment(), {});
        assert.equal(first.calls[operation], 1, "CDP is cooling down");
        assert.equal(second.calls[operation], 2);
      }
    }
  }
});

test("buyer 400/422 rejections and any named transaction never fail over", async (t) => {
  const rejection = { isValid: false, invalidReason: "invalid_signature", success: false, errorReason: "invalid_signature", transaction: "", network: "eip155:8453" };
  const cases = [
    ...["verify", "settle"].flatMap((operation) =>
      [400, 422].map((status) => [operation, reply(status, rejection)]),
    ),
    ["settle", reply(401, { ...rejection, transaction: "0xabc" })],
  ];
  for (const [operation, handler] of cases) {
    const first = await peer(t, "cdp", { [operation]: handler });
    const second = await peer(t, "payai", { verify: verified, settle: settled });
    await assert.rejects(router([first, second])[operation](payment(), {}));
    assert.equal(second.calls[operation], 0);
  }
});

test("a credential rejection by every peer is never reported as a settled verdict", async (t) => {
  const settle = reply(403, { success: false, errorReason: "unauthorized", transaction: "", network: "eip155:8453" });
  const peers = [await peer(t, "cdp", { settle }), await peer(t, "payai", { settle })];
  const error = await router(peers).settle(payment(), {}).catch((thrown) => thrown);
  assert.equal(error.settlementUncertain, true);
});

test("peer selection: CDP needs both credentials; PayAI is the app default", () => {
  const names = (env) => guard.configuredFacilitatorNames({ X402_PAY_TO: PAY_TO, ...env });
  const cdp = { CDP_API_KEY_ID: "id", CDP_API_KEY_SECRET: "secret" };
  assert.deepEqual(names(cdp), ["cdp", "payai"]);
  assert.deepEqual(names({ CDP_API_KEY_ID: "id" }), []);
  const env = { X402_PAY_TO: PAY_TO, CDP_API_KEY_SECRET: "secret" };
  guard.applyDefaultFacilitator(env);
  assert.deepEqual(guard.configuredFacilitatorNames(env), ["payai"]);
  assert.doesNotMatch(JSON.stringify(names(cdp)), /secret|http/);
});

test("sbom:generate emits CycloneDX JSON with matching checksums", () => {
  const read = (name) => readFileSync(path.join(root, name));
  const before = [read("sbom.cdx.json"), read("BUILD_CHECKSUMS.sha256")];
  execFileSync("npm", ["run", "--silent", "sbom:generate"], { cwd: root });
  assert.deepEqual(read("sbom.cdx.json"), before[0], "committed SBOM is reproducible");
  assert.deepEqual(read("BUILD_CHECKSUMS.sha256"), before[1]);
  const sbom = JSON.parse(before[0]);
  assert.equal(sbom.bomFormat, "CycloneDX");
  assert.ok(sbom.components.length > 100);
  for (const line of before[1].toString().trim().split("\n")) {
    const [digest, file] = line.split("  ");
    assert.equal(createHash("sha256").update(read(file)).digest("hex"), digest, file);
  }
});
