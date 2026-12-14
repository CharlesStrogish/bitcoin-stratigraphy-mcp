import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const dashboardRoot = path.join(root, "artifacts/bitcoin-stratigraphy-dashboard");
const dashboardDist = path.join(dashboardRoot, "dist/public");

test("/static/verify.html resolves mobile button overlap with responsive stacking, gap:12px, height:auto, and preserves connect-src 'none'", () => {
  const html = readFileSync(
    path.join(dashboardRoot, "public/static/verify.html"),
    "utf8",
  );

  // Air-gapped CSP invariant preserved
  assert.ok(html.includes("connect-src 'none'"));
  assert.doesNotMatch(
    html,
    /<script[^>]+src=|<link[^>]+rel=["']stylesheet["']|\bfetch\s*\(/i,
  );

  // Zero fixed height:38px on button; uses auto height, min-height:44px, padding, line-height, wrapping
  assert.doesNotMatch(html, /button\{[^}]*\bheight:\s*38px\b/);
  assert.match(
    html,
    /button\{[^}]*height:auto;[^}]*min-height:44px;[^}]*padding:10px 14px;[^}]*white-space:normal;[^}]*overflow-wrap:anywhere/,
  );

  // .actions uses explicit gap:12px and align-items:stretch, and stacks cleanly to 1fr below 640px
  assert.match(
    html,
    /\.actions\{[^}]*gap:12px;[^}]*align-items:stretch/,
  );
  assert.match(
    html,
    /@media \(max-width:640px\)\{\.actions\{display:grid;grid-template-columns:1fr;gap:12px;align-items:stretch\}/,
  );

  // Every major verifier button row uses .actions (including #pqc-verifier)
  const pqcSection = html.slice(html.indexOf('id="pqc-verifier"'));
  assert.ok(pqcSection.includes('<div class="actions">'));
  assert.ok(pqcSection.includes('id="pqc-verify-btn"'));
  assert.ok(pqcSection.includes('id="pqc-prefill-prod-btn"'));
  assert.ok(pqcSection.includes('id="pqc-clear-btn"'));

  // Inline offline-safe Copy button wiring for read-only output key/hash fields
  assert.ok(html.includes('btn.type = "button"'));
  assert.ok(html.includes('btn.setAttribute("aria-live", "polite")'));
  assert.ok(html.includes("navigator.clipboard.writeText"));
  assert.ok(html.includes('document.execCommand("copy")'));
  for (const id of ["o-key", "o-agent", "o-root", "o-escrow", "proto-o-key", "pqc-out-sha"]) {
    assert.ok(html.includes(`"${id}"`), `expected copy button target ${id}`);
  }
});

test("Blog Post L11 rendered HTML wraps every code block with accessible one-click Copy buttons and untouched payloads", () => {
  const l11Html = readFileSync(
    path.join(
      dashboardDist,
      "blog/post-quantum-ai-agent-receipts-fips-205-shrincs-x402/index.html",
    ),
    "utf8",
  );
  const preCount = (l11Html.match(/<pre\b/gi) ?? []).length;
  assert.ok(preCount >= 3, `expected >= 3 code blocks in L11, got ${preCount}`);
  assert.equal(
    (l11Html.match(/class="bs-code-block"/g) ?? []).length,
    preCount,
  );
  assert.equal(
    (l11Html.match(/data-bs-copy\b/g) ?? []).length,
    preCount,
  );
  assert.ok(l11Html.includes('aria-label="Copy code to clipboard"'));
  assert.ok(l11Html.includes('aria-live="polite"'));
  assert.ok(l11Html.includes("blog-code-blocks.js"));
  assert.doesNotMatch(l11Html, /<code[^>]*>Copy\b/);
});

test("/docs and /security include accessible Copy buttons for code blocks and SHA-256 hash boxes without altering historical hashes", () => {
  const docsHtml = readFileSync(
    path.join(root, "artifacts/api-server/src/public/docs/index.html"),
    "utf8",
  );
  const portalCss = readFileSync(
    path.join(root, "artifacts/api-server/src/public/docs/portal.css"),
    "utf8",
  );
  assert.ok(docsHtml.includes("data-bs-copy"));
  assert.ok(docsHtml.includes("data-copy-text="));
  assert.match(portalCss, /\.btn\s*\{[^}]*height:\s*auto;[^}]*min-height:\s*38px/);

  const secHtml = readFileSync(
    path.join(dashboardDist, "security/index.html"),
    "utf8",
  );
  const regressionMeta = JSON.parse(
    readFileSync(
      path.join(dashboardRoot, "src/lib/security-regression-artifact.json"),
      "utf8",
    ),
  );
  const auditMeta = JSON.parse(
    readFileSync(
      path.join(dashboardRoot, "src/lib/security-audit-artifact.json"),
      "utf8",
    ),
  );

  // Every standalone hash/commit box on /security has a Copy button bound to the exact pure hash
  assert.ok(
    secHtml.includes(`data-bs-copy-value="${regressionMeta.baselineCommit}"`),
    "expected Copy button for baseline commit SHA on /security",
  );
  assert.ok(
    secHtml.includes(`data-bs-copy-value="${regressionMeta.sha256}"`),
    "expected Copy button for regression artifact SHA-256 on /security",
  );
  assert.ok(
    secHtml.includes(`data-bs-copy-value="${auditMeta.sha256}"`),
    "expected Copy button for historical audit SHA-256 on /security",
  );
  // Ensure the pure <code> elements contain ONLY the hash (never "Copy" or "Copied")
  assert.ok(
    secHtml.includes(`data-testid="text-audit-sha256">${auditMeta.sha256}</code>`),
  );
  assert.ok(
    secHtml.includes(`data-testid="text-regression-baseline">${regressionMeta.baselineCommit}</code>`),
  );
});
