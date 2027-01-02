// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, transformWithEsbuild } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const matrix = await readFile(new URL("../src/components/command-center/mcp-tools-matrix.tsx", import.meta.url), "utf8");
const headerSource = app.slice(app.indexOf("function Header("), app.indexOf("function Home("));
// Render the real homepage header and its actual imported links, not a fixture
// recreation. The click handler is irrelevant to these presentation assertions.
const virtualId = "virtual:homepage-launch.tsx";
const vite = await createServer({
  root,
  configFile: false,
  appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true },
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": `${root}src` } },
  plugins: [{
    name: "homepage-launch-render",
    resolveId(id) { if (id === virtualId) return `\0${virtualId}`; },
    async load(id) {
      if (id !== `\0${virtualId}`) return;
      const imports = `
        import { Check, FileText, Globe, KeyRound, LayoutGrid, Play, ScrollText, ShieldCheck, Terminal, Zap } from "lucide-react";
        import EnterpriseLicenseLink from "/src/components/enterprise-license-link.tsx";
        import Article12VerifierLink from "/src/components/article12-verifier-link.tsx";
        import WhitepaperLink from "/src/components/whitepaper-link.tsx";
        import ComplianceGuideLink from "/src/components/compliance-guide-link.tsx";
        import { TrustBadges } from "/src/components/trust-badges.tsx";
        const LIVE_ESCROW_HASH = "#live-escrow-terminal";
        const jumpToLiveEscrowTerminal = () => {};
      `;
      return (await transformWithEsbuild(`${imports}\n${headerSource}\nexport default Header;`,
        "homepage-launch.tsx", { loader: "tsx", jsx: "automatic" })).code;
    },
  }],
});
after(() => vite.close());
const Header = (await vite.ssrLoadModule(virtualId)).default;
const Footer = (await vite.ssrLoadModule("/src/components/site-footer.tsx")).default;
const { ClientSdkInstalls } = await vite.ssrLoadModule("/src/components/client-sdk-installs.tsx");
const header = renderToStaticMarkup(createElement(Header));
const footer = renderToStaticMarkup(createElement(Footer));
const strip = renderToStaticMarkup(createElement(ClientSdkInstalls));
const text = (html) => html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

test("homepage launch renders the exact requested eyebrow and hero lead", () => {
  assert.ok(text(header).includes("AI AGENT SECURITY / MCP SERVER · L402 & x402"));
  const lead = header.match(/<h2 class="subtitle">([\s\S]*?)<\/h2>/)?.[1];
  assert.equal(text(lead),
    "Fail-closed AI agent security and zero-custody cryptographic notarization — Architected by Charles R. Strogish. Replace trust-me security claims with offline-verifiable math: stop OWASP 2026 prompt injection, RAG poisoning, and MCP rug pulls via 20 MCP tools, 7 x402 V2 endpoints ($0.005–$0.018) across USD and crypto settlement rails, a $0.018 atomic NIST FIPS 205 pre-flight seal, a MIT offline verifier, a public MCP Drift Stratum, and RFC 6962 flight recorders for EU AI Act Article 12 audit readiness.");
});

test("homepage trust row preserves both directory badges and adds the exact safe PayAPI link", () => {
  assert.match(header, /href="https:\/\/glama\.ai\/mcp\/connectors\/[^"]+"/);
  assert.match(header, /src="https:\/\/glama\.ai\/mcp\/connectors\/[^"]+\/badges\/score\.svg"/);
  assert.match(header, /mcpservers.org · Official listing/);
  const badge = header.match(/<a\b[^>]*data-testid="link-payapi-market"[^>]*>[\s\S]*?<\/a>/)?.[0];
  assert.ok(badge);
  assert.match(badge, /href="https:\/\/payapi\.market\/provider\/bitcoin-stratigraphy"/);
  assert.match(badge, /class="trust-listing-chip"/);
  assert.match(badge, /target="_blank"/);
  assert.match(badge, /rel="noopener noreferrer"/);
  assert.equal(text(badge), "PayAPI Market listing · 7 paid x402 V2 routes ($0.005–$0.018 Base USDC)");
});

test("homepage hero and footer expose crawlable blog links while privacy stays footer-only", () => {
  assert.match(header, /<a class="control-button" href="\/blog\/" data-testid="link-home-blog">[\s\S]*?Engineering Blog<\/a>/);
  assert.match(footer, /<a class="control-button" href="\/blog\/" data-testid="link-footer-blog">BLOG<\/a>/);
  assert.doesNotMatch(header, /href="\/privacy"|Privacy Policy/i);
  assert.match(footer, /href="\/privacy" data-testid="link-footer-privacy">Privacy Policy<\/a>/);
});

test("homepage client strip renders clean commands with distinct copy controls below the untouched server callout", () => {
  assert.ok(text(strip).includes("Fail-Closed Client SDKs (Live on PyPI & npm)"));
  for (const [id, command] of [
    ["python", "pip install bitcoin-stratigraphy-enterprise"],
    ["typescript", "npm install @bitcoin-stratigraphy/sdk"],
  ]) {
    assert.ok(strip.includes(`<code data-testid="text-client-install-${id}">${command}</code>`));
    assert.match(strip, new RegExp(`<button[^>]*data-testid="button-copy-client-${id}"`));
  }
  assert.match(strip, /href="\/docs" data-testid="link-client-sdk-docs">View all 4 live SDKs &amp; \$0.005 x402 guards →<\/a>/);
  assert.ok(matrix.indexOf("<ClientSdkInstalls />") > matrix.indexOf('testId="button-copy-mcp-endpoint"'));
  assert.ok(matrix.indexOf("<ClientSdkInstalls />") < matrix.indexOf('<div className="cc-ns-grid">'));
  assert.match(matrix, /<code data-testid="text-npx-command">\{NPX_INSTALL_COMMAND\}<\/code>/);
});
