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
import { parse as parseYaml } from "../artifacts/api-server/node_modules/yaml/dist/index.js";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const { registerDocsRoutes } = await load("routes/docs");
const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const key = generateKeyPairSync("ed25519").privateKey;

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

test("Step 1: GET /enterprise-routing returns HTTP 200 HTML with all 3 gateway configs, 5-rail matrix, discovery links, one-click Copy buttons, and zero black-box copy", async (t) => {
  const app = express();
  registerDocsRoutes(app, path.join(root, "artifacts/api-server/src/public"));
  const base = await listen(t, app);

  const res = await fetch(`${base}/enterprise-routing`);
  assert.equal(res.status, 200);
  const html = await res.text();

  // Exact SEO metadata & JSON-LD
  assert.ok(
    html.includes(
      "<title>Enterprise Wholesale Routing Hub (AWS AgentCore, Azure AI Gateway, Google A2A/AP2) — Bitcoin Stratigraphy</title>",
    ),
  );
  assert.ok(
    html.includes('<link rel="canonical" href="https://bitcoinstratigraphy.com/enterprise-routing">'),
  );
  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldMatch, "missing JSON-LD script");
  const ld = JSON.parse(ldMatch[1]);
  assert.equal(ld["@type"], "TechArticle");
  assert.ok(ld.isBasedOn.includes("https://bitcoinstratigraphy.com/openapi.json"));
  assert.ok(ld.isBasedOn.includes("https://bitcoinstratigraphy.com/.well-known/jwks.json"));

  // All 3 cloud gateway configurations + 5 settlement rails + live endpoints
  for (const snippet of [
    "Enterprise Wholesale <span>Routing Hub</span>",
    "AWS Bedrock AgentCore",
    "bitcoin-stratigraphy-guards-v2",
    "Microsoft Azure AI Gateway",
    "&lt;set-backend-service base-url=&quot;https://bitcoinstratigraphy.com&quot; /&gt;",
    "Google Cloud A2A / AP2",
    "a2a-x402",
    "Base USDC (Instant)",
    "Circle Batched USDC",
    "circle_batched_usdc",
    "AWS Cloud Billing",
    "AWS_BILLING_X402",
    "Bitcoin Lightning",
    "Enterprise Fiat",
    "2100 bps",
    "/openapi.json",
    "/.well-known/jwks.json",
    "/.well-known/x402.json",
    "/.well-known/agent-card.json",
    "/.well-known/covenant.json",
    "/.well-known/covenant-rules.json",
    "/api/v1/billing/aws-x402/quote",
    "/api/v1/settlement/circle-batch/status",
    "/api/v1/settlement/circle-batch/quote",
    "/api/v1/guard/context/sample",
    "/api/v1/telemetry/gateway",
    "/static/verify.html#pqc-verifier",
    "/security#threat-model",
    "@bitcoinstratigraphy/agent-yield",
    "@bitcoin-stratigraphy/sdk",
    "bitcoin-stratigraphy-enterprise",
    "com.bitcoinstratigraphy/mcp",
  ]) {
    // Allow either &quot; or raw " inside HTML text
    const unescaped = snippet.replaceAll("&quot;", '"');
    assert.ok(
      html.includes(snippet) || html.includes(unescaped),
      `missing expected content on /enterprise-routing: ${snippet}`,
    );
  }

  // Strictly glass-box terminology: zero "black box" or "black-box"
  assert.doesNotMatch(html, /black[\s-]box/i);

  // Zero inline onclick handlers
  assert.doesNotMatch(html, /\bonclick=/i);

  // Every <pre> block is wrapped in .bs-code-block[data-bs-code-block] with [data-bs-copy]
  const preCount = (html.match(/<pre\b/g) ?? []).length;
  const blockCount = (html.match(/data-bs-code-block/g) ?? []).length;
  const copyBtnCount = (html.match(/data-bs-copy/g) ?? []).length;
  assert.equal(preCount, 6, "expected 6 config/command code blocks (3A, 3B, 4A, 4B, 5A, 5B)");
  assert.equal(blockCount, preCount);
  assert.equal(copyBtnCount, preCount);
  assert.ok(html.includes('<script src="/docs/assets/install-copy.js"></script>'));
});

test("Step 2: /docs, /.well-known/agent-card.json, sitemap.xml, llms.txt, llms-full.txt, x402.json (< 16 KB), and OpenAPI (< 1 MB) wire /enterprise-routing cleanly", async (t) => {
  const app = express();
  registerDocsRoutes(app, path.join(root, "artifacts/api-server/src/public"));
  registerA2aDiscoveryRoutes(app, key);
  registerX402DiscoveryRoutes(app, {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
  });
  const base = await listen(t, app);

  // /docs links prominently to /enterprise-routing
  const docsHtml = await (await fetch(`${base}/docs`)).text();
  assert.ok(docsHtml.includes('href="/enterprise-routing"'));

  // /.well-known/agent-card.json includes enterprise_routing_url
  const card = await (await fetch(`${base}/.well-known/agent-card.json`)).json();
  assert.equal(
    card.enterprise_routing_url,
    "https://bitcoinstratigraphy.com/enterprise-routing",
  );

  // /.well-known/x402.json remains strictly < 16 KB
  const x402Text = await (await fetch(`${base}/.well-known/x402.json`)).text();
  assert.ok(Buffer.byteLength(x402Text, "utf8") < 16 * 1024);

  // OpenAPI stays strictly < 1 MB
  const oas = parseYaml(readFileSync(path.join(root, "lib/api-spec/openapi.yaml"), "utf8"));
  assert.ok(Buffer.byteLength(JSON.stringify(oas), "utf8") < 1024 * 1024);

  // sitemap.xml, llms.txt, and llms-full.txt include https://bitcoinstratigraphy.com/enterprise-routing
  for (const rel of [
    "artifacts/bitcoin-stratigraphy-dashboard/public/sitemap.xml",
    "artifacts/bitcoin-stratigraphy-dashboard/public/llms.txt",
    "artifacts/bitcoin-stratigraphy-dashboard/public/llms-full.txt",
    "scripts/ping-indexnow.mjs",
  ]) {
    const content = readFileSync(path.join(root, rel), "utf8");
    assert.ok(
      content.includes("enterprise-routing"),
      `${rel} must include enterprise-routing`,
    );
  }
});
