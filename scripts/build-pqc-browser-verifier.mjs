#!/usr/bin/env node
// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
// Bundles the air-gapped NIST FIPS 205 SLH-DSA-SHA2-128s + Ed25519 hybrid
// verifier into artifacts/bitcoin-stratigraphy-dashboard/public/static/verify.html.

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const esbuild = require("../artifacts/api-server/node_modules/esbuild");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const entryPath = path.join(__dirname, "pqc-browser-verifier-entry.mjs");
const verifyHtmlPath = path.join(
  repoRoot,
  "artifacts/bitcoin-stratigraphy-dashboard/public/static/verify.html",
);

const bundled = esbuild.buildSync({
  entryPoints: [entryPath],
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  write: false,
});

const bundleCode = bundled.outputFiles[0].text.trim();

// Strict air-gap invariant check before embedding into verify.html.
const forbidden =
  /<script[^>]+src=|<link[^>]+href=["']https?:|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|<\/script/i;
if (forbidden.test(bundleCode)) {
  throw new Error("Bundled PQC verifier matched a forbidden network/storage/script token");
}

const PQC_PANEL_MARKUP = `<!-- PQC_HYBRID_VERIFIER_PANEL_START -->
<section class="panel proto" id="pqc-verifier" aria-labelledby="pqc-heading">
 <div class="ph"><h2 id="pqc-heading">Hybrid Post-Quantum Receipt (Ed25519 + FIPS 205 SLH-DSA-SHA2-128s)</h2><span class="kicker">dual_must_verify · offline</span></div>
 <form class="pb" id="pqc-form" novalidate>
  <p class="notice">100% air-gapped verification of dual-signed Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s receipts from <code>POST /api/v1/guard/pqc/attest</code> or MCP <code>proof.attest_pqc</code>. Both classical and post-quantum signatures must verify against your explicitly pinned public keys. Keys embedded inside a receipt are never trusted.</p>
  <div class="field" style="margin-top:12px">
   <label for="pqc-receipt">Hybrid PQC receipt JSON <small>full response envelope or inner receipt object</small></label>
   <textarea id="pqc-receipt" rows="7" spellcheck="false" autocomplete="off" required placeholder='{"ok":true,"receipt":{"schema_version":"pqc-hybrid-attestation.v1",...}}'></textarea>
  </div>
  <div class="row">
   <div class="field">
    <label for="pqc-ed25519-key">Pinned Classical Ed25519 Public Key <small>hex, base64url JWK x, SPKI PEM, or OKP JWK</small></label>
    <textarea id="pqc-ed25519-key" rows="3" spellcheck="false" autocomplete="off" required placeholder="Paste Ed25519 public key from /.well-known/jwks.json"></textarea>
   </div>
   <div class="field">
    <label for="pqc-slh-key">Pinned FIPS 205 SLH-DSA-SHA2-128s Public Key <small>32-byte AKP pub (base64url, hex, or AKP JWK)</small></label>
    <textarea id="pqc-slh-key" rows="3" spellcheck="false" autocomplete="off" required placeholder="Paste 32-byte pub from /.well-known/jwks-pqc.json"></textarea>
    <p class="hint">Always verify pinned keys out-of-band against <code>/.well-known/jwks.json</code> and <code>/.well-known/jwks-pqc.json</code> before trusting.</p>
   </div>
  </div>
  <div class="actions">
   <button class="primary" id="pqc-verify-btn" type="submit">Verify Hybrid PQC Receipt</button>
   <button class="ghost" id="pqc-prefill-prod-btn" type="button">Pre-fill Production PQC Key (bs-slh-dsa-sha2-128s-v1)</button>
   <button class="ghost" id="pqc-clear-btn" type="button">Clear</button>
  </div>
  <div id="pqc-status" class="status" role="status" aria-live="polite"><strong id="pqc-status-title"></strong><span id="pqc-status-msg"></span></div>
  <div id="pqc-details" hidden style="margin-top:14px">
   <ul class="checks" id="pqc-checks">
    <li data-k="payloadHash" data-s="idle"><span class="dot"></span><span>RFC 8785 Payload Hash</span><span class="chk-k">Pending</span></li>
    <li data-k="ed25519" data-s="idle"><span class="dot"></span><span>Ed25519 Classical</span><span class="chk-k">Pending</span></li>
    <li data-k="slhDsa" data-s="idle"><span class="dot"></span><span>FIPS 205 SLH-DSA-SHA2-128s</span><span class="chk-k">Pending</span></li>
   </ul>
   <dl>
    <div><dt>Artifact SHA-256</dt><dd id="pqc-out-sha" class="empty">—</dd></div>
    <div><dt>Artifact Type</dt><dd id="pqc-out-type" class="empty">—</dd></div>
    <div><dt>PQC Signature Length</dt><dd id="pqc-out-siglen" class="empty">—</dd></div>
    <div><dt>Local Verification Latency</dt><dd id="pqc-out-latency" class="empty">—</dd></div>
   </dl>
  </div>
 </form>
</section>
<!-- PQC_HYBRID_VERIFIER_PANEL_END -->`;

const PQC_UI_SCRIPT = `(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const form = $("pqc-form");
  if (!form || !globalThis.HybridPqcVerifier) return;
  const H = globalThis.HybridPqcVerifier;
  const rc = $("pqc-receipt"), ed = $("pqc-ed25519-key"), slh = $("pqc-slh-key");
  const statusEl = $("pqc-status"), titleEl = $("pqc-status-title"), msgEl = $("pqc-status-msg");
  const detailsEl = $("pqc-details"), btn = $("pqc-verify-btn");
  function setStatus(kind, title, msg) {
    statusEl.className = "status";
    if (!kind) { titleEl.textContent = ""; msgEl.textContent = ""; return; }
    statusEl.classList.add("show", kind);
    titleEl.textContent = title;
    msgEl.textContent = msg;
  }
  function setCheck(key, pass) {
    const li = document.querySelector('#pqc-checks li[data-k="' + key + '"]');
    if (!li) return;
    li.dataset.s = pass ? "pass" : "fail";
    li.lastElementChild.textContent = pass ? "PASS" : "FAIL";
  }
  function reset() {
    setStatus(null);
    detailsEl.hidden = true;
    document.querySelectorAll("#pqc-checks li").forEach(li => {
      li.dataset.s = "idle";
      li.lastElementChild.textContent = "Pending";
    });
  }
  $("pqc-prefill-prod-btn").addEventListener("click", () => {
    slh.value = H.PRODUCTION_PQC_PUB;
    setStatus("busy", "PRODUCTION PQC KEY PRE-FILLED", "Pre-filled kid " + H.PRODUCTION_PQC_KID + " (" + H.PRODUCTION_PQC_PUB + "). Verify out-of-band against /.well-known/jwks-pqc.json and supply your pinned Ed25519 key.");
  });
  $("pqc-clear-btn").addEventListener("click", () => {
    rc.value = ""; ed.value = ""; slh.value = ""; reset(); rc.focus();
  });
  [rc, ed, slh].forEach(el => el.addEventListener("input", reset));
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    reset();
    btn.disabled = true;
    try {
      const r = await H.verifyHybridPqcReceipt({
        receiptInput: rc.value,
        ed25519PublicKey: ed.value,
        pqcPublicKey: slh.value,
      });
      detailsEl.hidden = false;
      setCheck("payloadHash", r.checks.payloadHash);
      setCheck("ed25519", r.checks.ed25519);
      setCheck("slhDsa", r.checks.slhDsa);
      $("pqc-out-sha").textContent = r.artifactSha256 || "—";
      $("pqc-out-type").textContent = r.artifactType || "—";
      $("pqc-out-siglen").textContent = r.signatureBytes ? (r.signatureBytes.toLocaleString("en-US") + " bytes") : "—";
      $("pqc-out-latency").textContent = r.latencyMs + " ms (100% client-side)";
      ["pqc-out-sha", "pqc-out-type", "pqc-out-siglen", "pqc-out-latency"].forEach(id => $(id).classList.remove("empty"));
      if (r.verified) {
        setStatus("ok", "HYBRID DUAL-SIGNATURE VERIFIED", "Both Ed25519 classical and NIST FIPS 205 SLH-DSA-SHA2-128s signatures verified over the exact RFC 8785 canonical payload in " + r.latencyMs + " ms.");
      } else {
        setStatus("bad", "VERIFICATION FAILED — FAIL-CLOSED", r.errors.join("; ") || "One or more hybrid verification layers failed.");
      }
    } catch (err) {
      setStatus("bad", "VERIFICATION FAILED — FAIL-CLOSED", err instanceof Error ? err.message : String(err));
    } finally {
      btn.disabled = false;
    }
  });
})();`;

const PQC_SCRIPTS_BLOCK = `<!-- PQC_HYBRID_VERIFIER_SCRIPTS_START -->
<script>
${bundleCode}
</script>
<script>
${PQC_UI_SCRIPT}
</script>
<!-- PQC_HYBRID_VERIFIER_SCRIPTS_END -->`;

let html = readFileSync(verifyHtmlPath, "utf8");

// Replace or insert panel right before <footer>
const panelRe =
  /<!-- PQC_HYBRID_VERIFIER_PANEL_START -->[\s\S]*?<!-- PQC_HYBRID_VERIFIER_PANEL_END -->/;
if (panelRe.test(html)) {
  html = html.replace(panelRe, () => PQC_PANEL_MARKUP);
} else {
  const footerIdx = html.indexOf("<footer>");
  if (footerIdx === -1) throw new Error("Could not locate <footer> in verify.html");
  html = html.slice(0, footerIdx) + PQC_PANEL_MARKUP + "\n" + html.slice(footerIdx);
}

// Replace or insert scripts right before </body>
const scriptsRe =
  /<!-- PQC_HYBRID_VERIFIER_SCRIPTS_START -->[\s\S]*?<!-- PQC_HYBRID_VERIFIER_SCRIPTS_END -->/;
if (scriptsRe.test(html)) {
  html = html.replace(scriptsRe, () => PQC_SCRIPTS_BLOCK);
} else {
  const bodyCloseIdx = html.lastIndexOf("</body>");
  if (bodyCloseIdx === -1) throw new Error("Could not locate </body> in verify.html");
  html = html.slice(0, bodyCloseIdx) + PQC_SCRIPTS_BLOCK + "\n" + html.slice(bodyCloseIdx);
}

writeFileSync(verifyHtmlPath, html, "utf8");
console.log(
  `Updated ${path.relative(repoRoot, verifyHtmlPath)} (${Buffer.byteLength(html, "utf8")} bytes; PQC verifier bundle: ${Buffer.byteLength(bundleCode, "utf8")} bytes)`,
);
