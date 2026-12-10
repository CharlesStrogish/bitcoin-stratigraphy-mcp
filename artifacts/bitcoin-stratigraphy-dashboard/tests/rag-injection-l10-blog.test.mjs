import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { createFrontendApp } from "../server.mjs";

const { readBlogPosts } = await tsImport("../blog/content.ts", import.meta.url);
const { blogSitemap, renderBlogDocument } = await tsImport(
  "../blog-plugin.ts",
  import.meta.url,
);

const slug = "stopping-rag-memory-prompt-injection-owasp-asi01-asi06";
const canonical = `https://bitcoinstratigraphy.com/blog/${slug}/`;
const indexNowKey = "c55627a45db651ac95e9348a89e65ddb";
const source = readFileSync(
  new URL(`../content/blog/${slug}.md`, import.meta.url),
  "utf8",
);
const posts = readBlogPosts();
const post = posts.find((entry) => entry.slug === slug);

test("L10 renders exact SEO, BlogPosting JSON-LD, zero banned wording, and tops the ten-entry blog index", () => {
  assert.ok(post, "L10 post must be discovered");
  assert.doesNotMatch(source, /hallucinat/i);

  const html = renderBlogDocument(posts, post);
  assert.doesNotMatch(html, /hallucinat/i);
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.equal((html.match(/<table>/g) ?? []).length, 1);

  const jsonLdMatch = html.match(
    /<script id="blog-jsonld" type="application\/ld\+json">([^<]+)<\/script>/,
  );
  assert.ok(jsonLdMatch, "expected BlogPosting JSON-LD");
  const schema = JSON.parse(jsonLdMatch[1]);
  assert.equal(schema["@type"], "BlogPosting");
  assert.equal(schema.datePublished, "2026-12-10");
  assert.equal(schema.author?.name, "Charles R. Strogish");
  assert.equal(schema.publisher?.name, "Bitcoin Stratigraphy");
  assert.equal(schema.mainEntityOfPage?.["@id"], canonical);
  assert.ok(Array.isArray(schema.keywords) && schema.keywords.includes("OWASP ASI01"));
  assert.ok(schema.keywords.includes("OWASP ASI06"));

  // Every code block must render inside .bs-code-block with Copy + Wrap and zero onclick
  assert.doesNotMatch(html, /\bonclick\s*=/i);
  assert.ok(html.includes("blog-code-blocks.js"));
  const preCount = (html.match(/<pre\b[^>]*>/gi) ?? []).length;
  assert.ok(preCount >= 7, `expected at least 7 code blocks in L10, got ${preCount}`);
  assert.equal((html.match(/class="[^"]*\bbs-code-block\b[^"]*"/gi) ?? []).length, preCount);
  assert.equal((html.match(/data-bs-copy\b/gi) ?? []).length, preCount);
  assert.equal((html.match(/data-bs-wrap\b/gi) ?? []).length, preCount);
  for (const lang of ["json", "bash", "python", "typescript"]) {
    assert.ok(html.includes(`<pre><code class="language-${lang}">`), `missing language-${lang}`);
  }
  for (const token of [
    "context_poisoning_guard_v1",
    "allow_ingestion",
    "POISONING_DETECTED",
    "items_hashed",
    "PAYMENT-SIGNATURE",
    "signature_ed25519",
  ]) {
    assert.ok(html.includes(token), `missing live contract field ${token}`);
  }

  // Index ordering & sitemap
  assert.equal(posts.length, 10);
  assert.equal(posts[0].slug, slug);
  assert.equal(posts[1].slug, "stopping-silent-mcp-tool-rug-pulls-langchain-crewai");
  const index = renderBlogDocument(posts);
  assert.match(index, /data-testid="text-post-count">10 entries<\/p>/);
  assert.match(index, /class="blog-layer" aria-hidden="true">L10<\/span>/);
  const sitemap = blogSitemap(posts);
  assert.equal(sitemap.split(`<loc>${canonical}</loc>`).length - 1, 1);
  assert.ok(sitemap.includes(`<loc>${canonical}</loc><lastmod>2026-12-10</lastmod>`));
});

test("L10 production route, bare 301 redirect, and Bing IndexNow key file serve cleanly", async (t) => {
  const server = createFrontendApp().listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const bareRes = await fetch(`${base}/blog/${slug}`, { redirect: "manual" });
  assert.equal(bareRes.status, 301);
  assert.equal(bareRes.headers.get("location"), `/blog/${slug}/`);

  const pageRes = await fetch(`${base}/blog/${slug}/`, { redirect: "manual" });
  assert.equal(pageRes.status, 200);
  const pageHtml = await pageRes.text();
  assert.ok(pageHtml.includes(`<link rel="canonical" href="${canonical}">`));
  assert.ok(pageHtml.includes("blog-code-blocks.js"));
  assert.doesNotMatch(pageHtml, /hallucinat/i);

  const keyRes = await fetch(`${base}/${indexNowKey}.txt`, { redirect: "manual" });
  assert.equal(keyRes.status, 200);
  assert.match(keyRes.headers.get("content-type") ?? "", /text\/plain/i);
  assert.equal((await keyRes.text()).trim(), indexNowKey);
});
