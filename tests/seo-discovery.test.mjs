import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import express from "../artifacts/bitcoin-stratigraphy-dashboard/node_modules/express/index.js";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";

const origin = "https://bitcoinstratigraphy.com";
const load = (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("homepage favicon points to a public square PNG", async () => {
  const html = await load("artifacts/bitcoin-stratigraphy-dashboard/index.html");
  assert.ok(
    html.includes('<link rel="icon" type="image/png" href="/favicon.png" />'),
  );
  assert.equal((html.match(/<link rel="icon"/g) ?? []).length, 4);
  for (const asset of ["favicon.ico", "favicon-32x32.png", "favicon-16x16.png", "apple-touch-icon.png", "safari-pinned-tab.svg", "site.webmanifest"]) {
    assert.ok(html.includes(`href="/${asset}"`), asset);
  }
  const png = await readFile(
    new URL("../artifacts/bitcoin-stratigraphy-dashboard/public/favicon.png", import.meta.url),
  );
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16), png.readUInt32BE(20));
  assert.ok(png.readUInt32BE(16) >= 48);
});

function meta(html, key) {
  const tags = html.match(/<meta\b[^>]*>/g) ?? [];
  const matching = tags.filter(
    (tag) => tag.includes(`name="${key}"`) || tag.includes(`property="${key}"`),
  );
  assert.equal(matching.length, 1, `Expected one ${key} tag`);
  return (matching[0].match(/content="([^"]*)"/)?.[1] ?? "").replace(/&amp;/g, "&");
}

test("all six core routes render exact AI agent security metadata before JavaScript", async (t) => {
  const { registerDocsRoutes } = await tsImport(
    "../artifacts/api-server/src/routes/docs.ts", import.meta.url,
  );
  const app = express();
  registerDocsRoutes(app, fileURLToPath(new URL("../artifacts/api-server/src/public", import.meta.url)));
  app.use(createFrontendApp());
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const [route, canonicalPath, title, description] of [
    ["/", "/", "Bitcoin Stratigraphy | Zero-Custody AI Agent Security & Post-Quantum Receipts",
      "Zero-custody AI agent security: 20 MCP tools, 7 x402 V2 routes ($0.005–$0.018), NIST FIPS 205 + Ed25519 receipts, 21% yield covenant, MIT offline verifier & MCP Drift Stratum."],
    ["/docs", "/docs", "AI Agent Security API, MCP & Offline Verifier Docs | Bitcoin Stratigraphy",
      "Technical reference for 20 MCP tools, 7 x402 V2 guard/witness/stratum routes ($0.005–$0.018), MIT bs.mandate.v1 schema, @bitcoinstratigraphy/verify CLI & flat OpenAPI 3.1.0."],
    ["/cookbooks", "/cookbooks", "AI Agent Security Cookbooks & SDK Guides | Bitcoin Stratigraphy",
      "Production Python and TypeScript quickstarts for LangChain, LlamaIndex, and CrewAI using fail-closed handshakes, L402 macaroons, and $0.005 x402 guards."],
    ["/blog", "/blog/", "AI Agent Security Engineering Blog | Bitcoin Stratigraphy",
      "Deep technical architecture on fail-closed AI agent security, OWASP 2026 defense, MCP manifest pinning, L402/x402 micropayments, and post-quantum agility."],
    ["/developers", "/developers/", "Developers: AI Agent Security SDKs & APIs | Bitcoin Stratigraphy",
      "Integrate 4 live PyPI/npm SDKs, 20 MCP tools, and Base USDC x402 security guards with zero-redirect /.well-known/x402 and A2A agent-card discovery."],
    ["/grounding", "/grounding", "AI Agent Provenance & Cryptographic Grounding | Bitcoin Stratigraphy",
      "Hash-first SHA-256 grounding, RFC 6962 Merkle flight recorders, and Ed25519 receipts supporting AI agent provenance and EU AI Act Article 12 record-keeping."],
  ]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    const html = await response.text();
    const head = html.split("</head>")[0];
    assert.equal((head.match(/<title>/g) ?? []).length, 1, route);
    assert.equal(head.match(/<title>([^<]+)<\/title>/)[1].replace(/&amp;/g, "&"), title, route);
    for (const key of ["og:title", "twitter:title"]) assert.equal(meta(head, key), title, `${route} ${key}`);
    for (const key of ["description", "og:description", "twitter:description"])
      assert.equal(meta(head, key), description, `${route} ${key}`);
    assert.ok(head.includes(`rel="canonical" href="${origin}${canonicalPath}"`), route);
    assert.equal(meta(head, "og:url"), origin + canonicalPath, route);
    assert.equal(meta(head, "twitter:url"), origin + canonicalPath, route);
    assert.doesNotMatch(head, /<meta\b[^>]*name="robots"[^>]*content="[^"]*noindex/, route);
    for (const match of head.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g))
      assert.doesNotThrow(() => JSON.parse(match[1]), route);
  }
});

test("rendered root software schemas lead with security and link the live authority profiles", async () => {
  const html = await load("artifacts/bitcoin-stratigraphy-dashboard/dist/public/index.html");
  const schemas = [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
    .flatMap((match) => {
      const schema = JSON.parse(match[1]);
      return schema["@graph"] ?? [schema];
    });
  for (const identity of [origin + "/#software", origin + "/#agent-application", "Bitcoin Stratigraphy Data Engine"]) {
    const schema = schemas.find((entry) => entry["@id"] === identity || entry.name === identity);
    assert.ok(schema, identity);
    assert.match(schema.description, /^Fail-closed AI agent security/);
    for (const phrase of ["OWASP 2026", "prompt injection", "RAG poisoning", "rug-pull", "4 live PyPI/npm SDKs", "20 MCP tools", "L402", "x402"])
      assert.ok(schema.description.includes(phrase), `${identity}: ${phrase}`);
    assert.ok(schema.keywords.includes("fail-closed AI agent security"));
    for (const url of ["https://payapi.market/provider/bitcoin-stratigraphy", "https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp"])
      assert.ok(schema.sameAs.includes(url), `${identity}: ${url}`);
  }
});

test("dashboard metadata preserves enterprise branding, attribution and batch-pricing discovery", async () => {
  const html = await load(
    "artifacts/bitcoin-stratigraphy-dashboard/index.html",
  );
  assert.equal((html.match(/<title>/g) ?? []).length, 1);
  assert.match(
    html,
    /<title>Bitcoin Stratigraphy \| Zero-Custody AI Agent Security &amp; Post-Quantum Receipts<\/title>/,
  );
  for (const key of ["og:title", "twitter:title"]) {
    assert.equal(meta(html, key), "Bitcoin Stratigraphy | Zero-Custody AI Agent Security & Post-Quantum Receipts");
  }
  assert.equal(meta(html, "robots"), "index, follow");
  const verificationTags = [
    ...html.matchAll(/<meta name="google-site-verification" content="([^"]+)" \/>/g),
  ].map(([, token]) => token);
  assert.deepEqual(verificationTags, [
    "gD8puclen7IOEc0MSQGVzV61VebIvL3fn1VRWLVc-BE",
    "gD8puclen7lOEc0MSQGVzV61VeblvL3fn1VRWLVc-BE",
    "5-KfH4O096Z1k7nLsVu8839zUzv8mz0ItthQIGYjC28",
  ]);
  assert.equal(
    meta(html, "description"),
    "Zero-custody AI agent security: 20 MCP tools, 7 x402 V2 routes ($0.005–$0.018), NIST FIPS 205 + Ed25519 receipts, 21% yield covenant, MIT offline verifier & MCP Drift Stratum.",
  );
  for (const key of ["og:description", "twitter:description"]) {
    assert.equal(
      meta(html, key),
      "Zero-custody AI agent security: 20 MCP tools, 7 x402 V2 routes ($0.005–$0.018), NIST FIPS 205 + Ed25519 receipts, 21% yield covenant, MIT offline verifier & MCP Drift Stratum.",
      key,
    );
  }
  assert.equal(meta(html, "og:url"), origin + "/");
  assert.equal(meta(html, "twitter:url"), origin + "/");
  assert.match(
    html,
    new RegExp(`rel="canonical" href="${origin.replaceAll(".", "\\.")}/"`),
  );
  assert.ok(
    html.includes(
      `title="MCP discovery manifest" href="${origin}/.well-known/mcp.json"`,
    ),
  );
  const json = html.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
  );
  assert.ok(json);
  const schema = JSON.parse(json[1]);
  assert.equal(schema["@context"], "https://schema.org");
  const graph = schema["@graph"];
  const person = graph.find((entry) => entry["@type"] === "Person");
  assert.equal(person["@id"], origin + "/#creator");
  assert.equal(person.name, "Charles R. Strogish");
  assert.deepEqual(person.jobTitle, [
    "Creator & Principal Architect",
    "Founder & Lead Architect",
  ]);
  const dataset = graph.find((entry) => entry["@type"] === "Dataset");
  assert.equal(dataset.url, origin + "/");
  assert.equal(dataset.author["@id"], person["@id"]);
  assert.equal(dataset.creator["@type"], "Person");
  assert.equal(dataset.creator.name, person.name);
  assert.equal(dataset.license, "https://creativecommons.org/licenses/by/4.0/");
  assert.match(dataset.conditionsOfAccess, /POST \/api\/v1\/cost/);
  assert.match(dataset.conditionsOfAccess, /batch totals without generating invoices/);
  const api = graph.find(
    (entry) => entry["@type"] === "WebAPI",
  );
  assert.equal(api.documentation, origin + "/docs");
  assert.equal(api.url, origin + "/mcp");
  assert.match(api.description, /20 Fiduciary-grade MCP Tools at full capacity/);
  assert.match(api.description, /production clearing settlement and payouts remain disabled/);
  assert.match(api.description, /L402 Lightning micropayment settlement/);
  assert.ok(
    api.potentialAction.some(
      (entry) =>
        /itemized MCP batch pricing.*without generating invoices/.test(entry.name) &&
        entry.target.httpMethod === "POST" &&
        entry.target.urlTemplate === origin + "/api/v1/cost",
    ),
  );
  assert.match(api.description, /Path A preimage or Path B NWC_LOOKUP/);
  const software = graph.find(
    (entry) => entry["@type"] === "SoftwareApplication",
  );
  assert.equal(software["@id"], origin + "/#software");
  assert.equal(software.name, "Bitcoin Stratigraphy MCP Server & L402 Oracle");
  assert.match(software.description, /EU AI Act Article 12/);
  assert.match(software.description, /zero-SLA AGPLv3 Section 13 Commercial Copyright Waivers/);
  assert.doesNotMatch(software.description, /Automated Compliance SLAs|\$250,000 USD\/year/);
  assert.equal(software.url, origin + "/");
  assert.equal(software.author["@id"], person["@id"]);
  assert.match(software.description, /npx -y @bitcoin-stratigraphy\/mcp-server/);
  const pkg = JSON.parse(await load("package.json"));
  assert.equal(software.softwareVersion, pkg.version);
  const offers = new Map(software.offers.map((offer) => [offer["@id"], offer]));
  const l402 = offers.get(origin + "/#l402-access");
  assert.equal(l402.price, "0.00000250");
  assert.match(l402.description, /250 sats\/call/);
  assert.equal(l402.priceCurrency, "BTC");
  assert.match(l402.description, /<macaroon>:<preimage>/);
  assert.match(l402.description, /<macaroon>:NWC_LOOKUP/);
  const license = offers.get(origin + "/#commercial-license");
  assert.equal(license.name, "AGPLv3 Commercial Copyright Waiver (from $2,500/30 days in BTC)");
  assert.match(license.description, /^All prepaid MCP Macro-Macaroons, Scanner Packs, and AGPLv3 Commercial Copyright Waivers are 100% self-serve and provided STRICTLY AS-IS, WITH ALL FAULTS\./);
  assert.doesNotMatch(license.description, /Automated Compliance SLAs|licensing@/);
  assert.deepEqual(
    api.offers.map((offer) => offer["@id"]).sort(),
    [...offers.keys()].sort(),
  );
});

test("crawler rules and sitemap include developer pages and MCP discovery", async () => {
  const robots = await load(
    "artifacts/bitcoin-stratigraphy-dashboard/public/robots.txt",
  );
  assert.match(robots, /^User-agent: \*$/m);
  // Explicitly welcome the requested AI crawlers without path exclusions.
  assert.deepEqual(
    robots.split("\n").map((line) => line.trim()).filter(
      (line) => /^(User-agent|Allow|Disallow):/i.test(line),
    ),
    ["User-agent: *", "Allow: /",
      "User-agent: GPTBot", "Allow: /",
      "User-agent: OAI-SearchBot", "Allow: /",
      "User-agent: ChatGPT-User", "Allow: /",
      "User-agent: ClaudeBot", "Allow: /",
      "User-agent: Claude-SearchBot", "Allow: /",
      "User-agent: Claude-User", "Allow: /",
      "User-agent: PerplexityBot", "Allow: /",
      "User-agent: Perplexity-User", "Allow: /",
      "User-agent: Google-Extended", "Allow: /",
      "User-agent: Applebot-Extended", "Allow: /"],
  );
  assert.ok(robots.trimEnd().endsWith(`Sitemap: ${origin}/sitemap.xml`));
  const xml = await load(
    "artifacts/bitcoin-stratigraphy-dashboard/public/sitemap.xml",
  );
  assert.match(xml, /xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9"/);
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (match) => match[1],
  );
  assert.equal(urls.length, new Set(urls).size);
  // Dedicated pages are static directory indexes: the bare path redirects to
  // the trailing-slash URL, so only the final URL belongs in the sitemap.
  for (const page of ["simulator", "compliance", "standard", "enterprise", "whitepaper"]) {
    assert.ok(urls.includes(`${origin}/${page}/`), page);
    assert.ok(!urls.includes(`${origin}/${page}`), page);
  }
  for (const path of [
    "/developers/",
    "/audit/",
    "/",
    "/docs",
    "/cookbooks",
    "/.well-known/mcp.json",
    "/cookbooks/l402_client.py",
    "/llms.txt",
    "/llms-full.txt",
    "/openapi.json",
    "/.well-known/mcp/server-card.json",
  ]) {
    assert.ok(urls.includes(origin + path), path);
  }
  assert.ok(urls.every((url) => new URL(url).origin === origin));
  const builtSitemap = await load("artifacts/bitcoin-stratigraphy-dashboard/dist/public/sitemap.xml");
  const { readBlogPosts } = await tsImport(
    "../artifacts/bitcoin-stratigraphy-dashboard/blog/content.ts", import.meta.url,
  );
  const posts = readBlogPosts();
  assert.equal(posts.length, 12);
  for (const route of ["/", "/docs", "/cookbooks", "/blog/", "/grounding",
    ...posts.map((post) => `/blog/${post.slug}/`)]) {
    assert.equal(builtSitemap.split(`<loc>${origin}${route}</loc>`).length - 1, 1, route);
  }
});

test("developer pages, README and AI guides expose canonical documentation links", async () => {
  for (const [file, path] of [
    ["artifacts/api-server/src/public/docs/index.html", "/docs"],
    ["artifacts/api-server/src/public/cookbooks/index.html", "/cookbooks"],
  ]) {
    const html = await load(file);
    assert.ok(html.includes(`rel="canonical" href="${origin}${path}"`));
    assert.equal(meta(html, "og:url"), origin + path);
    assert.equal(meta(html, "robots"), "index, follow");
    assert.ok(meta(html, "description").length > 0);
    assert.ok(meta(html, "og:description").length > 0);
  }
  const readme = await load("README.md");
  const header = readme.split("\n").slice(0, 12).join("\n");
  assert.ok(header.includes(origin + "/docs"));
  assert.ok(header.includes(origin + "/cookbooks"));
  for (const file of [
    "artifacts/bitcoin-stratigraphy-dashboard/public/llms-full.txt",
  ]) {
    const guide = await load(file);
    for (const term of [
      origin + "/docs",
      origin + "/cookbooks",
      "Python SDK",
      "POST",
      "invoice",
      "npx -y @bitcoin-stratigraphy/mcp-server",
      "Authorization: L402 <macaroon>:<preimage>",
      "Authorization: L402 <macaroon>:NWC_LOOKUP",
      origin + "/api/v1/escrow/genesis-receipt",
      "ba4f25dd-7f16-420c-9264-a16f102fd5a6",
      "AGPL",
      "AGPLv3 Commercial Copyright Waiver",
      "STRICTLY AS-IS, WITH ALL FAULTS",
    ]) {
      assert.ok(guide.includes(term), `${file}: ${term}`);
    }
    assert.doesNotMatch(guide, /replit\.app/, file);
  }
  // The full guide documents every canonical tool from the live registry.
  const full = await load(
    "artifacts/bitcoin-stratigraphy-dashboard/public/llms-full.txt",
  );
  for (const name of [
    "stratigraphy.list",
    "stratigraphy.get",
    "stratigraphy.get_digest",
    "stratigraphy.get_diff",
    "stratigraphy.get_range",
    "proof.attenuate",
    "proof.verify",
    "proof.get_by_hash",
    "proof.list",
    "proof.submit",
    "proof.notarize",
    "proof.ground",
    "mesh.get_status",
    "mesh.broadcast",
    "payment.get_info",
  ]) {
    const escaped = name.replace(".", "\\.");
    assert.match(full, new RegExp(`^#{2,4} (?:\\d+\\. )?${escaped} — `, "m"), name);
  }
});

test("public llms.txt follows 2026 technical spec with full PB-1–PB-6 parity", async () => {
  const guide = await load(
    "artifacts/bitcoin-stratigraphy-dashboard/public/llms.txt",
  );
  assert.ok(guide.startsWith("# Bitcoin Stratigraphy\n\n> Zero-custody"));
  for (const required of [
    "## Core Machine Discovery",
    "## Zero-Custody Paid Endpoints ($0.005–$0.018, Base USDC x402)",
    "## Free Public Standards, Offline Verifier & Inspector (MIT / Zero Auth)",
    "## Enterprise Integration & Documentation",
    "## Optional / Protocol Reference",
    "/api/v1/guard/preflight/seal",
    "/api/v1/witness/mandate/seal",
    "/api/v1/stratum/drift/query",
    "/api/v1/stratum/head",
    "/schemas/bs.mandate.v1.json",
    "/static/bs-verify.mjs",
    "/static/verify.html#inspector",
    "STRICTLY AS-IS, WITH ALL FAULTS",
  ]) {
    assert.ok(guide.includes(required), `llms.txt missing ${required}`);
  }
});
