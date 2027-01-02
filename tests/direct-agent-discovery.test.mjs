import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import express from "../artifacts/api-server/node_modules/express/index.js";
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";
import { JSON_DISCOVERY_PATHS, agentDiscoveryHeaders } from "../artifacts/bitcoin-stratigraphy-dashboard/agent-discovery-headers.mjs";

const load = (name) => tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
const { buildX402DomainDiscovery } = await load("lib/x402-domain-discovery");
const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerRugPullGuardRoutes } = await load("routes/rug-pull-guard");
const { registerContextPoisoningGuardRoutes } = await load("routes/context-poisoning-guard");
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerPreflightSealRoutes } = await load("routes/preflight-seal");
const { registerMandateWitnessRoutes } = await load("routes/mandate-witness");
const { registerMcpDriftStratumRoutes } = await load("routes/mcp-drift-stratum");
const { apiRootAliases } = await load("middleware/apiRootAliases");
const key = generateKeyPairSync("ed25519").privateKey;
const pqcTestKeyHex = Buffer.from(
  slh_dsa_sha2_128s.keygen(new Uint8Array(randomBytes(48))).secretKey,
).toString("hex");
const pqcEnv = { BS_PQC_SLH_DSA_SECRET_KEY_HEX: pqcTestKeyHex };
const canonical = "https://bitcoinstratigraphy.com";
const payTo = "0x1234567890123456789012345678901234567890";
const cardGuardPaths = [
  "/api/v1/guard/context/verify", "/api/v1/guard/manifest/pin",
  "/api/v1/guard/manifest/verify",
];
const paths = [
  ...cardGuardPaths,
  "/api/v1/guard/pqc/attest",
  "/api/v1/guard/preflight/seal",
  "/api/v1/witness/mandate/seal",
  "/api/v1/stratum/drift/query",
];

async function listen(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t) {
  let paymentCalls = 0;
  const facilitator = express();
  facilitator.get("/supported", (_req, res) => res.json({
    kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
    extensions: ["bazaar"], signers: {},
  }));
  facilitator.post(["/verify", "/settle"], (_req, res) => {
    paymentCalls++;
    res.sendStatus(500);
  });
  const facilitatorUrl = await listen(t, facilitator);
  const env = { X402_PAY_TO: payTo, X402_FACILITATOR_URL: facilitatorUrl };
  const app = express();
  app.use(apiRootAliases);
  registerX402DiscoveryRoutes(app, env);
  registerA2aDiscoveryRoutes(app, key);
  registerRugPullGuardRoutes(app, key, env);
  registerContextPoisoningGuardRoutes(app, key, env);
  registerPqcAttestRoutes(app, key, env, pqcEnv);
  registerPreflightSealRoutes(app, key, env, pqcEnv);
  registerMandateWitnessRoutes(app, key, env, pqcEnv);
  registerMcpDriftStratumRoutes(app, key, env, pqcEnv);
  const api = await listen(t, app);
  const validator = express();
  registerRugPullGuardRoutes(validator, key, {});
  registerContextPoisoningGuardRoutes(validator, key, {});
  registerPqcAttestRoutes(validator, key, {}, pqcEnv);
  registerPreflightSealRoutes(validator, key, {}, pqcEnv);
  registerMandateWitnessRoutes(validator, key, {}, pqcEnv);
  registerMcpDriftStratumRoutes(validator, key, {}, pqcEnv);
  const unpaidValidator = await listen(t, validator);
  const directory = await mkdtemp(path.join(tmpdir(), "direct-discovery-"));
  await writeFile(path.join(directory, "index.html"), "<html>SPA MUST NOT LEAK</html>");
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dashboard = await listen(t, createFrontendApp({
    publicDirectory: directory, discoveryOrigin: api,
  }));
  return { api, dashboard, unpaidValidator, paymentCalls: () => paymentCalls };
}

test("all four discovery paths are direct public JSON in API, /api aliases and dashboard, never redirects or SPA HTML", async (t) => {
  const { api, dashboard, paymentCalls } = await fixture(t);
  const documents = new Map();
  for (const base of [api, api + "/api", dashboard]) {
    for (const route of JSON_DISCOVERY_PATHS) {
      const response = await fetch(base + route, {
        redirect: "manual", headers: { Origin: canonical, Authorization: "Bearer never-forward-or-echo" },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("location"), null);
      assert.equal(response.headers.get("content-type"),
        `application/${route === "/.well-known/agent-card.json" ? "a2a+json" : "json"}; charset=utf-8`);
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      assert.equal(response.headers.get("access-control-allow-credentials"), null);
      assert.match(response.headers.get("cache-control"), /^public, max-age=3600$/);
      const text = await response.text();
      assert.ok(JSON.parse(text));
      assert.doesNotMatch(text, /<html|SPA MUST NOT LEAK|never-forward-or-echo/);
      if (documents.has(route)) assert.equal(text, documents.get(route));
      documents.set(route, text);
      const head = await fetch(base + route, { method: "HEAD", redirect: "manual" });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), "");
    }
  }
  assert.equal(documents.get(JSON_DISCOVERY_PATHS[0]), documents.get(JSON_DISCOVERY_PATHS[1]));
  assert.equal(documents.get(JSON_DISCOVERY_PATHS[2]), documents.get(JSON_DISCOVERY_PATHS[3]));
  assert.equal(paymentCalls(), 0);
});

test("compact x402 discovery matches actual unpaid 402 terms and examples on all three live guard schemas", async (t) => {
  const { api, unpaidValidator, paymentCalls } = await fixture(t);
  const response = await fetch(api + "/.well-known/x402");
  const body = await response.text();
  assert.ok(Buffer.byteLength(body) < 16 * 1024);
  const manifest = JSON.parse(body);
  assert.equal(manifest.x402Version, 2);
  assert.deepEqual(manifest.resources.map((resource) => resource.url), paths.map((route) => canonical + route));
  for (const resource of manifest.resources) {
    assert.equal(resource.method, "POST");
    const route = new URL(resource.url).pathname;
    const challengeResponse = await fetch(api + route, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body:
        route === "/api/v1/guard/preflight/seal" ||
        route === "/api/v1/witness/mandate/seal" ||
        route === "/api/v1/stratum/drift/query"
          ? JSON.stringify(resource.example)
          : "{}",
    });
    assert.equal(challengeResponse.status, 402);
    const challenge = JSON.parse(Buffer.from(challengeResponse.headers.get("payment-required"), "base64").toString());
    assert.equal(manifest.x402Version, challenge.x402Version);
    for (const field of ["scheme", "payTo", "network", "asset", "amount"])
      assert.equal(resource.accepts[0][field], challenge.accepts[0][field], field);
    assert.equal(
      resource.accepts[0].amount,
      route === "/api/v1/guard/preflight/seal"
        ? "18000"
        : route === "/api/v1/guard/pqc/attest" ||
            route === "/api/v1/witness/mandate/seal"
          ? "15000"
          : "5000",
    );
    assert.equal(resource.description, challenge.resource.description);
    assert.deepEqual(resource.example, challenge.extensions.bazaar.info.input.body);
    const validated = await fetch(unpaidValidator + route, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(resource.example),
    });
    assert.equal(validated.status, 200, await validated.text());
  }
  assert.equal(paymentCalls(), 0, "discovery and unpaid probes must never verify or settle a payment");
});

test("x402 discovery tracks configured network and per-route prices, and never invents terms when disabled", async () => {
  const manifest = await buildX402DomainDiscovery({
    X402_PAY_TO: payTo, X402_NETWORK: "eip155:84532",
    X402_GUARD_CONTEXT_PRICE: "$0.001", X402_GUARD_PIN_PRICE: "$0.002",
    X402_GUARD_VERIFY_PRICE: "$0.003", X402_GUARD_PQC_PRICE: "$0.015",
    X402_GUARD_PREFLIGHT_PRICE: "$0.018",
    X402_WITNESS_MANDATE_PRICE: "$0.015",
    X402_STRATUM_DRIFT_PRICE: "$0.005",
  });
  assert.deepEqual(manifest.resources.map(({ accepts: [terms] }) => terms.amount), ["1000", "2000", "3000", "15000", "18000", "15000", "5000"]);
  for (const { accepts: [terms] } of manifest.resources) {
    assert.equal(terms.payTo, payTo);
    assert.equal(terms.network, "eip155:84532");
    assert.equal(terms.asset.toLowerCase(), "0x036cbd53842c5426634e7929541ec2318f3dcf7e");
  }
  const disabled = await buildX402DomainDiscovery({});
  assert.equal(disabled.paymentStatus, "disabled");
  assert.deepEqual(disabled.resources, []);
});

test("signed card mirrors advertise only real interfaces, four live SDKs and truthful guard skills", async (t) => {
  const { api } = await fixture(t);
  const card = await (await fetch(api + "/.well-known/agent-card.json")).json();
  assert.equal(
    card.name,
    "Bitcoin Stratigraphy — Fail-Closed AI Agent Security & Post-Quantum Verification",
  );
  const trust = card.capabilities.extensions.find((entry) => entry.uri.endsWith("/extensions/trust/v1")).params;
  assert.equal(trust.url, canonical);
  assert.deepEqual(card.supportedInterfaces.map(({ url }) => url), [canonical + "/mcp", canonical + "/openapi.json"]);
  for (const flag of ["streaming", "pushNotifications"])
    assert.equal(card.capabilities[flag], false);
  assert.deepEqual(card.defaultInputModes, ["application/json"]);
  assert.deepEqual(card.defaultOutputModes, ["application/json"]);
  assert.equal(card.securitySchemes.x402.httpAuthSecurityScheme.scheme, "x402");
  assert.equal(card.securitySchemes.l402.httpAuthSecurityScheme.scheme, "L402");
  assert.equal(card.securitySchemes.nip98.httpAuthSecurityScheme.scheme, "Nostr");
  assert.equal(card.signatures.length, 1, "retain the existing signed discovery contract");
  const endpoints = new Set(Object.values(trust.skillEndpoints).flat());
  assert.deepEqual([...endpoints].sort(), [...cardGuardPaths, "/mcp", "/grounding"].map((route) => canonical + route).sort());
  assert.doesNotMatch(JSON.stringify(card), /https:\/\/bitcoinstratigraphy\.com\/a2a/);
  assert.deepEqual(trust.clientPackages.map(({ name, version }) => [name, version]), [
    ["bitcoin-stratigraphy-enterprise", "0.3.0"], ["bitcoin-stratigraphy-mcp-client", "0.1.0"],
    ["@bitcoin-stratigraphy/sdk", "0.1.0"], ["@bitcoinstratigraphy/agent-yield", "0.4.0"],
  ]);
});

test("dashboard rejects redirect and HTML upstreams rather than disguising them as discovery", async (t) => {
  const upstream = express();
  upstream.get("/.well-known/x402", (_req, res) => res.redirect("/elsewhere"));
  upstream.get("/.well-known/agent.json", (_req, res) => res.type("html").send("<html>bad</html>"));
  const discoveryOrigin = await listen(t, upstream);
  const dashboard = await listen(t, createFrontendApp({ discoveryOrigin }));
  for (const route of ["/.well-known/x402", "/.well-known/agent.json"]) {
    const response = await fetch(dashboard + route, { redirect: "manual" });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("location"), null);
    assert.deepEqual(await response.json(), { error: "DISCOVERY_UNAVAILABLE" });
  }
});

test("all direct discovery paths have frontend JSON headers, shared API routing and both guide pointers", async () => {
  const manifest = await readFile(new URL("../artifacts/api-server/.replit-artifact/artifact.toml", import.meta.url), "utf8");
  for (const route of JSON_DISCOVERY_PATHS) {
    assert.ok(manifest.includes(`"${route}"`), route);
    const headers = new Map();
    agentDiscoveryHeaders({ url: route }, {
      setHeader: (key, value) => headers.set(key, value), removeHeader: (key) => headers.delete(key),
    }, () => {});
    assert.equal(headers.get("Content-Type"),
      `application/${route === "/.well-known/agent-card.json" ? "a2a+json" : "json"}; charset=utf-8`);
    assert.equal(headers.get("Access-Control-Allow-Origin"), "*");
  }
  for (const guide of ["llms.txt", "llms-full.txt"]) {
    const text = await readFile(new URL(`../artifacts/bitcoin-stratigraphy-dashboard/public/${guide}`, import.meta.url), "utf8");
    for (const route of ["/.well-known/x402", "/.well-known/agent-card.json"])
      assert.ok(text.includes(canonical + route), guide);
  }
});
