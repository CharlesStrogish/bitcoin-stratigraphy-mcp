import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const dashboardDist = path.join(
  root,
  "artifacts/bitcoin-stratigraphy-dashboard/dist/public",
);

function assertAllPreWrapped(html, label) {
  assert.doesNotMatch(
    html,
    /\bonclick\s*=/i,
    `${label}: must not contain inline onclick handlers`,
  );
  const preMatches = [...html.matchAll(/<pre\b[^>]*>/gi)];
  assert.ok(preMatches.length > 0, `${label}: expected at least one <pre> block`);
  const wrapperMatches = [...html.matchAll(/class="[^"]*\bbs-code-block\b[^"]*"/gi)];
  assert.equal(
    wrapperMatches.length,
    preMatches.length,
    `${label}: every <pre> block (${preMatches.length}) must be wrapped in .bs-code-block (${wrapperMatches.length})`,
  );
  const copyMatches = [...html.matchAll(/data-bs-copy\b/gi)];
  assert.equal(
    copyMatches.length,
    preMatches.length,
    `${label}: every .bs-code-block must have a dedicated Copy button`,
  );
  const wrapMatches = [...html.matchAll(/data-bs-wrap\b/gi)];
  assert.equal(
    wrapMatches.length,
    preMatches.length,
    `${label}: every .bs-code-block must have a Wrap/Scroll toggle button`,
  );
}

test("homepage renders the 7-route PayAPI Market listing and 20-Tool Capacity link", () => {
  const appSource = readFileSync(
    path.join(root, "artifacts/bitcoin-stratigraphy-dashboard/src/App.tsx"),
    "utf8",
  );
  assert.ok(
    appSource.includes("PayAPI Market listing · 7 paid x402 V2 routes ($0.005–$0.018 Base USDC)"),
    "App.tsx must display the 7-route PayAPI Market listing",
  );
  assert.ok(
    appSource.includes("20-Tool Capacity"),
    "App.tsx must display 20-Tool Capacity",
  );
  assert.ok(
    !appSource.includes("3/3 x402 Settlement-Verified"),
    "App.tsx must not retain stale 3/3 PayAPI badge",
  );
  assert.ok(!appSource.includes("4/4 x402"), "App.tsx must not retain the stale 4/4 badge");
  assert.ok(
    !appSource.includes("19-Tool Capacity"),
    "App.tsx must not retain stale 19-Tool Capacity label",
  );
});

test("every rendered blog post wraps all <pre> blocks in .bs-code-block with CSP-compliant script and zero onclick", () => {
  const blogDir = path.join(dashboardDist, "blog");
  const slugs = readdirSync(blogDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  assert.ok(slugs.length >= 9, "expected all 9 published blog posts in dist/public/blog");
  let checkedPostsWithCode = 0;
  for (const slug of slugs) {
    const html = readFileSync(path.join(blogDir, slug, "index.html"), "utf8");
    if (/<pre\b/i.test(html)) {
      assert.ok(
        html.includes("blog-code-blocks.js"),
        `${slug}: must include external CSP-compliant blog-code-blocks.js`,
      );
      checkedPostsWithCode += 1;
      assertAllPreWrapped(html, `blog/${slug}`);
    }
  }
  assert.ok(
    checkedPostsWithCode >= 7,
    `expected at least 7 blog posts with code blocks, checked ${checkedPostsWithCode}`,
  );
});

test("static docs and cookbooks wrap every <pre> block in .bs-code-block with zero inline onclick", () => {
  for (const rel of [
    "artifacts/api-server/src/public/docs/index.html",
    "artifacts/api-server/src/public/cookbooks/index.html",
  ]) {
    const html = readFileSync(path.join(root, rel), "utf8");
    assertAllPreWrapped(html, rel);
  }
});

test("prerendered dashboard pages wrap every <pre> block in .bs-code-block with zero inline onclick", () => {
  for (const route of ["developers", "grounding", "manifesto", "ceremony"]) {
    const html = readFileSync(path.join(dashboardDist, route, "index.html"), "utf8");
    assertAllPreWrapped(html, `dist/public/${route}/index.html`);
  }
  const whitepaperSource = readFileSync(
    path.join(root, "artifacts/bitcoin-stratigraphy-dashboard/src/pages/whitepaper-content.tsx"),
    "utf8",
  );
  assert.doesNotMatch(whitepaperSource, /<pre\b/i, "whitepaper-content.tsx must use <CodeBlock>, not raw <pre>");
  assert.ok(whitepaperSource.includes("<CodeBlock"), "whitepaper-content.tsx must render <CodeBlock>");
});
