// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const origin = "https://bitcoinstratigraphy.com";
const load = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const { enterpriseSeoPlugin } = await tsImport(
  "../artifacts/bitcoin-stratigraphy-dashboard/enterprise-seo-plugin.ts", import.meta.url,
);

test("public static routes expose production canonicals and authored valid JSON-LD", () => {
  const plugin = enterpriseSeoPlugin();
  const template = load("artifacts/bitcoin-stratigraphy-dashboard/index.html");
  for (const path of ["/", "/simulator", "/compliance", "/standard", "/enterprise", "/whitepaper", "/manifesto", "/security"]) {
    const html = plugin.transformIndexHtml.handler(template, { path });
    // Dedicated pages are directory indexes; their canonical ends with "/".
    const url = path === "/" ? `${origin}/` : `${origin}${path}/`;
    assert.ok(html.includes(`rel="canonical" href="${url}"`), path);
    assert.ok(html.includes(`property="og:url" content="${url}"`), path);
    const schemas = [...html.matchAll(
      /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
    )].map((match) => JSON.parse(match[1]));
    assert.ok(schemas.length >= 2);
    const oracle = schemas.find((s) => s["@type"] === "SoftwareApplication");
    assert.equal(oracle.author.name, "Charles R. Strogish");
    assert.match(oracle.name, /L402 \+ RFC 6962/);
    assert.ok(oracle.license.includes("https://www.gnu.org/licenses/agpl-3.0.html"));
    assert.equal(oracle.url, origin + "/simulator/");
  }
});

test("each dedicated page is served its own head, not the homepage's", () => {
  // Production rewrites are matched before the static files, so a page
  // without its own rewrite falls through to the "/*" homepage rewrite.
  const toml = load("artifacts/bitcoin-stratigraphy-dashboard/.replit-artifact/artifact.toml");
  const rewrites = [...toml.matchAll(
    /\[\[services\.production\.rewrites\]\]\s*from = "([^"]+)"\s*to = "([^"]+)"/g,
  )].map((match) => [match[1], match[2]]);
  const catchAll = rewrites.findIndex(([from]) => from === "/*");
  assert.ok(catchAll >= 0);
  for (const page of ["simulator", "compliance", "standard", "enterprise", "whitepaper", "manifesto", "security", "privacy"]) {
    for (const from of [`/${page}`, `/${page}/`]) {
      const index = rewrites.findIndex(([source]) => source === from);
      assert.ok(index >= 0 && index < catchAll, from);
      assert.equal(rewrites[index][1], `/${page}/index.html`, from);
    }
  }
});

test("manifesto serves its full article, metadata and conversion links without overwriting the whitepaper", () => {
  const plugin = enterpriseSeoPlugin();
  const template = load("artifacts/bitcoin-stratigraphy-dashboard/index.html");
  const html = plugin.transformIndexHtml.handler(template, { path: "/manifesto/" });
  assert.match(html, /<title>Bitcoin Stratigraphy \| Non-Custodial L402 Notary for AI<\/title>/);
  assert.equal((html.match(/<h1>/g) ?? []).length, 1);
  for (const section of [
    "fiduciary-armor", "fiduciary-oracle", "developer-friction", "canonical-tools",
    "agent-directives", "enterprise-exemption", "legal",
  ]) assert.ok(html.includes(`id="${section}"`), section);
  for (const id of ["link-starter-top", "link-starter-bottom"]) {
    assert.match(html, new RegExp(`<a[^>]*href="https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/tree/main/starter-swarm-python"[^>]*data-testid="${id}"`));
  }
  assert.match(html, /<a[^>]*href="\/#enterprise-licensing"[^>]*data-testid="link-licensing-top"[^>]*>View Enterprise Licensing<\/a>/);
  assert.match(html, /<a[^>]*href="\/#enterprise-licensing"[^>]*data-testid="link-licensing-waiver"[^>]*>Buy a self-serve AGPLv3 waiver in BTC<\/a>/);
  assert.match(html, /href="\/whitepaper"[^>]*>Truth Receipts<\/a>/);
  assert.match(html, /href="\/whitepaper"[^>]*>compliance<\/a>/);
  assert.match(html, /href="\/whitepaper"[^>]*>circuit breakers<\/a>/);
  assert.ok(html.includes("Mandatory law and applicable signed agreements govern enforceability; obtain qualified legal review."));
  assert.ok(html.includes('id="manifesto-article-jsonld"'));
  const whitepaper = plugin.transformIndexHtml.handler(template, { path: "/whitepaper" });
  assert.match(whitepaper, /<title>Technical Whitepaper: State-Anchored AI Architecture &amp; Article 12 Compliance<\/title>/);
  assert.ok(!whitepaper.includes('id="manifesto-article-jsonld"'));
  assert.ok(!whitepaper.includes('class="mf-page"'));
  assert.ok(load("artifacts/bitcoin-stratigraphy-dashboard/public/sitemap.xml").includes(`${origin}/manifesto/`));
  assert.ok(load("artifacts/bitcoin-stratigraphy-dashboard/src/components/site-footer.tsx").includes("link-footer-manifesto"));
});

test("manifesto trust badge exposes the exact embeddable Markdown before the final CTA", () => {
  const plugin = enterpriseSeoPlugin();
  const html = plugin.transformIndexHtml.handler(
    load("artifacts/bitcoin-stratigraphy-dashboard/index.html"), { path: "/manifesto/" },
  );
  const badgeUrl = "https://img.shields.io/badge/Secured_by-Bitcoin_Stratigraphy-F7931A?style=for-the-badge&logo=bitcoin&logoColor=white";
  const markdown = `[![Secured by Bitcoin Stratigraphy](${badgeUrl})](https://bitcoinstratigraphy.com)`;
  const section = html.match(/<section id="fiduciary-trust-badge"[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  assert.ok(section.includes("8. The Fiduciary Trust Badge"));
  assert.ok(section.includes(`src="${badgeUrl.replaceAll("&", "&amp;")}"`));
  const code = section.match(/<pre[^>]*><code>([\s\S]*?)<\/code><\/pre>/)?.[1];
  assert.equal(code?.replaceAll("&amp;", "&"), markdown);
  assert.ok(section.includes("Copy Markdown"));
  assert.ok(section.includes('role="status"'));
  assert.ok(html.includes('href="#fiduciary-trust-badge"'));
  assert.ok(html.indexOf('id="fiduciary-trust-badge"') < html.indexOf('aria-label="Get started"'));
});

test("security attestation is public, prerendered and interlinked without changing the whitepaper", () => {
  const plugin = enterpriseSeoPlugin();
  const template = load("artifacts/bitcoin-stratigraphy-dashboard/index.html");
  for (const path of ["/security", "/security/"]) {
    const html = plugin.transformIndexHtml.handler(template, { path });
    assert.match(html, /<title>Security Attestation \| Bitcoin Stratigraphy<\/title>/);
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
    assert.match(html, /Zero-Trust Security Attestation &amp; AI Audit Report/);
    for (const text of [
      "Claude Opus 5.5 (Multi-Agent Swarm via Replit MAX Mode - Highest Thinking Protocol)",
      "12-Hour Continuous Penetration &amp; Logic Audit",
      "1,064 rigorous regression and penetration tests",
      "0 critical, high, medium, or low vulnerabilities",
      "Macaroon Attenuation",
      "Signature Forgery",
      "Payload Tampering Rejection",
      "Cache Poisoning &amp; Leakage",
      "Machine-Readable Verification",
      "max_spend_sats",
      "tool_name:timestamp:contentSha256",
      "FiduciaryTamperingError",
      "they do not guarantee zero billing risk.",
    ]) assert.ok(html.includes(text), text);
    assert.match(html, /name="description" content="[^"]*historical 1,064-test audit report/);
    const text = html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    assert.ok(text.includes("Payload Tampering Rejection: The historical report records rejection of 1-byte mutations to the tool_name:timestamp:contentSha256 payload with a FiduciaryTamperingError. This is evidence for the tested receipt path, not proof of universal security or coverage of all 19 tools. Current capacity spans 6 namespaces: 16 frozen core contracts, one additional payment utility, and two host-enabled clearing tools; enabled catalogs vary by host."));
    assert.ok(text.includes("Deploy Bitcoin Stratigraphy MCP for verifiable payload integrity, spend controls, and tamper-evident audit trails supporting EU AI Act Article 12 record-keeping. Qualifying paid executions accrue 21% programmatic Agent Yield credits: 15% upstream origin and 6% verifying caller. These controls do not certify regulatory compliance, eliminate LLM hallucinations, or guarantee financial returns."));
    assert.ok(html.indexOf('id="machine-readable-verification"') < html.indexOf('id="enterprise-deployment"'));
    assert.ok(html.indexOf('id="enterprise-deployment"') < html.indexOf('aria-label="Continue reading"'));
    assert.match(html, /<section id="enterprise-deployment" class="panel sec-deployment" aria-labelledby="enterprise-deployment-title">/);
    assert.match(html, /<h2 id="enterprise-deployment-title">Ready for Enterprise Deployment<\/h2>/);
    assert.match(html, /href="https:\/\/mcpservers.org\/servers\/charlesstrogish\/bitcoin-stratigraphy-mcp" class="mf-cta" data-testid="link-deploy-architecture">Deploy the Architecture<\/a>/);
    assert.doesNotMatch(html, /700\+|historical audit of the original 16-tool core/);
    assert.ok(html.includes('id="security-article-jsonld"'));
    assert.ok(!html.includes('id="manifesto-article-jsonld"'));
  }
  const manifesto = plugin.transformIndexHtml.handler(template, { path: "/manifesto" });
  assert.match(manifesto, /href="\/security"[^>]*>VIEW THE 1,064-POINT AI SECURITY AUDIT<\/a>/);
  const footer = load("artifacts/bitcoin-stratigraphy-dashboard/src/components/site-footer.tsx");
  assert.ok(footer.includes("link-footer-security"));
  assert.ok(load("artifacts/bitcoin-stratigraphy-dashboard/public/sitemap.xml").includes(`${origin}/security/`));
  const whitepaper = plugin.transformIndexHtml.handler(template, { path: "/whitepaper" });
  assert.ok(!whitepaper.includes('id="security-article-jsonld"'));
});

test("registry publisher attribution preserves the release and advertises 19-tool capacity", () => {
  const registry = JSON.parse(load("glama.json"));
  assert.equal(registry.publisher, origin);
  assert.equal(registry.website, origin + "/");
  assert.equal(registry.toolCount, 19);
  assert.equal(registry.version, JSON.parse(load("package.json")).version);
  assert.equal(JSON.parse(load("mcp.json")).mcpServers["bitcoin-stratigraphy"].url, origin + "/mcp");
  assert.equal(JSON.parse(load("mcp.json")).url, origin);
  assert.equal(JSON.parse(load("mcp.json")).publisher, origin);
  const serverInfo = load("artifacts/api-server/src/lib/mcp-stateless.ts");
  assert.match(serverInfo, /websiteUrl: CANONICAL_ORIGIN/);
  const discovery = load("artifacts/api-server/src/lib/mcp-discovery-manifest.ts");
  for (const field of ["homepage", "origin", "publisher"])
    assert.ok(discovery.includes(`${field}: CANONICAL_ORIGIN`), field);
});

test("public audit download has the exact SHA-256 advertised in the security page", () => {
  const artifact = JSON.parse(load(
    "artifacts/bitcoin-stratigraphy-dashboard/src/lib/security-audit-artifact.json",
  ));
  assert.equal(artifact.filename, "opus-max-audit-log-2026.txt");
  const bytes = readFileSync(new URL(
    `../artifacts/bitcoin-stratigraphy-dashboard/public/${artifact.filename}`,
    import.meta.url,
  ));
  assert.equal(artifact.sha256, createHash("sha256").update(bytes).digest("hex"));
  const html = enterpriseSeoPlugin().transformIndexHtml.handler(
    load("artifacts/bitcoin-stratigraphy-dashboard/index.html"), { path: "/security" },
  );
  assert.match(html, /Raw Audit Log:/);
  assert.match(html, /Artifact SHA-256:/);
  assert.ok(html.includes(artifact.sha256));
  assert.match(html, /href="\/opus-max-audit-log-2026\.txt" download="opus-max-audit-log-2026\.txt"/);
  assert.match(bytes.toString("utf8"), /Validation summary/);
  assert.match(bytes.toString("utf8"), /not proof of auditor identity/i);
});

test("documentation structured data and sitemap dates use the production domain", () => {
  const html = load("artifacts/api-server/src/public/docs/index.html");
  const schema = JSON.parse(html.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
  )[1]);
  assert.equal(schema["@type"], "WebAPI");
  assert.equal(schema.author.name, "Charles R. Strogish");
  assert.equal(schema.documentation, origin + "/docs");
  const xml = load("artifacts/bitcoin-stratigraphy-dashboard/public/sitemap.xml");
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  assert.ok(entries.length >= 14);
  for (const entry of entries) {
    assert.match(entry, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
    assert.equal(new URL(entry.match(/<loc>([^<]+)<\/loc>/)[1]).origin, origin);
  }
});

test("developers continuity guide is prerendered with honest failover scope and searchable metadata", () => {
  const plugin = enterpriseSeoPlugin();
  const template = load("artifacts/bitcoin-stratigraphy-dashboard/index.html");
  for (const path of ["/developers", "/developers/"]) {
    const html = plugin.transformIndexHtml.handler(template, { path });
    assert.ok(html.includes('id="swarm-continuity"'));
    for (const text of [
      "Swarm Continuity &amp; Disaster Recovery", "Global Disaster Recovery Hub",
      "AI failover protocols", "LLM disaster recovery",
      "fiat_gateway_offline", "native_lightning_active",
      "No payment is sent automatically", "fails closed",
    ]) assert.ok(html.includes(text), text);
    assert.ok(html.includes('name="description" content="Integrate 4 live PyPI/npm SDKs, 19 MCP tools, and Base USDC x402 security guards with zero-redirect /.well-known/x402 and A2A agent-card discovery."'));
    assert.ok(!html.includes('data-testid="fiat-mint-checkout"'));
  }
  const readme = load("README.md");
  assert.ok(readme.includes("## Swarm Continuity & Disaster Recovery"));
  assert.equal((readme.match(/## 1-Line Installation/g) ?? []).length, 1);
});
