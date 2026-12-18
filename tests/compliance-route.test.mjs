// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { tsImport } from "tsx/esm/api";

const root = "../artifacts/bitcoin-stratigraphy-dashboard/";
const read = (path) => readFileSync(new URL(root + path, import.meta.url), "utf8");
const { enterpriseSeoPlugin } = await tsImport(
  root + "enterprise-seo-plugin.ts",
  import.meta.url,
);
const metadata = await tsImport(
  root + "src/lib/compliance-seo.ts",
  import.meta.url,
);
const cisoIntake = await tsImport(
  root + "src/lib/ciso-intake.ts",
  import.meta.url,
);
// The interactive intake buttons render client-side; the copy hash covers page text.
function CisoIntakeActions() {
  return null;
}

function renderPage() {
  const source = read("src/pages/compliance.tsx").replace(
    "import.meta.env.BASE_URL",
    '"/"',
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  vm.runInNewContext(compiled, {
    exports,
    require(path) {
      if (path === "react") return { useEffect() {} };
      if (path === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (path === "@/lib/compliance-seo") return metadata;
      if (path === "@/lib/ciso-intake") return cisoIntake;
      if (path === "@/components/ciso-intake-actions") return { CisoIntakeActions };
      // Shared navigation is covered by article12-verifier-navigation.test.mjs,
      // not by the approved compliance marketing-copy fingerprint.
      if (path === "@/components/article12-verifier-link") return { default: () => null };
      if (path.endsWith(".css")) return {};
      throw new Error(`Unexpected dependency: ${path}`);
    },
  });
  return exports.default();
}

function walk(node, visitor) {
  if (Array.isArray(node)) return node.forEach((child) => walk(child, visitor));
  if (!node || typeof node !== "object") return;
  visitor(node);
  walk(node.props?.children, visitor);
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return text(node.props?.children);
}

test("compliance marketing copy preserves approved text with live escrow pricing and naming updates", () => {
  const blocks = [];
  walk(renderPage(), (node) => {
    if (["h1", "h2", "p", "li"].includes(node.type)) {
      blocks.push(text(node).replace(/\s+/gu, " ").trim());
    }
  });
  assert.equal(blocks.length, 24);
  // Superseded licensing offer replaced by the self-serve AS-IS waiver disclosure.
  assert.ok(blocks.includes("All prepaid MCP Macro-Macaroons, Scanner Packs, and AGPLv3 Commercial Copyright Waivers are 100% self-serve and provided STRICTLY AS-IS, WITH ALL FAULTS. Zero SLAs, zero uptime warranties, zero indemnity, zero custom MSAs, zero vendor questionnaires, and zero support obligations. Full source code is publicly inspectable under AGPLv3 for independent self-hosting. Payment for a Commercial Copyright Waiver strictly grants a time-locked, non-negotiable waiver from AGPLv3 Section 13 network source-disclosure requirements for the specified term, anchored cryptographically to your confirmed Bitcoin transaction."));
  assert.doesNotMatch(blocks.join("\n"), /\$250k|Automated Compliance SLAs/);
  assert.equal(
    createHash("sha256").update(blocks.join("\n")).digest("hex"),
    "0ebaaf5212f56d2c8d35d1080ef2be27922e6caa518db4402c157c46822eead2",
  );
});

test("compliance CTA opens the homepage live escrow terminal and licensing routes to the self-serve waiver", () => {
  const links = [];
  const intakeActions = [];
  walk(renderPage(), (node) => {
    if (node.type === "a") links.push(node);
    if (node.type === CisoIntakeActions) intakeActions.push(node);
  });
  assert.equal(
    links.find((node) => text(node).trim() === "Access Live REST Escrow")
      ?.props.href,
    "/#live-escrow-terminal",
  );
  const href = links.find(
    (node) => node.props["data-testid"] === "link-contact-licensing",
  )?.props.href;
  assert.equal(href, "/#enterprise-licensing");
  assert.notEqual(href, cisoIntake.CISO_MAILTO_HREF);
  const contact = links.find((node) => node.props["data-testid"] === "link-contact-licensing");
  assert.equal(text(contact).trim(), "Buy a waiver at /#enterprise-licensing");
  assert.equal(contact.props.className, "cmp-mail");
  assert.doesNotMatch(text(renderPage()), /\[Contact licensing@bitcoinstratigraphy\.com for Enterprise Licensing\]/);
  assert.match(read("src/pages/compliance.css"), /\.cmp-page \.cmp-mail \{ color: #e8b04a;/);
  // The CISO worksheet stays available through the intake actions.
  const mailto = new URL(cisoIntake.CISO_MAILTO_HREF);
  assert.equal(mailto.searchParams.get("subject"), cisoIntake.CISO_INTAKE_SUBJECT);
  assert.equal(
    mailto.searchParams.get("body"),
    cisoIntake.cisoIntakeTemplate("\r\n"),
  );
  assert.deepEqual(
    intakeActions.map((node) => node.props.testIdPrefix),
    ["compliance"],
  );
});

test("compliance solution and enterprise exemption include the exact approved cryptographic upgrades", () => {
  const sections = {};
  walk(renderPage(), (node) => {
    if (node.type === "section") sections[node.props.id] = text(node).replace(/\s+/gu, " ").trim();
  });
  assert.ok(sections.solution.includes("NIP-98 Agent Identity Binding: Schnorr signatures authenticate the key signing an identity-bound HTTP request. Binding that identity into a Merkle receipt supports provenance review; it does not independently prove which software process executed a decision or satisfy every Article 12 requirement."));
  assert.ok(sections.licensing.includes("Cryptographic Tool Integrity: Clients can pin and verify the Ed25519-signed tool manifest to detect changed metadata. A valid signature is not a guarantee against every tool-poisoning or prompt-injection attack."));
  assert.ok(sections.licensing.includes("Stateless Horizontal Scaling: Upgraded to the stateless MCP 2026-07-28 transport, completely removing session bottlenecks for high-concurrency agent swarms."));
});

test("direct compliance HTML includes exact crawler metadata and author JSON-LD", () => {
  const plugin = enterpriseSeoPlugin();
  const html = plugin.transformIndexHtml.handler(read("index.html"), {
    path: "/compliance",
    originalUrl: "/compliance/?view=public",
  });
  assert.ok(html.includes(`<title>${metadata.COMPLIANCE_TITLE}</title>`));
  assert.ok(
    html.includes(
      `<meta name="description" content="${metadata.COMPLIANCE_DESCRIPTION}" />`,
    ),
  );
  assert.ok(
    html.includes(`<link rel="canonical" href="${metadata.COMPLIANCE_URL}" />`),
  );
  const article = JSON.parse(
    html.match(
      /<script id="compliance-article-jsonld" type="application\/ld\+json">([^<]+)<\/script>/,
    )[1],
  );
  assert.equal(article["@type"], "TechArticle");
  assert.equal(article.author.name, "Charles R. Strogish");
  assert.equal(article.url, metadata.COMPLIANCE_URL);
  assert.ok(html.includes('property="og:type" content="article"'));
});

test("dual funnels prerender exact SEO metadata and keep scanner and escrow identities separate", () => {
  const plugin = enterpriseSeoPlugin();
  const input = read("index.html");
  for (const [route, title, description] of [
    ["developers", "Developers: AI Agent Security SDKs &amp; APIs | Bitcoin Stratigraphy",
      "Integrate 4 live PyPI/npm SDKs, 20 MCP tools, and Base USDC x402 security guards with zero-redirect /.well-known/x402 and A2A agent-card discovery."],
    ["audit", "Article 12 Heuristic Prompt Risk Scan | Bitcoin Stratigraphy",
      "Run a paid keyword-based prompt risk review with a SHA-256 report hash. Results support evidence review, not legal certification, ZK proof, or Bitcoin timestamp."],
  ]) {
    for (const suffix of ["", "/"]) {
      const html = plugin.transformIndexHtml.handler(input, { path: `/${route}${suffix}` });
      assert.ok(html.includes(`<title>${title}</title>`));
      for (const key of ["description", "og:description", "twitter:description"])
        assert.ok(html.includes(`="${key}" content="${description}"`), `${route} ${key}`);
      assert.ok(html.includes(`rel="canonical" href="https://bitcoinstratigraphy.com/${route}/"`));
      assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
      assert.doesNotMatch(html, /id="escrow-application-jsonld"/);
    }
  }
});

test("agent SEO is additive and all dedicated pages emit initial HTML discovery", () => {
  const plugin = enterpriseSeoPlugin();
  const input = read("index.html");
  const home = plugin.transformIndexHtml.handler(input, { path: "/" });
  assert.equal(home.replace(
    /<script id="escrow-application-jsonld" type="application\/ld\+json">[^<]+<\/script>\n/,
    "",
  ).replace(
    /<script id="agent-discovery-jsonld" type="application\/ld\+json">[^<]+<\/script>\n/,
    "",
  ).replace(
    /<section id="agent-discovery-catalog"[\s\S]*?<\/section>\n/,
    "",
  ), input);
  const emitted = [];
  plugin.generateBundle.handler.call(
    {
      error(message) {
        throw new Error(message);
      },
      emitFile(asset) {
        emitted.push(asset);
      },
    },
    {},
    { "index.html": { type: "asset", source: input } },
  );
  assert.deepEqual(
    emitted.map((asset) => asset.fileName),
    ["developers/index.html", "audit/index.html", "sandbox/index.html", "grounding/index.html", "privacy/index.html", "ceremony/index.html", "security/index.html", "manifesto/index.html", "simulator/index.html", "standard/index.html", "enterprise/index.html",
      "whitepaper/index.html", "compliance/index.html"],
  );
  for (const asset of emitted) {
    const head = asset.source.split("</head>")[0];
    const structured = head.match(
      /<script id="agent-discovery-jsonld" type="application\/ld\+json">([^<]+)<\/script>/,
    );
    assert.ok(structured, `${asset.fileName} has agent JSON-LD in its initial head`);
    const graph = JSON.parse(structured[1])["@graph"];
    const software = graph.find((entry) => entry["@type"] === "SoftwareApplication");
    const product = graph.find((entry) => entry["@type"] === "Product");
    assert.equal(software.featureList.length, 20);
    if (asset.fileName === "security/index.html") {
      assert.equal(product, undefined);
    } else {
      assert.equal(product.name, "$500 Enterprise API Block");
      assert.equal(product.offers[0].price, "500.00");
      assert.equal(product.offers[0].availability, "https://schema.org/InStock");
    }
    for (const name of software.featureList) {
      assert.ok(asset.source.includes(`<dt>${name}</dt>`), `${asset.fileName}: ${name} is plain HTML`);
    }
    assert.ok(asset.source.includes("$500 USD"), `${asset.fileName}: fiat price is plain HTML`);
    assert.ok(asset.source.includes("250 sats/call"), `${asset.fileName}: MCP price is plain HTML`);
    assert.ok(
      asset.source.includes('<link rel="icon" type="image/png" href="/favicon.png" />'),
      `${asset.fileName} preserves the public PNG favicon`,
    );
    for (const token of [
      "gD8puclen7IOEc0MSQGVzV61VebIvL3fn1VRWLVc-BE",
      "gD8puclen7lOEc0MSQGVzV61VeblvL3fn1VRWLVc-BE",
      "5-KfH4O096Z1k7nLsVu8839zUzv8mz0ItthQIGYjC28",
    ]) {
      assert.ok(
        asset.source.includes(
          `<meta name="google-site-verification" content="${token}" />`,
        ),
        `${asset.fileName} preserves verification ${token}`,
      );
    }
  }
  for (const existing of emitted.filter((asset) =>
    ["enterprise/index.html", "whitepaper/index.html"].includes(asset.fileName))) {
    assert.ok(!existing.source.includes('id="compliance-article-jsonld"'));
  }
});
