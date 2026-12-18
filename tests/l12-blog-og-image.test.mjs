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
const L12_SLUG = "zero-custody-ai-agent-security-six-layer-moat-pb1-pb6";
const L12_PATH = `/blog/${L12_SLUG}/`;
const OG_IMAGE_URL = `${origin}/og-image.png?v=20261218`;

test("L12: official 1200x630 BS logo og-image.png (?v=20261218), flagship PB-1–PB-6 post & scoped Product JSON-LD", async (t) => {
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

  // 1. /og-image.png and /og-image.png?v=20261218 -> HTTP 200, image/png, 1200x630, >10KB & <500KB
  for (const imgPath of ["/og-image.png", "/og-image.png?v=20261218"]) {
    const res = await fetch(`${base}${imgPath}`);
    assert.equal(res.status, 200, imgPath);
    assert.match(res.headers.get("content-type") ?? "", /^image\/png/i);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 4).toString("hex"), "89504e47", "valid PNG signature");
    assert.equal(buf.readUInt32BE(16), 1200, "PNG width must be 1200");
    assert.equal(buf.readUInt32BE(20), 630, "PNG height must be 630");
    assert.ok(buf.length > 10_000 && buf.length < 500_000, `PNG size out of bounds: ${buf.length}`);
  }

  // 2. Cache-busted og:image & twitter:image across all core pages + L12 post
  for (const route of [
    "/",
    "/static/verify.html",
    "/enterprise-routing",
    "/docs",
    "/security/",
    "/blog/",
    L12_PATH,
  ]) {
    const res = await fetch(`${base}${route}`);
    assert.equal(res.status, 200, route);
    const html = await res.text();
    assert.ok(
      html.includes(`property="og:image" content="${OG_IMAGE_URL}"`),
      `${route} missing cache-busted og:image`,
    );
    assert.ok(
      html.includes(`name="twitter:image" content="${OG_IMAGE_URL}"`),
      `${route} missing cache-busted twitter:image`,
    );
  }

  // 3. Flagship L12 post: BlogPosting JSON-LD, .bs-code-block[data-bs-code-block], /blog/ & /sitemap.xml
  const l12Res = await fetch(`${base}${L12_PATH}`);
  assert.equal(l12Res.status, 200);
  const l12Html = await l12Res.text();
  const ldMatches = [
    ...l12Html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g),
  ];
  assert.ok(ldMatches.length >= 1, "L12 must embed JSON-LD");
  const posting = JSON.parse(ldMatches[0][1]);
  assert.equal(posting["@type"], "BlogPosting");
  assert.equal(posting.datePublished, "2026-12-18");
  assert.equal(posting.dateModified, "2026-12-18");
  assert.equal(posting.image, OG_IMAGE_URL);
  assert.ok(l12Html.includes("data-bs-code-block"), "L12 must include .bs-code-block copy controls");

  const blogIndexHtml = await (await fetch(`${base}/blog/`)).text();
  assert.ok(blogIndexHtml.includes(L12_SLUG), "/blog/ must list L12");

  const sitemapXml = await (await fetch(`${base}/sitemap.xml`)).text();
  assert.ok(sitemapXml.includes(`${origin}${L12_PATH}`), "/sitemap.xml must include L12");

  // 4. Search Console Product JSON-LD scoping: absent on /security/, present with InStock on /
  const extractSchemas = (html) =>
    [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
      .flatMap((m) => {
        const parsed = JSON.parse(m[1]);
        return parsed["@graph"] ?? [parsed];
      });

  const secSchemas = extractSchemas(await (await fetch(`${base}/security/`)).text());
  assert.equal(
    secSchemas.some((s) => s["@type"] === "Product"),
    false,
    "/security/ must NOT emit the $500 Enterprise API Block Product JSON-LD",
  );

  const homeSchemas = extractSchemas(await (await fetch(`${base}/`)).text());
  const homeProduct = homeSchemas.find((s) => s["@type"] === "Product");
  assert.ok(homeProduct, "/ must emit the $500 Enterprise API Block Product JSON-LD");
  assert.equal(homeProduct.image, OG_IMAGE_URL);
  assert.equal(homeProduct.offers[0].availability, "https://schema.org/InStock");
  assert.equal("review" in homeProduct, false);
  assert.equal("aggregateRating" in homeProduct, false);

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
  assert.ok(!bundleText.includes("fetch("));
});
