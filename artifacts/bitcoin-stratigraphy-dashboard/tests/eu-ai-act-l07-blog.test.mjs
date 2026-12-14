import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { createFrontendApp } from "../server.mjs";
import { launchAuditBrowser } from "../../../scripts/site-integrity-browser.mjs";

const { parseBlogPost, readBlogPosts } = await tsImport("../blog/content.ts", import.meta.url);
const { blogSitemap, renderBlogDocument, escapeHtml } = await tsImport("../blog-plugin.ts", import.meta.url);
const slug = "eu-ai-act-december-2-2026-article-50-article-12-mcp-audit-trail";
const canonical = `https://bitcoinstratigraphy.com/blog/${slug}/`;
const title = "EU AI Act December 2, 2026: Article 50(2), Annex III & MCP Audit Trails — Bitcoin Stratigraphy";
const description = "On December 2, 2026, the EU AI Act Article 50(2) marking grace period ends and the 12-month countdown to Annex III Article 12 logging begins. Build tamper-evident, zero-PII MCP audit trails for LangChain and CrewAI and test Ed25519 + RFC 6962 proofs offline in 30 seconds.";
const keywords = ["EU AI Act December 2 2026", "EU AI Act Digital Omnibus", "Article 50(2)", "Article 12 logging", "MCP audit trail", "Ed25519", "RFC 6962", "L402"];
const posts = readBlogPosts();
const post = posts.find((entry) => entry.slug === slug);
const source = await readFile(new URL(`../content/blog/${slug}.md`, import.meta.url), "utf8");

test("L07 preserves every supplied body byte except the two authorized production URL fixes", () => {
  const body = source.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
  assert.equal(createHash("sha256").update(body).digest("hex"),
    "bc1836b3d35a7d8110675d79397c992ffa12436a0441795e2e25ce4f8590f0b5");
  for (const [name, url] of [
    ["MCP_ENDPOINT", "https://bitcoinstratigraphy.com/mcp"],
    ["INTEGRITY_URL", "https://bitcoinstratigraphy.com/.well-known/integrity.json"],
  ]) assert.ok(body.includes(`${name} = "${url}"`));
  assert.equal(post.date, "2026-11-29");
  assert.equal(post.dateModified, post.date);
  assert.equal(post.authorName, "Charles R. Strogish");
  assert.equal(post.authorRole, "Architect, Bitcoin Stratigraphy");
  assert.equal(post.canonicalUrl, canonical);
  assert.deepEqual(post.schemaKeywords, keywords);
  assert.equal((post.html.match(/<table>/g) ?? []).length, 1);
  assert.equal((post.html.match(/<td\b/g) ?? []).length, 12);
  for (const language of ["python", "json"]) assert.ok(post.html.includes(`class="language-${language}"`));
  for (const href of ["/sandbox", "/static/verify.html", "/#enterprise-licensing",
    "/blog/l402-vs-x402-enterprise-mcp-servers-lightning-macaroons/",
    "/blog/defending-autonomous-ai-swarms-mcp-tool-poisoning-hijacking/"])
    assert.ok(post.html.includes(`href="${href}"`), href);
});

function checkHead(html) {
  const head = html.split("</head>")[0];
  assert.ok(head.includes(`<title>${escapeHtml(title)}</title>`));
  assert.ok(head.includes(`<link rel="canonical" href="${canonical}">`));
  assert.equal((head.match(/rel="canonical"/g) ?? []).length, 1);
  for (const name of ["description", "og:description", "twitter:description"])
    assert.ok(head.includes(`="${name}" content="${escapeHtml(description)}"`), name);
  for (const name of ["og:title", "twitter:title"])
    assert.ok(head.includes(`="${name}" content="${escapeHtml(title)}"`), name);
  for (const name of ["og:url", "twitter:url"])
    assert.ok(head.includes(`="${name}" content="${canonical}"`), name);
  const scripts = [...head.matchAll(/<script id="blog-jsonld" type="application\/ld\+json">([^<]+)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const graph = JSON.parse(scripts[0][1]);
  assert.equal(graph["@context"], "https://schema.org");
  assert.equal(graph["@graph"].length, 2);
  const [article, breadcrumb] = graph["@graph"];
  assert.equal(article["@type"], "BlogPosting");
  assert.equal(article.headline, post.title);
  assert.equal(article.description, description);
  assert.equal(article.datePublished, "2026-11-29");
  assert.equal(article.dateModified, "2026-11-29");
  assert.deepEqual(article.mainEntityOfPage, { "@type": "WebPage", "@id": canonical });
  assert.equal(article.url, canonical);
  assert.deepEqual(article.author, { "@type": "Person", name: "Charles R. Strogish", url: "https://bitcoinstratigraphy.com" });
  assert.equal(article.publisher["@type"], "Organization");
  assert.equal(article.publisher.name, "Bitcoin Stratigraphy");
  assert.deepEqual(article.keywords, keywords);
  assert.equal(breadcrumb["@type"], "BreadcrumbList");
  assert.deepEqual(breadcrumb.itemListElement, [
    { "@type": "ListItem", position: 1, name: "Home", item: "https://bitcoinstratigraphy.com/" },
    { "@type": "ListItem", position: 2, name: "Blog", item: "https://bitcoinstratigraphy.com/blog/" },
    { "@type": "ListItem", position: 3, name: "L07", item: canonical },
  ]);
  assert.doesNotMatch(html, /type="module"|id="root"/);
}

test("L07 emits exact SEO and a complete BlogPosting plus breadcrumb graph before hydration", () => {
  checkHead(renderBlogDocument(posts, post));
});

test("L07 follows L08 in the eleven-entry index and has exactly one matching trailing-slash sitemap entry", () => {
  assert.equal(posts[4].slug, slug);
  assert.equal(posts.length, 11);
  const index = renderBlogDocument(posts);
  const cards = [...index.matchAll(/data-testid="card-post-([^"]+)"/g)];
  assert.equal(cards.length, 11);
  assert.equal(cards[4][1], slug);
  assert.match(index, /class="blog-layer" aria-hidden="true">L07<\/span>/);
  assert.match(index, /data-testid="text-post-count">11 entries<\/p>/);
  const sitemap = blogSitemap(posts);
  const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.equal(new Set(locations).size, locations.length);
  assert.equal(locations.filter((url) => url === canonical).length, 1);
  assert.ok(!locations.includes(canonical.slice(0, -1)));
  assert.ok(sitemap.includes(`<loc>${canonical}</loc><lastmod>2026-11-29</lastmod>`));
});

async function serve(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "l07-blog-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(path.join(directory, "blog", slug), { recursive: true });
  await writeFile(path.join(directory, "blog", slug, "index.html"), renderBlogDocument(posts, post));
  await writeFile(path.join(directory, "blog", "index.html"), renderBlogDocument(posts));
  await writeFile(path.join(directory, "sitemap.xml"), blogSitemap(posts));
  const server = createFrontendApp({ publicDirectory: directory }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("L07 raw HTTP GET returns 200 with initial metadata and canonical redirects stay consistent", async (t) => {
  const base = await serve(t);
  const pathname = `/blog/${slug}/`;
  const response = await fetch(base + pathname, { redirect: "manual" });
  assert.equal(response.status, 200);
  checkHead(await response.text());
  const bare = await fetch(base + pathname.slice(0, -1), { redirect: "manual" });
  assert.equal(bare.status, 301);
  assert.equal(bare.headers.get("location"), pathname);
  for (const route of ["/blog/", "/sitemap.xml"]) {
    const result = await fetch(base + route);
    assert.equal(result.status, 200);
    assert.ok((await result.text()).includes(slug));
  }
});

test("L07 comparison table and both code blocks have no internal or page overflow at 375px and desktop", async (t) => {
  const base = await serve(t);
  const browser = await launchAuditBrowser();
  try {
    for (const width of [375, 1440]) {
      const result = await browser.inspect(`${base}/blog/${slug}/`, width, { responsive: true });
      assert.deepEqual(result.errors, []);
      const layout = result.layout;
      assert.ok(layout.scrollWidth <= width, `${width}: page overflow`);
      assert.deepEqual(layout.clipped, []);
      assert.equal(layout.blocks.length, 3);
      assert.deepEqual(layout.blocks.map((block) => block.tag).sort(), ["PRE", "PRE", "TABLE"]);
      for (const block of layout.blocks)
        assert.ok(block.scrollWidth <= block.clientWidth + 1, `${width}: ${JSON.stringify(block)}`);
    }
  } finally {
    await browser.close();
  }
});

test("optional L07 presentation metadata rejects empty or non-string frontmatter", () => {
  for (const field of ["seoTitle", "breadcrumbLabel", "authorRole"]) {
    for (const value of ['""', "[]", "123"]) {
      const changed = source.replace(new RegExp(`^${field}:.*$`, "m"), `${field}: ${value}`);
      assert.throws(() => parseBlogPost(changed), new RegExp(`Nonempty ${field}`));
    }
  }
});
