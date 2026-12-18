// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";

const html = readFileSync(
  new URL(
    "../artifacts/bitcoin-stratigraphy-dashboard/public/static/verify.html",
    import.meta.url,
  ),
  "utf8",
);
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  (m) => m[1],
);

function loadBrowserHybridVerifier(cryptoImpl = webcrypto) {
  const sandbox = {
    crypto: cryptoImpl,
    TextEncoder,
    Uint8Array,
    atob,
    btoa,
    performance,
  };
  vm.createContext(sandbox);
  const pqcScripts = scripts.filter((s) => s.includes("HybridPqcVerifier"));
  assert.ok(pqcScripts.length >= 1, "verify.html must embed HybridPqcVerifier");
  // Execute only the verifier library script (the one that assigns globalThis.HybridPqcVerifier)
  const libScript = pqcScripts.find(
    (s) => !s.includes('document.getElementById("pqc-form")') && !s.includes('$("pqc-form")'),
  );
  assert.ok(libScript, "HybridPqcVerifier library bundle must exist");
  vm.runInContext(libScript, sandbox);
  return sandbox.HybridPqcVerifier;
}

const verifier = loadBrowserHybridVerifier();

function makeSignedHybridEnvelope({
  edKeys = generateKeyPairSync("ed25519"),
  pqcKeys = slh_dsa_sha2_128s.keygen(
    new Uint8Array(48).fill(0x42),
  ),
  artifactSha256 = "a".repeat(64),
  artifactType = "mcp_manifest",
} = {}) {
  const edSpkiDer = edKeys.publicKey.export({ type: "spki", format: "der" });
  const edRaw32 = edSpkiDer.subarray(edSpkiDer.length - 32);
  const classicalKid = createHash("sha256").update(edSpkiDer).digest("hex");

  const unsignedBody = {
    schema_version: "pqc-hybrid-attestation.v1",
    receipt_type: "pqc_hybrid_attestation",
    verdict: "ATTESTED_HYBRID_PQC",
    artifact_sha256: artifactSha256,
    artifact_type: artifactType,
    subject_id: "stdio://test/pqc-offline",
    metadata: { env: "test", version: 2, strict: true },
    issued_at: "2026-12-08T12:00:00.000Z",
    classical_alg: "Ed25519",
    classical_kid: classicalKid,
    classical_jwks_url: "https://bitcoinstratigraphy.com/.well-known/jwks.json",
    pqc_alg: "SLH-DSA-SHA2-128s",
    pqc_standard: "NIST-FIPS-205",
    pqc_kid: "bs-slh-dsa-sha2-128s-v1",
    pqc_jwks_url: "https://bitcoinstratigraphy.com/.well-known/jwks-pqc.json",
  };
  const canonicalBytes = Buffer.from(verifier.canonicalJson(unsignedBody), "utf8");
  const payloadSha256 = createHash("sha256").update(canonicalBytes).digest("hex");
  const signatureEd25519 = sign(null, canonicalBytes, edKeys.privateKey).toString(
    "base64url",
  );
  const signatureSlhDsa = Buffer.from(
    slh_dsa_sha2_128s.sign(canonicalBytes, pqcKeys.secretKey),
  ).toString("base64url");

  const receipt = {
    ...unsignedBody,
    payload_sha256: payloadSha256,
    signature_ed25519: signatureEd25519,
    signature_slh_dsa_sha2_128s: signatureSlhDsa,
  };
  return {
    envelope: {
      ok: true,
      receipt,
      verification: {
        hybrid_mode: "dual_must_verify",
        classical_alg: "Ed25519",
        pqc_alg: "SLH-DSA-SHA2-128s",
        pqc_signature_bytes: 7856,
        jwks_classical: "https://bitcoinstratigraphy.com/.well-known/jwks.json",
        jwks_pqc: "https://bitcoinstratigraphy.com/.well-known/jwks-pqc.json",
      },
    },
    receipt,
    edPem: edKeys.publicKey.export({ type: "spki", format: "pem" }).toString(),
    edHex: Buffer.from(edRaw32).toString("hex"),
    edB64Url: Buffer.from(edRaw32).toString("base64url"),
    edJwk: JSON.stringify({
      kty: "OKP",
      crv: "Ed25519",
      x: Buffer.from(edRaw32).toString("base64url"),
    }),
    pqcB64Url: Buffer.from(pqcKeys.publicKey).toString("base64url"),
    pqcHex: Buffer.from(pqcKeys.publicKey).toString("hex"),
    pqcJwk: JSON.stringify({
      kty: "AKP",
      alg: "SLH-DSA-SHA2-128s",
      pub: Buffer.from(pqcKeys.publicKey).toString("base64url"),
    }),
  };
}

function flipOneBitBase64Url(b64url) {
  const buf = Buffer.from(b64url, "base64url");
  buf[0] ^= 0x01;
  return buf.toString("base64url");
}

const fixture = makeSignedHybridEnvelope();

test("verify.html embeds air-gapped Hybrid PQC panel with zero external CDN or network calls", () => {
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /<meta name="robots" content="index, follow">/);
  assert.doesNotMatch(html, /<meta\b[^>]*name="robots"[^>]*noindex/i);
  assert.match(
    html,
    /<link rel="canonical" href="https:\/\/bitcoinstratigraphy\.com\/static\/verify\.html">/,
  );
  assert.ok(
    html.includes(
      "<title>Public MCP Manifest, A2A &amp; Post-Quantum Receipt Inspector | Bitcoin Stratigraphy</title>",
    ),
    "verify.html must carry the exact SEO title",
  );
  assert.ok(
    html.includes(
      `<meta name="description" content="100% offline, zero-SSRF browser inspector (connect-src 'none') for MCP invisible Unicode smuggling, A2A a2a-x402 cards, Ed25519 + NIST FIPS 205 receipts, bs.mandate.v1 &amp; 21% covenants.">`,
    ),
    "verify.html must carry the exact SEO meta description",
  );
  for (const href of [
    "https://bitcoinstratigraphy.com/",
    "https://bitcoinstratigraphy.com/blog/",
    "https://bitcoinstratigraphy.com/.well-known/jwks.json",
    "https://bitcoinstratigraphy.com/.well-known/jwks-pqc.json",
  ]) {
    assert.ok(
      html.includes(`href="${href}" rel="noopener noreferrer"`),
      `missing offline-safe absolute nav link for ${href}`,
    );
  }
  assert.doesNotMatch(
    html,
    /<script[^>]+src=|<link[^>]+rel=["']stylesheet["']|<link(?![^>]*\brel=["']canonical["'])[^>]+href=["']https?:|<img[^>]+src=["']https?:|<a[^>]+ping=|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage/i,
  );
  for (const id of [
    "pqc-verifier",
    "pqc-form",
    "pqc-receipt",
    "pqc-ed25519-key",
    "pqc-slh-key",
    "pqc-verify-btn",
    "pqc-prefill-prod-btn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `missing UI element #${id}`);
  }
  assert.equal(verifier.PRODUCTION_PQC_KID, "bs-slh-dsa-sha2-128s-v1");
  assert.equal(
    verifier.PRODUCTION_PQC_PUB,
    "7M2MFzRdueYuybZFe39vMtdcePYW49mQz089vQTPmSo",
  );
  assert.doesNotMatch(
    html.slice(html.indexOf("PQC_HYBRID_VERIFIER_PANEL_START")),
    /hallucinat/i,
    "PQC verifier copy must contain zero occurrences of banned wording",
  );
});

test("browser HybridPqcVerifier verifies both full envelope and inner receipt across all key formats", async () => {
  const edFormats = [fixture.edHex, fixture.edB64Url, fixture.edPem, fixture.edJwk];
  const pqcFormats = [fixture.pqcB64Url, fixture.pqcHex, fixture.pqcJwk];

  for (const edKey of edFormats) {
    const res = await verifier.verifyHybridPqcReceipt({
      receiptInput: JSON.stringify(fixture.envelope),
      ed25519PublicKey: edKey,
      pqcPublicKey: fixture.pqcB64Url,
    });
    assert.equal(res.verified, true);
    assert.equal(res.verdict, "HYBRID DUAL-SIGNATURE VERIFIED");
    assert.deepEqual({ ...res.checks }, {
      payloadHash: true,
      ed25519: true,
      slhDsa: true,
    });
    assert.equal(res.signatureBytes, 7856);
    assert.equal(res.artifactSha256, fixture.receipt.artifact_sha256);
    assert.equal(res.artifactType, "mcp_manifest");
    assert.ok(res.latencyMs >= 0);
  }

  for (const pqcKey of pqcFormats) {
    const res = await verifier.verifyHybridPqcReceipt({
      receiptInput: JSON.stringify(fixture.receipt),
      ed25519PublicKey: fixture.edB64Url,
      pqcPublicKey: pqcKey,
    });
    assert.equal(res.verified, true);
    assert.equal(res.verdict, "HYBRID DUAL-SIGNATURE VERIFIED");
  }
});

test("strict dual_must_verify rejects 1-bit tamper in artifact_sha256, Ed25519 sig, SLH-DSA sig, or wrong pinned keys", async () => {
  // 1. 1-bit tamper in artifact_sha256
  const tamperedArtifact = structuredClone(fixture.receipt);
  tamperedArtifact.artifact_sha256 = "b" + tamperedArtifact.artifact_sha256.slice(1);
  const r1 = await verifier.verifyHybridPqcReceipt({
    receiptInput: JSON.stringify(tamperedArtifact),
    ed25519PublicKey: fixture.edB64Url,
    pqcPublicKey: fixture.pqcB64Url,
  });
  assert.equal(r1.verified, false);
  assert.equal(r1.verdict, "VERIFICATION FAILED — FAIL-CLOSED");
  assert.equal(r1.checks.payloadHash, false);
  assert.equal(r1.checks.ed25519, false);
  assert.equal(r1.checks.slhDsa, false);

  // 2. 1-bit tamper in Ed25519 signature (SLH-DSA still valid -> must still fail closed!)
  const tamperedEd = structuredClone(fixture.receipt);
  tamperedEd.signature_ed25519 = flipOneBitBase64Url(tamperedEd.signature_ed25519);
  const r2 = await verifier.verifyHybridPqcReceipt({
    receiptInput: JSON.stringify(tamperedEd),
    ed25519PublicKey: fixture.edB64Url,
    pqcPublicKey: fixture.pqcB64Url,
  });
  assert.equal(r2.verified, false);
  assert.equal(r2.checks.payloadHash, true);
  assert.equal(r2.checks.ed25519, false);
  assert.equal(r2.checks.slhDsa, true);

  // 3. 1-bit tamper in SLH-DSA signature (Ed25519 still valid -> must still fail closed!)
  const tamperedPqc = structuredClone(fixture.receipt);
  tamperedPqc.signature_slh_dsa_sha2_128s = flipOneBitBase64Url(
    tamperedPqc.signature_slh_dsa_sha2_128s,
  );
  const r3 = await verifier.verifyHybridPqcReceipt({
    receiptInput: JSON.stringify(tamperedPqc),
    ed25519PublicKey: fixture.edB64Url,
    pqcPublicKey: fixture.pqcB64Url,
  });
  assert.equal(r3.verified, false);
  assert.equal(r3.checks.payloadHash, true);
  assert.equal(r3.checks.ed25519, true);
  assert.equal(r3.checks.slhDsa, false);

  // 4. Wrong pinned Ed25519 key
  const wrongEd = generateKeyPairSync("ed25519")
    .publicKey.export({ type: "spki", format: "pem" })
    .toString();
  const r4 = await verifier.verifyHybridPqcReceipt({
    receiptInput: JSON.stringify(fixture.envelope),
    ed25519PublicKey: wrongEd,
    pqcPublicKey: fixture.pqcB64Url,
  });
  assert.equal(r4.verified, false);
  assert.equal(r4.checks.ed25519, false);
  assert.equal(r4.checks.slhDsa, true);

  // 5. Wrong pinned SLH-DSA key
  const wrongPqc = slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(0x99));
  const r5 = await verifier.verifyHybridPqcReceipt({
    receiptInput: JSON.stringify(fixture.envelope),
    ed25519PublicKey: fixture.edB64Url,
    pqcPublicKey: Buffer.from(wrongPqc.publicKey).toString("base64url"),
  });
  assert.equal(r5.verified, false);
  assert.equal(r5.checks.ed25519, true);
  assert.equal(r5.checks.slhDsa, false);

  // 6. Missing pinned keys reject explicitly
  await assert.rejects(
    () =>
      verifier.verifyHybridPqcReceipt({
        receiptInput: JSON.stringify(fixture.envelope),
        ed25519PublicKey: "",
        pqcPublicKey: fixture.pqcB64Url,
      }),
    /Pinned Ed25519 public key is required/,
  );
});
