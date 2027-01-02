// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import express from "../artifacts/bitcoin-stratigraphy-dashboard/node_modules/express/index.js";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";
import { registerNavigationApi } from "../scripts/site-navigation-api.mjs";
import { tsImport } from "tsx/esm/api";

const { SANDBOX_SCHEMA } = await tsImport(
  "../artifacts/bitcoin-stratigraphy-dashboard/src/lib/sandbox-seo.ts",
  import.meta.url,
);
const title =
  "Zero-Wallet AI Notary Sandbox | Ed25519 & RFC 6962 Verifier — Bitcoin Stratigraphy";
const description =
  "Test Bitcoin Stratigraphy's enterprise MCP notary in 30 seconds with no wallet or signup. Mint a stateless Ed25519-signed receipt with an RFC 6962 Merkle proof and verify it completely offline.";
const canonical = "https://bitcoinstratigraphy.com/sandbox";
test("sandbox primary color and mobile sizing opt out of inherited dashboard overrides", () => {
  const read = (file) =>
    readFileSync(
      new URL(
        `../artifacts/bitcoin-stratigraphy-dashboard/src/pages/${file}`,
        import.meta.url,
      ),
      "utf8",
    );
  // The shared secondary-button selector otherwise wins over the dark ink.
  assert.match(
    read("sandbox.tsx"),
    /className="fn-btn fn-btn-primary sbx-mint"/,
  );
  // Dashboard tables otherwise inherit a 760px minimum, even when stacked.
  assert.match(read("sandbox.css"), /\.sbx-matrix\s*\{[^}]*min-width:\s*0\s*;/);
});
const decode = (value) =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
const text = (value) =>
  decode(value.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
const meta = (html, name) => {
  const tag = html.match(
    new RegExp(`<meta\\b(?=[^>]*(?:name|property)="${name}")[^>]*>`),
  )?.[0];
  assert.ok(tag, name);
  return decode(tag.match(/content="([^"]*)"/)[1]);
};
let server, origin, html, cleanup;
before(async () => {
  const app = express();
  cleanup = await registerNavigationApi(app);
  app.use(createFrontendApp());
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(origin + "/sandbox", { redirect: "manual" });
  assert.equal(response.status, 200);
  html = await response.text();
});
after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  cleanup?.();
});

test("raw HTTP sandbox HTML exposes exact title, description, canonical and social metadata without JavaScript", () => {
  assert.equal(text(html.match(/<title>(.*?)<\/title>/s)[1]), title);
  assert.equal(meta(html, "description"), description);
  const links = [
    ...html.matchAll(/<link\b(?=[^>]*rel="canonical")[^>]*href="([^"]+)"/g),
  ];
  assert.equal(links.length, 1);
  assert.equal(links[0][1], canonical);
  assert.equal(meta(html, "og:title"), title);
  assert.equal(meta(html, "og:description"), description);
  assert.equal(meta(html, "og:type"), "website");
  assert.equal(meta(html, "og:url"), canonical);
  assert.equal(meta(html, "twitter:card"), "summary_large_image");
  assert.equal(meta(html, "twitter:title"), title);
  assert.equal(meta(html, "twitter:description"), description);
});

test("raw HTTP sandbox JSON-LD matches the shared client graph and exact free application/breadcrumb contract", () => {
  const scripts = [
    ...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g),
  ].filter((m) => /type="application\/ld\+json"/.test(m[1]));
  const graphs = scripts.map((m) => JSON.parse(m[2]));
  const graph = graphs.find((g) =>
    g["@graph"]?.some((n) => n["@type"] === "WebApplication"),
  );
  assert.deepEqual(graph, SANDBOX_SCHEMA);
  const application = graph["@graph"].find(
    (n) => n["@type"] === "WebApplication",
  );
  assert.equal(
    application.name,
    "Bitcoin Stratigraphy Zero-Wallet Notary Sandbox",
  );
  assert.equal(application.url, canonical);
  assert.equal(application.applicationCategory, "SecurityApplication");
  assert.equal(application.operatingSystem, "Any");
  assert.equal(application.isAccessibleForFree, true);
  assert.deepEqual(application.offers, {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  });
  assert.deepEqual(application.featureList, [
    "Stateless SHA-256 hashing",
    "Ed25519 cryptographic signing",
    "RFC 6962 Merkle inclusion proofs",
    "Offline browser receipt verification",
  ]);
  const breadcrumbs = graph["@graph"].find(
    (n) => n["@type"] === "BreadcrumbList",
  );
  assert.deepEqual(
    breadcrumbs.itemListElement.map(({ position, name, item }) => ({
      position,
      name,
      item,
    })),
    [
      { position: 1, name: "Home", item: "https://bitcoinstratigraphy.com/" },
      { position: 2, name: "Notary Sandbox", item: canonical },
    ],
  );
  assert.equal(
    (html.match(/id="sandbox-application-jsonld"/g) ?? []).length,
    1,
  );
});

test("initial HTTP HTML contains all four proof cards, exact comparison rows and the three-step guide", () => {
  assert.equal(
    (html.match(/data-testid="card-sandbox-proof-/g) ?? []).length,
    4,
  );
  for (const expected of [
    "VERIFY, DON'T TRUST",
    "Why Our 20 MCP Tools Are Verifiably Enterprise-Safe",
    "Every security claim behind Bitcoin Stratigraphy resolves to a live, machine-verifiable cryptographic artifact—zero black boxes, zero hidden custody.",
    "Official MCP Registry Verified",
    "Published as an active domain-verified remote server under com.bitcoinstratigraphy/mcp via HTTP Ed25519 domain proof.",
    "Ed25519-Sealed Tool Manifest",
    "All 18 active live production tools inside our 20-tool MCP surface (18 active live + 2 host-enabled clearing) are cryptographically signed at boot so agents detect OWASP MCP03 schema tampering before execution.",
    "Signed A2A v1.0 Agent Card & JWKS",
    "Detached RFC 8785 JCS + RFC 7515 EdDSA signatures bound to a public JWKS key identity—any single-byte modification fails verification deterministically.",
    "Stateless Sandbox & Non-Custodial Settlement",
    "Sandbox payloads are hashed in memory and discarded immediately. Production enterprise waivers settle directly to air-gapped BIP-84 cold storage with zero third-party custody.",
    "Sandbox Evaluation vs. Production 20-Tool MCP Engine",
    "How Offline Cryptographic Verification Works",
    "1. Hash & Sign In Memory:",
    "Your JSON audit event is hashed deterministically over exact UTF-8 bytes (SHA-256), wrapped in an RFC 6962 Merkle inclusion proof, and signed with our Ed25519 issuer key—without writing to disk or database.",
    "2. Download the Self-Contained Bundle:",
    "Save the signed JSON receipt locally. Sandbox markers are cryptographically covered by the signature so evaluation receipts can never be altered or forged as Bitcoin-anchored proofs.",
    "3. Verify Completely Offline:",
    "Drop the JSON bundle into /static/verify.html (even with your network disconnected) to verify the Ed25519 signature and Merkle root independently, then tamper with a single character to watch verification reject it.",
  ])
    assert.ok(text(html).includes(expected), expected);
  const cells = [
    ...html
      .match(/<table\b[\s\S]*?<\/table>/)[0]
      .matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/g),
  ].map((m) => text(m[1]));
  assert.deepEqual(cells, [
    "Capability",
    "Zero-Wallet Sandbox (Free)",
    "Production MCP & Enterprise Waivers",
    "Cryptographic Proof",
    "Ed25519 Signature + RFC 6962 Merkle Proof",
    "Ed25519 + RFC 6962 + Bitcoin L1 OpenTimestamps Anchoring",
    "Data Retention",
    "100% Stateless in-memory (2,048-byte cap)",
    "Zero-PII SHA-256 digest notarization & async L1 finality tracking",
    "Independent Verification",
    "100% Offline via /static/verify.html",
    "100% Offline + Independent Bitcoin Full-Node Verification",
    "Autonomous Access",
    "Browser demo, no wallet or signup",
    "20 MCP Tools via L402 Lightning, Scanner Packs, or BIP-84 Waivers",
  ]);
  assert.ok(
    html.indexOf('data-testid="section-sandbox-upgrade"') <
      html.indexOf('data-testid="section-sandbox-proof"'),
  );
  for (const [path, label] of [
    ["/docs", "Explore Developer Docs & 20 MCP Tools"],
    ["/#enterprise-licensing", "Scanner Packs & Cold-Storage AGPLv3 Waivers"],
    ["/server.json", "Inspect /server.json"],
    ["/.well-known/integrity.json", "Inspect Tool Signatures"],
    ["/.well-known/agent-card.json", "Inspect Signed Agent Card"],
    ["/security", "Review Security Architecture"],
  ])
    assert.ok(
      [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].some(
        (m) => m[1] === path && text(m[2]).startsWith(label),
      ),
      path,
    );
});

test("proof JSON links use real allowlisted navigation handlers rather than a successful SPA fallback", async () => {
  for (const path of [
    "/server.json",
    "/.well-known/integrity.json",
    "/.well-known/agent-card.json",
  ]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    assert.match(
      response.headers.get("content-type"),
      path.endsWith("agent-card.json") ? /application\/a2a\+json/ : /application\/json/,
      path,
    );
    const body = await response.json();
    assert.ok(body && typeof body === "object", path);
    if (path === "/server.json")
      assert.equal(body.name, "com.bitcoinstratigraphy/mcp");
    if (path.endsWith("integrity.json")) assert.equal(body.tools.length, 18);
  }
});
