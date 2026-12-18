// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import express from "../artifacts/bitcoin-stratigraphy-dashboard/node_modules/express/index.js";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";

const origin = "https://bitcoinstratigraphy.com";
const root = path.resolve(import.meta.dirname, "..");

function extractTitle(html) {
  const m = html.match(/<title>([^<]+)<\/title>/);
  assert.ok(m, "Missing <title>");
  return m[1].replace(/&amp;/g, "&");
}

function extractMeta(html, key) {
  const tags = html.match(/<meta\b[^>]*>/g) ?? [];
  const matching = tags.filter(
    (tag) => tag.includes(`name="${key}"`) || tag.includes(`property="${key}"`),
  );
  assert.equal(matching.length, 1, `Expected exactly one <meta> for ${key}`);
  return (matching[0].match(/content="([^"]*)"/)?.[1] ?? "").replace(/&amp;/g, "&");
}

function parseAllJsonLd(html, routeLabel) {
  const blocks = [
    ...html.matchAll(
      /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    ),
  ];
  assert.ok(blocks.length >= 1, `${routeLabel} must include at least one JSON-LD script`);
  return blocks.map((m, idx) => {
    try {
      return JSON.parse(m[1]);
    } catch (err) {
      assert.fail(`${routeLabel} JSON-LD block #${idx} invalid: ${err.message}`);
    }
  });
}

test("SEO & AI-Agent Discovery Dominance Sync (PB-1–PB-6 Parity)", async (t) => {
  const { registerDocsRoutes } = await tsImport(
    "../artifacts/api-server/src/routes/docs.ts",
    import.meta.url,
  );
  const { registerX402DiscoveryRoutes } = await tsImport(
    "../artifacts/api-server/src/routes/x402-discovery.ts",
    import.meta.url,
  );
  const { registerPaycheckDiscoveryRoutes } = await tsImport(
    "../artifacts/api-server/src/routes/paycheck-discovery.ts",
    import.meta.url,
  );

  const app = express();
  registerDocsRoutes(
    app,
    fileURLToPath(new URL("../artifacts/api-server/dist/public", import.meta.url)),
  );
  registerX402DiscoveryRoutes(app, {
    X402_PAY_TO: "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db",
    X402_NETWORK: "eip155:8453",
  });
  registerPaycheckDiscoveryRoutes(app);
  app.use(createFrontendApp());

  const srv = app.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        srv.closeAllConnections();
        srv.close(resolve);
      }),
  );
  const base = `http://127.0.0.1:${srv.address().port}`;

  // 1. Core HTML pages: exact <title>, <meta name="description">, canonical, OG/Twitter & valid JSON-LD
  const pageChecks = [
    {
      route: "/",
      canonical: `${origin}/`,
      title: "Bitcoin Stratigraphy | Zero-Custody AI Agent Security & Post-Quantum Receipts",
      description:
        "Zero-custody AI agent security: 20 MCP tools, 7 x402 V2 routes ($0.005–$0.018), NIST FIPS 205 + Ed25519 receipts, 21% yield covenant, MIT offline verifier & MCP Drift Stratum.",
    },
    {
      route: "/static/verify.html",
      canonical: `${origin}/static/verify.html`,
      title: "Public MCP Manifest, A2A & Post-Quantum Receipt Inspector | Bitcoin Stratigraphy",
      description:
        "100% offline, zero-SSRF browser inspector (connect-src 'none') for MCP invisible Unicode smuggling, A2A a2a-x402 cards, Ed25519 + NIST FIPS 205 receipts, bs.mandate.v1 & 21% covenants.",
    },
    {
      route: "/enterprise-routing",
      canonical: `${origin}/enterprise-routing`,
      title: "Enterprise AI Agent Wholesale Routing (AWS, Azure, Google A2A) | Bitcoin Stratigraphy",
      description:
        "Copy-ready AWS Bedrock AgentCore, Azure APIM & Google A2A/AP2 routing for 7 zero-custody security endpoints ($0.005–$0.018), 5 settlement rails & 2100 bps signed yield.",
    },
    {
      route: "/docs",
      canonical: `${origin}/docs`,
      title: "AI Agent Security API, MCP & Offline Verifier Docs | Bitcoin Stratigraphy",
      description:
        "Technical reference for 20 MCP tools, 7 x402 V2 guard/witness/stratum routes ($0.005–$0.018), MIT bs.mandate.v1 schema, @bitcoinstratigraphy/verify CLI & flat OpenAPI 3.1.0.",
    },
    {
      route: "/security/",
      canonical: `${origin}/security/`,
      title: "Security Attestation | Bitcoin Stratigraphy",
      description:
        "Review Bitcoin Stratigraphy's historical 1,064-test audit report, evidence hashes, 7 zero-custody x402 V2 endpoints ($0.005–$0.018), L402 spend controls, Ed25519 + NIST FIPS 205 receipts, and NIP-98 authentication scope.",
    },
  ];

  for (const check of pageChecks) {
    const res = await fetch(`${base}${check.route}`);
    assert.equal(res.status, 200, `Expected HTTP 200 for ${check.route}`);
    const html = await res.text();
    const head = html.split("</head>")[0];
    assert.equal(extractTitle(head), check.title, `Title mismatch on ${check.route}`);
    assert.equal(extractMeta(head, "description"), check.description, `Description mismatch on ${check.route}`);
    assert.equal(extractMeta(head, "og:title"), check.title, `og:title mismatch on ${check.route}`);
    assert.equal(extractMeta(head, "og:description"), check.description, `og:description mismatch on ${check.route}`);
    assert.equal(extractMeta(head, "twitter:title"), check.title, `twitter:title mismatch on ${check.route}`);
    assert.equal(extractMeta(head, "twitter:description"), check.description, `twitter:description mismatch on ${check.route}`);
    assert.ok(
      head.includes(`rel="canonical" href="${check.canonical}"`),
      `Canonical mismatch on ${check.route}`,
    );
    assert.ok(!head.includes("4/4 Base x402 guards"), `Stale 4/4 copy in ${check.route}`);
    const schemas = parseAllJsonLd(head, check.route);
    if (check.route === "/static/verify.html") {
      assert.ok(head.includes("connect-src 'none'"), "/static/verify.html must preserve connect-src 'none' CSP");
      assert.ok(html.includes('id="inspector"'), "/static/verify.html must preserve #inspector");
      assert.ok(html.includes('id="pqc-verifier"'), "/static/verify.html must preserve #pqc-verifier");
      const webApp = schemas.find((s) => s["@type"] === "WebApplication");
      assert.ok(webApp, "/static/verify.html must include WebApplication JSON-LD");
      assert.equal(webApp.applicationCategory, "SecurityApplication");
      assert.equal(webApp.isAccessibleForFree, true);
      assert.equal(webApp.license, "https://opensource.org/licenses/MIT");
      assert.equal(webApp.url, `${origin}/static/verify.html`);
      assert.equal(webApp.downloadUrl, `${origin}/static/bs-verify.mjs`);
    }
  }

  // 2. /robots.txt: all 2026 AI search/citation crawlers + Sitemap
  const robotsRes = await fetch(`${base}/robots.txt`);
  assert.equal(robotsRes.status, 200);
  const robots = await robotsRes.text();
  for (const bot of [
    "*",
    "GPTBot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "ClaudeBot",
    "Claude-SearchBot",
    "Claude-User",
    "PerplexityBot",
    "Perplexity-User",
    "Google-Extended",
    "Applebot-Extended",
  ]) {
    assert.match(
      robots,
      new RegExp(`User-agent: ${bot.replace("*", "\\*")}\\r?\\nAllow: /`),
      `robots.txt missing Allow: / for ${bot}`,
    );
  }
  assert.ok(
    robots.trimEnd().endsWith(`Sitemap: ${origin}/sitemap.xml`),
    "robots.txt must declare canonical Sitemap",
  );

  // 3. /sitemap.xml: well-formed, no duplicates, includes key PB-1–PB-6 pages, all static <loc> return HTTP 200
  const smRes = await fetch(`${base}/sitemap.xml`);
  assert.equal(smRes.status, 200);
  const smXml = await smRes.text();
  assert.match(smXml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  const locs = [...smXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(locs.length, new Set(locs).size, "sitemap.xml must have zero duplicate <loc> entries");
  for (const required of [
    `${origin}/`,
    `${origin}/static/verify.html`,
    `${origin}/enterprise-routing`,
    `${origin}/docs`,
    `${origin}/security/`,
  ]) {
    assert.ok(locs.includes(required), `sitemap.xml missing ${required}`);
  }
  // Verify every frontend-served <loc> returns HTTP 200 (no 301/404)
  for (const loc of locs) {
    const pathname = new URL(loc).pathname;
    if (
      pathname.startsWith("/.well-known/") ||
      pathname === "/openapi.json" ||
      pathname.startsWith("/yield-")
    ) {
      continue;
    }
    const r = await fetch(`${base}${pathname}`, { redirect: "manual" });
    assert.equal(r.status, 200, `sitemap.xml <loc> ${pathname} returned HTTP ${r.status}`);
  }

  // 4. /llms.txt and /llms-full.txt: complete PB-1–PB-6 parity, zero stale "4/4 Base x402"
  for (const guidePath of ["/llms.txt", "/llms-full.txt"]) {
    const res = await fetch(`${base}${guidePath}`);
    assert.equal(res.status, 200, guidePath);
    const text = await res.text();
    for (const token of [
      "/api/v1/guard/context/verify",
      "/api/v1/guard/manifest/pin",
      "/api/v1/guard/manifest/verify",
      "/api/v1/guard/pqc/attest",
      "/api/v1/guard/preflight/seal",
      "/api/v1/witness/mandate/seal",
      "/api/v1/stratum/drift/query",
      "/schemas/bs.mandate.v1.json",
      "/static/bs-verify.mjs",
      "/static/verify.html#inspector",
      "/api/v1/stratum/head",
      "2100 bps",
    ]) {
      assert.ok(text.includes(token), `${guidePath} missing ${token}`);
    }
    assert.ok(!text.includes("4/4 Base x402"), `${guidePath} must not contain stale 4/4 copy`);
  }

  // 5. Vault invariants strictly untouched
  const x402Text = await (await fetch(`${base}/.well-known/x402.json`)).text();
  assert.equal(Buffer.byteLength(x402Text, "utf8"), 15037);
  assert.equal(JSON.parse(x402Text).resources.length, 7);

  const paycheck = await (await fetch(`${base}/.well-known/paycheck.json`)).json();
  assert.equal(paycheck.endpoints.length, 4);

  const bundleText = await readFile(
    path.join(root, "artifacts/bitcoin-stratigraphy-dashboard/public/static/bs-verify.mjs"),
    "utf8",
  );
  assert.equal(Buffer.byteLength(bundleText, "utf8"), 49252);
  assert.ok(!bundleText.includes("fetch("), "bs-verify.mjs must have zero fetch( calls");
});
