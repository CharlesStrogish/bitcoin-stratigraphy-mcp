// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { createFrontendApp } from "../server.mjs";

const { readBlogPosts } = await tsImport("../blog/content.ts", import.meta.url);
const { renderBlogDocument, blogSitemap, escapeHtml } = await tsImport(
  "../blog-plugin.ts",
  import.meta.url,
);
const slug = "stopping-silent-mcp-tool-rug-pulls-langchain-crewai";
const canonical = `https://bitcoinstratigraphy.com/blog/${slug}/`;
const headline =
  "Stopping Silent MCP Tool Rug Pulls (OWASP ASI04) in LangChain and CrewAI";
const seoTitle = `${headline} | Bitcoin Stratigraphy`;
const description =
  "0 of 12 agentic frameworks block MCP tool poisoning by default. Wire fail-closed RFC 8785 SHA-256 manifest pinning and $0.005 Base USDC x402 drift verification into LangChain and CrewAI.";
const keywords = [
  "OWASP ASI04",
  "MCP tool rug pull",
  "MCP tool poisoning",
  "LangChain MCP security",
  "CrewAI MCP security",
  "x402 Base USDC",
  "RFC 8785",
  "fail-closed AI agent security",
];
const expectedSchema = {
  "@context": "https://schema.org",
  "@type": "BlogPosting",
  headline,
  description,
  datePublished: "2026-12-07",
  dateModified: "2026-12-07",
  author: {
    "@type": "Person",
    name: "Charles R. Strogish",
    url: "https://bitcoinstratigraphy.com",
  },
  publisher: {
    "@type": "Organization",
    name: "Bitcoin Stratigraphy",
    url: "https://bitcoinstratigraphy.com",
  },
  mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
  keywords,
};
const posts = readBlogPosts();
const post = posts.find((entry) => entry.slug === slug);
const source = await readFile(
  new URL(`../content/blog/${slug}.md`, import.meta.url),
  "utf8",
);

function checkArticle(html) {
  assert.deepEqual(
    JSON.parse(
      html.match(
        /<script id="blog-jsonld" type="application\/ld\+json">([^<]+)<\/script>/,
      )[1],
    ),
    expectedSchema,
  );
  assert.ok(html.includes(`<title>${escapeHtml(seoTitle)}</title>`));
  assert.ok(
    html.includes(`<meta name="description" content="${escapeHtml(description)}">`),
  );
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.equal((html.match(/<table>/g) ?? []).length, 1);
  for (const language of ["json", "bash", "python", "typescript"]) {
    assert.ok(html.includes(`<pre><code class="language-${language}">`), language);
  }
  for (const token of [
    "baseline_manifest_sha256",
    "observed_tools",
    "PAYMENT-SIGNATURE",
    "allow_execution",
    "signature_ed25519",
    "mcp_manifest_pin_v1",
  ]) {
    assert.ok(html.includes(token), token);
  }
  assert.doesNotMatch(html, /hallucinat/i);
  assert.doesNotMatch(html, /type="module"|id="root"/);
}

test("L09 renders exact SEO, BlogPosting JSON-LD, live guard schema fields, and sits below L10 in the eleven-entry blog index", () => {
  assert.ok(post);
  assert.doesNotMatch(source, /hallucinat/i);
  checkArticle(renderBlogDocument(posts, post));
  assert.equal(posts.length, 12);
  assert.equal(posts[3].slug, slug);
  assert.equal(
    posts[4].slug,
    "fail-closed-ai-agent-security-x402-sdks-post-quantum-agility",
  );
  const index = renderBlogDocument(posts);
  assert.match(index, /<p class="blog-kicker">.*AI AGENT SECURITY ENGINEERING<\/p>/);
  assert.match(index, /data-testid="text-post-count">12 entries<\/p>/);
  assert.match(index, /class="blog-layer" aria-hidden="true">L09<\/span>/);
  assert.match(index, /<time dateTime="2026-12-07">Dec 07, 2026<\/time>/i);
  const cards = [...index.matchAll(/data-testid="card-post-([^"]+)"/g)];
  assert.equal(cards.length, 12);
  assert.equal(cards[3][1], slug);
  assert.equal(
    cards[4][1],
    "fail-closed-ai-agent-security-x402-sdks-post-quantum-agility",
  );
  const sitemap = blogSitemap(posts);
  assert.equal(sitemap.split(`<loc>${canonical}</loc>`).length - 1, 1);
  assert.ok(sitemap.includes(`<loc>${canonical}</loc><lastmod>2026-12-07</lastmod>`));
});

test("L09 built production route returns HTTP 200, redirects bare path 301, and appears in blog and sitemap", async (t) => {
  const server = createFrontendApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${base}/blog/${slug}/`, { redirect: "manual" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  checkArticle(await response.text());
  const bare = await fetch(`${base}/blog/${slug}`, { redirect: "manual" });
  assert.equal(bare.status, 301);
  assert.equal(bare.headers.get("location"), `/blog/${slug}/`);
  for (const route of ["/blog/", "/sitemap.xml"]) {
    const result = await fetch(base + route, { redirect: "manual" });
    assert.equal(result.status, 200);
    const body = await result.text();
    assert.ok(body.includes(slug));
    if (route === "/sitemap.xml") {
      assert.ok(body.includes(`<loc>${canonical}</loc><lastmod>2026-12-07</lastmod>`));
    }
  }
});

test("L09 built HTML exposes canonical link, BlogPosting JSON-LD fields, and single-hop redirect from bare slug", async (t) => {
  const html = await readFile(
    new URL(`../dist/public/blog/${slug}/index.html`, import.meta.url),
    "utf8",
  );
  assert.equal(
    (html.match(/<link rel="canonical"[^>]*>/g) ?? []).length,
    1,
  );
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
  const jsonLdMatch = html.match(
    /<script id="blog-jsonld" type="application\/ld\+json">([^<]+)<\/script>/,
  );
  assert.ok(jsonLdMatch);
  const schema = JSON.parse(jsonLdMatch[1]);
  assert.equal(schema["@type"], "BlogPosting");
  assert.equal(schema.headline, headline);
  assert.equal(schema.datePublished, "2026-12-07");
  assert.deepEqual(schema.author, {
    "@type": "Person",
    name: "Charles R. Strogish",
    url: "https://bitcoinstratigraphy.com",
  });
  assert.deepEqual(schema.mainEntityOfPage, {
    "@type": "WebPage",
    "@id": canonical,
  });

  const server = createFrontendApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const bare = await fetch(`${base}/blog/${slug}`, { redirect: "manual" });
  assert.equal(bare.status, 301);
  const location = bare.headers.get("location");
  assert.equal(location, `/blog/${slug}/`);
  const final = await fetch(`${base}${location}`, { redirect: "manual" });
  assert.equal(final.status, 200);
});

test("live /blog/ index renders AI AGENT SECURITY ENGINEERING eyebrow and lists L09 before L08", async (t) => {
  const server = createFrontendApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${base}/blog/`, { redirect: "manual" });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('<link rel="canonical" href="https://bitcoinstratigraphy.com/blog/">'));
  assert.match(html, /<p class="blog-kicker">.*AI AGENT SECURITY ENGINEERING<\/p>/);
  assert.doesNotMatch(html, /ENTERPRISE AI COMPLIANCE/);
  const l09Pos = html.indexOf(`data-testid="card-post-${slug}"`);
  const l08Pos = html.indexOf(
    'data-testid="card-post-fail-closed-ai-agent-security-x402-sdks-post-quantum-agility"',
  );
  assert.ok(l09Pos > 0 && l08Pos > 0, "both L09 and L08 cards must be present");
  assert.ok(l09Pos < l08Pos, "L09 must appear before L08 on /blog/");
});
