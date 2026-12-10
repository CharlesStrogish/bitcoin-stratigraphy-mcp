// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { createFrontendApp } from "../server.mjs";

const { readBlogPosts, parseBlogPost } = await tsImport("../blog/content.ts", import.meta.url);
const { renderBlogDocument, blogSitemap, escapeHtml } = await tsImport("../blog-plugin.ts", import.meta.url);
const slug = "fail-closed-ai-agent-security-x402-sdks-post-quantum-agility";
const canonical = `https://bitcoinstratigraphy.com/blog/${slug}/`;
const posts = readBlogPosts();
const post = posts.find((entry) => entry.slug === slug);
const source = await readFile(new URL(`../content/blog/${slug}.md`, import.meta.url), "utf8");
const expectedSchema = {
  "@context": "https://schema.org",
  "@type": "BlogPosting",
  headline: "Fail-Closed AI Agent Security in Production: 4 Live SDKs, 3 Settlement-Verified x402 Guards, and Post-Quantum Cryptographic Agility",
  description: "How enterprise LangChain, CrewAI, LlamaIndex, and AutoGPT deployments stop OWASP 2026 ASI01 goal hijacking, ASI04 MCP tool rug pulls, and ASI06 RAG context poisoning using fail-closed SDK handshakes, Base USDC x402 guards, L402 Lightning macaroons, and hash-first cryptographic agility.",
  datePublished: "2026-12-04",
  dateModified: "2026-12-04",
  author: { "@type": "Person", name: "Charles R. Strogish", url: "https://bitcoinstratigraphy.com" },
  publisher: { "@type": "Organization", name: "Bitcoin Stratigraphy", url: "https://bitcoinstratigraphy.com" },
  mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
  keywords: [
    "AI agent security", "MCP tool rug pull defense", "x402 security guards",
    "OWASP Top 10 for Agentic Applications 2026", "fail-closed AI SDK",
    "L402 Lightning macaroons", "post-quantum cryptographic agility",
    "EU AI Act Article 12 audit trail",
  ],
};
const title = "Fail-Closed AI Agent Security: 4 Live SDKs, 3 Settlement-Verified x402 Guards & Post-Quantum Agility | Bitcoin Stratigraphy";
const description = "Stop OWASP 2026 ASI01 prompt injection, ASI04 MCP tool rug pulls, and ASI06 RAG poisoning with 4 published TypeScript/Python SDKs, 3 Base USDC x402 guards, and SHA-256 cryptographic agility.";

function checkArticle(html) {
  assert.deepEqual(JSON.parse(html.match(/<script id="blog-jsonld" type="application\/ld\+json">([^<]+)<\/script>/)[1]), expectedSchema);
  assert.ok(html.includes(`<title>${escapeHtml(title)}</title>`));
  assert.ok(html.includes(`<meta name="description" content="${escapeHtml(description)}">`));
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
  for (const name of [
    "@bitcoin-stratigraphy/sdk", "bitcoin-stratigraphy-enterprise",
    "bitcoin-stratigraphy-mcp-client", "@bitcoinstratigraphy/agent-yield",
    "/api/v1/guard/context/verify", "/api/v1/guard/manifest/pin",
    "/api/v1/guard/manifest/verify",
  ]) assert.ok(html.includes(name), name);
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.equal((html.match(/<section>/g) ?? []).length, 5);
  assert.equal((html.match(/<table>/g) ?? []).length, 2);
  for (const language of ["python", "typescript", "json"])
    assert.ok(html.includes(`<pre><code class="language-${language}">`));
  for (const [url, label] of [
    ["https://basescan.org/tx/0x0851540350afb80fd917cae6a72b82efad71fe2c8c04dde2fe69de9c6f1456ed", "BaseScan Tx 0x0851...56ed"],
    ["https://basescan.org/tx/0xfbd1976a4322fd491c572a2aa187dd104c335fea3c1d7ea1878f506e156b4803", "BaseScan Tx 0xfbd1...4803"],
    ["https://bitcoinstratigraphy.com/docs", "bitcoinstratigraphy.com/docs"],
    ["https://bitcoinstratigraphy.com/cookbooks", "bitcoinstratigraphy.com/cookbooks"],
    ["https://bitcoinstratigraphy.com/mcp", "bitcoinstratigraphy.com/mcp"],
    ["https://payapi.market/provider/bitcoin-stratigraphy", "payapi.market/provider/bitcoin-stratigraphy"],
    ["https://payapi.market/mcp", "payapi.market/mcp"],
  ]) assert.ok(html.includes(`<a href="${url}">${label}</a>`), url);
  assert.doesNotMatch(html, />0x[0-9a-f]{64}</);
  assert.doesNotMatch(html, /type="module"|id="root"/);
}

test("L08 preserves supplied body bytes and exact SEO and BlogPosting JSON-LD", () => {
  const body = source.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
  assert.equal(createHash("sha256").update(body).digest("hex"),
    "b3e6e7feca011a3d7de1913209f4c7be31c1d2108c4371620ef7750ca03d8333");
  checkArticle(renderBlogDocument(posts, post));
  assert.equal(posts[2].slug, slug);
  assert.equal(posts.length, 10);
  const index = renderBlogDocument(posts);
  assert.equal([...index.matchAll(/data-testid="card-post-([^"]+)"/g)][2][1], slug);
  assert.equal(blogSitemap(posts).split(`<loc>${canonical}</loc>`).length - 1, 1);
  assert.ok(blogSitemap(posts).includes(`<loc>${canonical}</loc><lastmod>2026-12-04</lastmod>`));
});

test("L08 built production route returns HTTP 200 and is listed in blog and sitemap", async (t) => {
  const server = createFrontendApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${base}/blog/${slug}/`, { redirect: "manual" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  checkArticle(await response.text());
  for (const route of ["/blog/", "/sitemap.xml"]) {
    const result = await fetch(base + route, { redirect: "manual" });
    assert.equal(result.status, 200);
    const html = await result.text();
    assert.ok(html.includes(slug));
    if (route === "/sitemap.xml")
      assert.ok(html.includes(`<loc>${canonical}</loc><lastmod>2026-12-04</lastmod>`));
  }
});

test("custom BlogPosting and section options reject invalid frontmatter", () => {
  for (const jsonLd of [null, [], {}, { ...expectedSchema, headline: "wrong" },
    { ...expectedSchema, mainEntityOfPage: { "@id": "https://example.com/" } }]) {
    assert.throws(() => parseBlogPost(source.replace(/^jsonLd:.*$/m,
      `jsonLd: ${JSON.stringify(jsonLd)}`)), /jsonLd must be a BlogPosting/);
  }
  assert.throws(() => parseBlogPost(source.replace("sectioned: true", 'sectioned: "true"')),
    /sectioned must be true or false/);
});
