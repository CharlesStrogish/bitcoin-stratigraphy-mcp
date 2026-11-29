// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const load = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("notary testbench preserves every locked public copy element verbatim", () => {
  const copy = load("src/lib/sandbox-seo.ts").replace(/\\u2014/g, "—");
  for (const text of [
    "30-Second Zero-Wallet Notary Sandbox",
    "Generate a real Ed25519-signed evaluation receipt and RFC 6962 Merkle inclusion proof in your browser—no Lightning wallet, signup, or credit card required. Download the bundle and verify it completely offline.",
    "Mint Verifiable Demo Receipt",
    "SANDBOX EVALUATION RECEIPT — Cryptographically signed for offline verifier testing only. Not anchored to Bitcoin L1 via OpenTimestamps. Upgrade to L402 proof.notarize for production audit trails.",
    "Download Receipt JSON",
    "Copy Receipt JSON",
    "Open Offline Verifier (/static/verify.html)",
    "Ready for Bitcoin L1 OpenTimestamps Anchoring?",
    "Developer Docs (/docs)",
    "Scanner Packs & Cold-Storage AGPLv3 Waivers (/#enterprise-licensing)",
    "bitcoin-stratigraphy-sandbox-receipt.json",
  ]) assert.ok(copy.includes(text), text);
});

test("notary route has exact canonical/sitemap and dedicated production rewrites before SPA fallback", () => {
  assert.match(load("src/App.tsx"), /path="\/sandbox" component=\{SandboxPage\}/);
  assert.match(load("public/sitemap.xml"), /<loc>https:\/\/bitcoinstratigraphy\.com\/sandbox<\/loc>/);
  const config = load(".replit-artifact/artifact.toml");
  for (const route of ["/sandbox", "/sandbox/"]) {
    const start = config.indexOf(`from = "${route}"`);
    assert.ok(start >= 0 && start < config.indexOf('from = "/*"'));
    assert.match(config.slice(start, start + 80), /to = "\/sandbox\/index.html"/);
  }
  assert.match(load("enterprise-seo-plugin.ts"), /path: "sandbox"/);
  assert.match(load("src/components/public-route-head.tsx"), /path === "\/sandbox" \? SANDBOX_URL/);
  assert.match(load("src/components/funnel-navigation.tsx"), /sandbox/);
});

test("testbench uses real generated minting, UTF-8 bounds, receipt download and offline verification", () => {
  const page = load("src/pages/sandbox.tsx");
  for (const token of [
    "useMintSandboxNotaryReceipt", "mint.mutateAsync", "encoder.encode(payload).length",
    "verifier.verify(minted.receipt)", "outcome.signature === true", "outcome.merkle === true",
    "result.receipt", "new Blob", "a.download = SANDBOX_FILENAME",
    "navigator.clipboard.writeText", "id !== generation.current",
    'e?.status === 429', 'get?.("Retry-After")',
  ]) assert.ok(page.includes(token), token);
  assert.doesNotMatch(page, /fetch\(["']https?:\/\/|localhost/);
});

test("offline sandbox mode is self-contained, visibly evaluation-only and leaves production verification available", () => {
  const html = load("public/static/verify.html");
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /id="sandbox-file" type="file"/);
  assert.match(html, /sandbox_demo \/ evaluation_only/);
  assert.match(html, /globalThis\.Article12Verifier/);
  assert.match(html, /globalThis\.StratigraphyProtocolVerifier/);
  assert.match(html, /globalThis\.AgplWaiverVerifier/);
  assert.match(html, /No Bitcoin anchoring, authenticated agent identity or commercial license/);
});
