import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");

const { registerA2aDiscoveryRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/a2a-discovery.ts",
  import.meta.url,
);
const { registerPaycheckDiscoveryRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/paycheck-discovery.ts",
  import.meta.url,
);
const { registerX402DiscoveryRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/x402-discovery.ts",
  import.meta.url,
);
const { registerContextPoisoningGuardRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/context-poisoning-guard.ts",
  import.meta.url,
);
const { registerRugPullGuardRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/rug-pull-guard.ts",
  import.meta.url,
);
const { registerPqcAttestRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/pqc-attest.ts",
  import.meta.url,
);
const { loadToolIntegrityKey } = await tsImport(
  "../artifacts/api-server/src/lib/tool-integrity.ts",
  import.meta.url,
);

const L11_SLUG = "post-quantum-ai-agent-receipts-fips-205-shrincs-x402";
const TEST_PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";

test("L11 blog post serves HTTP 200 with BlogPosting JSON-LD, SHRINCS PR #2407, FIPS 205, #pqc-verifier, and /security#threat-model", async (t) => {
  const server = createFrontendApp().listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;

  const bareRes = await fetch(`${base}/blog/${L11_SLUG}`, { redirect: "manual" });
  assert.equal(bareRes.status, 301);
  assert.equal(bareRes.headers.get("location"), `/blog/${L11_SLUG}/`);

  const res = await fetch(`${base}/blog/${L11_SLUG}/`, { redirect: "manual" });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes(`https://bitcoinstratigraphy.com/blog/${L11_SLUG}/`));
  assert.ok(html.includes("BIP PR #2407"));
  assert.ok(html.includes("SHRINCS"));
  assert.ok(html.includes("SLH-DSA-SHA2-128s"));
  assert.ok(html.includes("NIST FIPS 205"));
  assert.ok(html.includes("/static/verify.html#pqc-verifier"));
  assert.ok(html.includes("/security#threat-model"));
  assert.doesNotMatch(html, /@bitcoin-stratigraphy\/agent-yield/);

  const ldMatch = html.match(
    /<script id="blog-jsonld" type="application\/ld\+json">([^<]+)<\/script>/,
  );
  assert.ok(ldMatch, "expected BlogPosting JSON-LD");
  const schema = JSON.parse(ldMatch[1]);
  assert.equal(schema["@type"], "BlogPosting");
  assert.equal(schema.datePublished, "2026-12-14");
  assert.equal(schema.author?.name, "Charles R. Strogish");
  assert.equal(schema.publisher?.name, "Bitcoin Stratigraphy");
  assert.ok(schema.keywords.includes("NIST FIPS 205"));
  assert.ok(schema.keywords.includes("SHRINCS"));
  assert.ok(schema.keywords.includes("BIP PR 2407"));
});

test("/static/verify.html exposes #pqc-verifier with connect-src 'none' and /security exposes #threat-model with In-Scope and Out-of-Scope sections", async (t) => {
  const server = createFrontendApp().listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;

  const verifyRes = await fetch(`${base}/static/verify.html`);
  assert.equal(verifyRes.status, 200);
  const verifyHtml = await verifyRes.text();
  assert.ok(verifyHtml.includes('id="pqc-verifier"'));
  assert.ok(verifyHtml.includes("connect-src 'none'"));
  // The response header must stay identical to the page's own meta policy.
  assert.equal(
    verifyRes.headers.get("content-security-policy"),
    verifyHtml.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1],
  );

  const secRes = await fetch(`${base}/security/`);
  assert.equal(secRes.status, 200);
  const secHtml = await secRes.text();
  assert.ok(secHtml.includes('id="threat-model"'));
  assert.ok(secHtml.includes("Public Threat Model &amp; Cryptographic Boundaries"));
  assert.ok(secHtml.includes("What Fail-Closed Math Guarantees (In Scope)"));
  assert.ok(secHtml.includes("Explicit Out-of-Scope Boundaries (Not Claimed)"));
  assert.ok(secHtml.includes("/static/verify.html#pqc-verifier"));
});

test("/.well-known/agent-card.json reflects 20 tools, a2a-x402 extension, sample URL, permissionless flags, and covenant.json link", async (t) => {
  const app = express();
  registerA2aDiscoveryRoutes(app, loadToolIntegrityKey());
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;

  const res = await fetch(`${base}/.well-known/agent-card.json`);
  assert.equal(res.status, 200);
  const card = await res.json();
  assert.match(card.description, /20 live MCP tools/);
  assert.doesNotMatch(card.description, /\b19\b/);
  assert.doesNotMatch(card.name, /Data Engine/);
  const trust = card.capabilities.extensions.find((entry) => entry.uri.endsWith("/extensions/trust/v1")).params;
  assert.equal(
    trust.sampleInvocationUrl,
    "https://bitcoinstratigraphy.com/api/v1/guard/context/verify",
  );
  assert.equal(trust.humanPermissionRequired, false);
  assert.equal(trust.kycRequired, false);
  assert.equal(trust.selfServeX402, true);
  assert.ok(Array.isArray(card.capabilities?.extensions));
  const x402Ext = card.capabilities.extensions.find(
    (e) => e.params?.extension === "a2a-x402",
  );
  assert.ok(x402Ext, "expected a2a-x402 extension");
  assert.equal(x402Ext.params.payTo, TEST_PAY_TO);
  assert.equal(x402Ext.params.network, "base");
  assert.equal(x402Ext.params.asset, "USDC");
  assert.equal(trust.links.covenant, "https://bitcoinstratigraphy.com/.well-known/covenant.json");
  assert.equal(trust.links.integrity, "https://bitcoinstratigraphy.com/.well-known/integrity.json");
  assert.equal(trust.links.jwks, "https://bitcoinstratigraphy.com/.well-known/jwks.json");
  assert.equal(trust.links.x402, "https://bitcoinstratigraphy.com/.well-known/x402.json");
  assert.equal(trust.links.paycheck, "https://bitcoinstratigraphy.com/.well-known/paycheck.json");
  assert.equal(trust.links.threatModel, "https://bitcoinstratigraphy.com/security#threat-model");
  assert.equal(trust.links.pqcVerifier, "https://bitcoinstratigraphy.com/static/verify.html#pqc-verifier");
});

test("/.well-known/paycheck.json maintains 4/4 x402.json parity and every testRequest.body passes live endpoint validation (402 unpaid, 200 when unpaid-bypass disabled)", async (t) => {
  const paidEnv = { X402_PAY_TO: TEST_PAY_TO, X402_NETWORK: "eip155:84532" };
  const key = loadToolIntegrityKey();

  const paidApp = express();
  registerPaycheckDiscoveryRoutes(paidApp, paidEnv);
  registerX402DiscoveryRoutes(paidApp, paidEnv);
  registerContextPoisoningGuardRoutes(paidApp, key, paidEnv);
  registerRugPullGuardRoutes(paidApp, key, paidEnv);
  registerPqcAttestRoutes(paidApp, key, paidEnv);
  const paidServer = paidApp.listen(0, "127.0.0.1");
  t.after(() => paidServer.close());
  await once(paidServer, "listening");
  const paidBase = `http://127.0.0.1:${paidServer.address().port}`;

  // Also mount the 4 live endpoints without payment gate to prove every testRequest.body
  // passes each route's strict schema validator (never 400 Bad Request).
  const validatorApp = express();
  const dormantEnv = {};
  registerContextPoisoningGuardRoutes(validatorApp, key, dormantEnv);
  registerRugPullGuardRoutes(validatorApp, key, dormantEnv);
  registerPqcAttestRoutes(validatorApp, key, dormantEnv);
  const validatorServer = validatorApp.listen(0, "127.0.0.1");
  t.after(() => validatorServer.close());
  await once(validatorServer, "listening");
  const validatorBase = `http://127.0.0.1:${validatorServer.address().port}`;

  const [paycheckDoc, x402Doc] = await Promise.all([
    fetch(`${paidBase}/.well-known/paycheck.json`).then((r) => r.json()),
    fetch(`${paidBase}/.well-known/x402.json`).then((r) => r.json()),
  ]);

  assert.deepEqual(paycheckDoc.payTo, [TEST_PAY_TO]);
  assert.equal(paycheckDoc.endpoints.length, 4);
  const x402Urls = new Set(x402Doc.resources.map((r) => r.url));
  for (const ep of paycheckDoc.endpoints) {
    assert.ok(
      x402Urls.has(ep.url),
      `paycheck.json endpoint ${ep.url} must be present in x402.json resources`,
    );
  }

  for (const ep of paycheckDoc.endpoints) {
    const pathname = new URL(ep.url).pathname;
    const unpaidRes = await fetch(`${paidBase}${pathname}`, {
      method: ep.testRequest.method,
      headers: ep.testRequest.headers,
      body: JSON.stringify(ep.testRequest.body),
    });
    assert.equal(
      unpaidRes.status,
      402,
      `${pathname} must return 402 Payment Required when unpaid`,
    );

    const validatedRes = await fetch(`${validatorBase}${pathname}`, {
      method: ep.testRequest.method,
      headers: ep.testRequest.headers,
      body: JSON.stringify(ep.testRequest.body),
    });
    assert.notEqual(
      validatedRes.status,
      400,
      `${pathname} testRequest.body must pass schema validation (never 400)`,
    );
    assert.ok(
      validatedRes.status === 200 || validatedRes.status === 503,
      `${pathname} expected 200 (or 503 if PQC key unset in CI), got ${validatedRes.status}`,
    );
  }
});

test("/docs reflects 20 MCP tools and homepage HTML contains FIPS 205 meta tags and expanded JSON-LD sameAs authority graph", () => {
  const docsHtml = readFileSync(
    path.join(root, "artifacts/api-server/src/public/docs/index.html"),
    "utf8",
  );
  assert.ok(docsHtml.includes("20 Fiduciary-grade MCP Tools"));
  assert.doesNotMatch(docsHtml, /\b19 Fiduciary-grade MCP Tools\b/);
  assert.ok(docsHtml.includes("/static/verify.html#pqc-verifier"));
  assert.ok(docsHtml.includes("/security#threat-model"));

  const homeHtml = readFileSync(
    path.join(root, "artifacts/bitcoin-stratigraphy-dashboard/dist/public/index.html"),
    "utf8",
  );
  assert.ok(homeHtml.includes("Zero-Custody AI Agent Security &amp; Post-Quantum Receipts"));
  assert.ok(homeHtml.includes("NIST FIPS 205"));
  assert.ok(homeHtml.includes("SLH-DSA-SHA2-128s"));
  const schemas = [
    ...homeHtml.matchAll(
      /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    ),
  ].flatMap((m) => {
    const parsed = JSON.parse(m[1]);
    return parsed["@graph"] ?? [parsed];
  });
  const software = schemas.find(
    (s) => s["@id"] === "https://bitcoinstratigraphy.com/#software",
  );
  assert.ok(software, "expected #software JSON-LD node");
  for (const url of [
    "https://latlas.dev/en/a2a/bitcoinstratigraphy.com",
    "https://latlas.dev/en/mcp/com.bitcoinstratigraphy/mcp",
    "https://payapi.market/provider/bitcoin-stratigraphy",
    "https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp",
    "https://www.npmjs.com/package/@bitcoinstratigraphy/agent-yield",
    "https://pypi.org/project/bitcoin-stratigraphy-enterprise/",
    "https://glama.ai/mcp/connectors/com.bitcoinstratigraphy/mcp",
  ]) {
    assert.ok(software.sameAs.includes(url), `missing sameAs URL: ${url}`);
  }
});
