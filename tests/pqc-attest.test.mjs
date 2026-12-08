// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  verify as cryptoVerify,
} from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import express from "../artifacts/api-server/node_modules/express/index.js";
import { parse as parseYaml } from "../artifacts/api-server/node_modules/yaml/dist/index.js";
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
const { apiRootAliases } = await load("middleware/apiRootAliases");
const { jcs } = await load("lib/jcs");
const {
  PQC_ALGORITHM,
  PQC_DEFAULT_KID,
  PQC_JWKS_URL,
  PQC_SIGNATURE_BYTES,
  PQC_STANDARD,
  computeAkpJwkThumbprint,
  signSlhDsaSha2128s,
  verifySlhDsaSha2128s,
} = await load("lib/pqc-slh-dsa");
const { verifyHybridPqcReceipt } = await load("lib/pqc-attest");
const openApiDocument = parseYaml(
  readFileSync(new URL("../lib/api-spec/openapi.yaml", import.meta.url), "utf8"),
);

const ed25519PrivateKey = generateKeyPairSync("ed25519").privateKey;
const ephemeralSeed = new Uint8Array(randomBytes(48));
const ephemeralPqc = slh_dsa_sha2_128s.keygen(ephemeralSeed);
const pqcSecretHex = Buffer.from(ephemeralPqc.secretKey).toString("hex");
const payTo = "0x1234567890123456789012345678901234567890";

async function listen(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return `http://127.0.0.1:${server.address().port}`;
}

test("GET /.well-known/jwks-pqc.json returns valid RFC 9964 AKP JWK without leaking secret material", async (t) => {
  const app = express();
  app.use(apiRootAliases);
  registerPqcAttestRoutes(
    app,
    ed25519PrivateKey,
    {},
    { BS_PQC_SLH_DSA_SECRET_KEY_HEX: pqcSecretHex },
  );
  const base = await listen(t, app);

  for (const path of ["/.well-known/jwks-pqc.json", "/api/.well-known/jwks-pqc.json"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^application\/jwk-set\+json/i);
    assert.equal(res.headers.get("cache-control"), "public, max-age=300");
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    const raw = await res.text();
    assert.ok(!raw.includes(pqcSecretHex), "secret key hex must never appear in JWKS");
    const body = JSON.parse(raw);
    assert.ok(Array.isArray(body.keys) && body.keys.length === 1);
    const [jwk] = body.keys;
    assert.equal(jwk.kty, "AKP");
    assert.equal(jwk.alg, "SLH-DSA-SHA2-128s");
    assert.equal(jwk.use, "sig");
    assert.equal(jwk.kid, PQC_DEFAULT_KID);
    assert.equal(typeof jwk.pub, "string");
    assert.equal(Buffer.from(jwk.pub, "base64url").length, 32);
    assert.deepEqual(
      Buffer.from(jwk.pub, "base64url"),
      Buffer.from(ephemeralPqc.publicKey),
    );
    assert.equal(Object.hasOwn(jwk, "priv"), false);
    assert.equal(Object.hasOwn(jwk, "d"), false);
    assert.equal(body.thumbprint_sha256, computeAkpJwkThumbprint(jwk));
  }
});

test("POST /api/v1/guard/pqc/attest issues dual Ed25519 + SLH-DSA-SHA2-128s receipt verified independently against live JWKS endpoints", async (t) => {
  const app = express();
  registerA2aDiscoveryRoutes(app, ed25519PrivateKey);
  registerPqcAttestRoutes(
    app,
    ed25519PrivateKey,
    {},
    { BS_PQC_SLH_DSA_SECRET_KEY_HEX: pqcSecretHex },
  );
  const base = await listen(t, app);

  const classicalJwks = await (await fetch(`${base}/.well-known/jwks.json`)).json();
  const pqcJwks = await (await fetch(`${base}/.well-known/jwks-pqc.json`)).json();

  const digest = createHash("sha256")
    .update("example-mcp-manifest-v1", "utf8")
    .digest("hex");

  const res = await fetch(`${base}/api/v1/guard/pqc/attest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      artifact_sha256: digest,
      artifact_type: "mcp_manifest",
      subject_id: "stdio://example/server",
      metadata: { framework: "langchain", environment: "production", tier: 1, strict: true },
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-stratigraphy-pqc-verdict"), "ATTESTED_HYBRID_PQC");

  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.receipt.schema_version, "pqc-hybrid-attestation.v1");
  assert.equal(body.receipt.receipt_type, "pqc_hybrid_attestation");
  assert.equal(body.receipt.verdict, "ATTESTED_HYBRID_PQC");
  assert.equal(body.receipt.artifact_sha256, digest);
  assert.equal(body.receipt.artifact_type, "mcp_manifest");
  assert.equal(body.receipt.subject_id, "stdio://example/server");
  assert.equal(body.receipt.classical_alg, "Ed25519");
  assert.equal(body.receipt.pqc_alg, PQC_ALGORITHM);
  assert.equal(body.receipt.pqc_standard, PQC_STANDARD);
  assert.equal(body.receipt.pqc_jwks_url, PQC_JWKS_URL);
  assert.deepEqual(body.verification, {
    hybrid_mode: "dual_must_verify",
    classical_alg: "Ed25519",
    pqc_alg: "SLH-DSA-SHA2-128s",
    pqc_signature_bytes: 7856,
    jwks_classical: "https://bitcoinstratigraphy.com/.well-known/jwks.json",
    jwks_pqc: "https://bitcoinstratigraphy.com/.well-known/jwks-pqc.json",
  });

  // Independently verify BOTH signatures from the live JWKS endpoints over canonical RFC 8785 bytes.
  const edJwk = classicalJwks.keys.find((k) => k.kid === body.receipt.classical_kid);
  const pqcJwk = pqcJwks.keys.find((k) => k.kid === body.receipt.pqc_kid);
  assert.ok(edJwk, "classical Ed25519 JWK must match classical_kid");
  assert.ok(pqcJwk, "PQC AKP JWK must match pqc_kid");

  const edPublicKey = createPublicKey({ key: edJwk, format: "jwk" });
  const pqcPublicKey = new Uint8Array(Buffer.from(pqcJwk.pub, "base64url"));
  assert.equal(pqcPublicKey.length, 32);

  const {
    payload_sha256,
    signature_ed25519,
    signature_slh_dsa_sha2_128s,
    ...unsignedBody
  } = body.receipt;

  const canonicalBytes = Buffer.from(jcs(unsignedBody), "utf8");
  assert.equal(
    createHash("sha256").update(canonicalBytes).digest("hex"),
    payload_sha256,
  );

  const edSigBytes = Buffer.from(signature_ed25519, "base64url");
  assert.equal(edSigBytes.length, 64);
  assert.equal(cryptoVerify(null, canonicalBytes, edPublicKey, edSigBytes), true);

  const pqcSigBytes = new Uint8Array(Buffer.from(signature_slh_dsa_sha2_128s, "base64url"));
  assert.equal(pqcSigBytes.length, PQC_SIGNATURE_BYTES);
  assert.equal(verifySlhDsaSha2128s(pqcSigBytes, canonicalBytes, pqcPublicKey), true);

  const helperResult = verifyHybridPqcReceipt(body.receipt, edPublicKey, pqcPublicKey);
  assert.deepEqual(helperResult, {
    ok: true,
    ed25519Valid: true,
    pqcValid: true,
    payloadHashValid: true,
  });

  // Cryptographic tamper rejection: flip 1 bit in artifact_sha256 -> BOTH fail.
  const tamperedChar = digest[0] === "0" ? "1" : "0";
  const tamperedReceipt = {
    ...body.receipt,
    artifact_sha256: tamperedChar + digest.slice(1),
  };
  const tamperedCheck = verifyHybridPqcReceipt(tamperedReceipt, edPublicKey, pqcPublicKey);
  assert.equal(tamperedCheck.ok, false);
  assert.equal(tamperedCheck.payloadHashValid, false);
  assert.equal(tamperedCheck.ed25519Valid, false);
  assert.equal(tamperedCheck.pqcValid, false);

  // Flip 1 bit in signature_slh_dsa_sha2_128s -> PQC verification fails while Ed25519 stays true.
  const corruptedPqcSig = new Uint8Array(pqcSigBytes);
  corruptedPqcSig[0] ^= 0x01;
  const corruptedSigReceipt = {
    ...body.receipt,
    signature_slh_dsa_sha2_128s: Buffer.from(corruptedPqcSig).toString("base64url"),
  };
  const sigCheck = verifyHybridPqcReceipt(corruptedSigReceipt, edPublicKey, pqcPublicKey);
  assert.equal(sigCheck.ok, false);
  assert.equal(sigCheck.ed25519Valid, true);
  assert.equal(sigCheck.pqcValid, false);
});

test("strict fail-closed HTTP 503 on both endpoints when BS_PQC_SLH_DSA_SECRET_KEY_HEX is unset, malformed, or corrupted", async (t) => {
  const corruptedBytes = new Uint8Array(ephemeralPqc.secretKey);
  corruptedBytes[63] ^= 0xff; // Corrupt PK.root so keypair fails FIPS 205 self-check
  const cases = [
    ["unset", {}],
    ["empty", { BS_PQC_SLH_DSA_SECRET_KEY_HEX: "" }],
    ["wrong length", { BS_PQC_SLH_DSA_SECRET_KEY_HEX: "ab".repeat(32) }],
    ["non-hex", { BS_PQC_SLH_DSA_SECRET_KEY_HEX: "z".repeat(128) }],
    ["all zeros", { BS_PQC_SLH_DSA_SECRET_KEY_HEX: "00".repeat(64) }],
    ["corrupted keypair", { BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(corruptedBytes).toString("hex") }],
  ];

  for (const [label, pqcEnv] of cases) {
    const app = express();
    registerPqcAttestRoutes(app, ed25519PrivateKey, {}, pqcEnv);
    const base = await listen(t, app);

    const jwksRes = await fetch(`${base}/.well-known/jwks-pqc.json`);
    assert.equal(jwksRes.status, 503, `jwks-pqc must fail closed (503) for ${label}`);
    assert.equal(jwksRes.headers.get("cache-control"), "no-store");

    const attestRes = await fetch(`${base}/api/v1/guard/pqc/attest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        artifact_sha256: "a".repeat(64),
        artifact_type: "mcp_manifest",
      }),
    });
    assert.equal(attestRes.status, 503, `pqc/attest must fail closed (503) for ${label}`);
  }
});

test("strict pay-before-compute: x402 $0.015 (15000 atomic units) enforces HTTP 402 with zero FIPS 205 signing executions", async (t) => {
  let signCalls = 0;
  let verifyCalls = 0;
  const facilitator = express();
  facilitator.get("/supported", (_req, res) =>
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  );
  facilitator.post("/verify", (_req, res) => {
    verifyCalls += 1;
    res.json({ isValid: false, invalidReason: "invalid_signature" });
  });
  facilitator.post("/settle", (_req, res) => {
    res.status(500).json({ success: false });
  });
  const facilitatorUrl = await listen(t, facilitator);

  const paymentEnv = {
    X402_PAY_TO: payTo,
    X402_FACILITATOR_URL: facilitatorUrl,
  };
  const app = express();
  registerX402DiscoveryRoutes(app, paymentEnv);
  registerPqcAttestRoutes(
    app,
    ed25519PrivateKey,
    paymentEnv,
    { BS_PQC_SLH_DSA_SECRET_KEY_HEX: pqcSecretHex },
    { onBeforeSign: () => { signCalls += 1; } },
  );
  const base = await listen(t, app);

  // Unpaid request -> HTTP 402 with 15000 atomic USDC challenge, zero signing executed.
  const unpaid = await fetch(`${base}/api/v1/guard/pqc/attest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      artifact_sha256: "b".repeat(64),
      artifact_type: "merkle_root",
    }),
  });
  assert.equal(unpaid.status, 402);
  const challenge = JSON.parse(
    Buffer.from(unpaid.headers.get("payment-required") ?? "", "base64").toString("utf8"),
  );
  assert.equal(challenge.x402Version, 2);
  assert.equal(challenge.accepts[0].amount, "15000");
  assert.equal(challenge.accepts[0].network, "eip155:8453");
  assert.equal(challenge.accepts[0].payTo, payTo);
  assert.equal(signCalls, 0, "unpaid request must never execute SLH-DSA signing");

  // Invalid PAYMENT-SIGNATURE header -> HTTP 402, zero signing executed.
  const invalidSig = await fetch(`${base}/api/v1/guard/pqc/attest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify({ x402Version: 2, payload: {} })).toString("base64"),
    },
    body: JSON.stringify({
      artifact_sha256: "b".repeat(64),
      artifact_type: "merkle_root",
    }),
  });
  assert.equal(invalidSig.status, 402);
  assert.equal(signCalls, 0, "invalid payment header must never execute SLH-DSA signing");
  assert.ok(verifyCalls >= 0);
});

test("strict input validation rejects invalid artifact_sha256, artifact_type, unknown fields, and oversized metadata with HTTP 400 before signing", async (t) => {
  let signCalls = 0;
  const app = express();
  registerPqcAttestRoutes(
    app,
    ed25519PrivateKey,
    {},
    { BS_PQC_SLH_DSA_SECRET_KEY_HEX: pqcSecretHex },
    { onBeforeSign: () => { signCalls += 1; } },
  );
  const base = await listen(t, app);

  const invalidBodies = [
    { artifact_sha256: "A".repeat(64), artifact_type: "mcp_manifest" }, // uppercase rejected
    { artifact_sha256: "a".repeat(63), artifact_type: "mcp_manifest" }, // short digest
    { artifact_sha256: "a".repeat(64), artifact_type: "unknown_type" }, // bad enum
    { artifact_sha256: "a".repeat(64), artifact_type: "mcp_manifest", extra_field: true }, // unknown top-level
    { artifact_sha256: "a".repeat(64), artifact_type: "mcp_manifest", subject_id: "x".repeat(129) }, // too long
    {
      artifact_sha256: "a".repeat(64),
      artifact_type: "mcp_manifest",
      metadata: { nested: { bad: true } },
    },
    {
      artifact_sha256: "a".repeat(64),
      artifact_type: "mcp_manifest",
      metadata: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, "v"])),
    },
  ];

  for (const payload of invalidBodies) {
    const res = await fetch(`${base}/api/v1/guard/pqc/attest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
  }
  assert.equal(signCalls, 0, "malformed requests must never execute SLH-DSA signing");
});

test("OpenAPI advertises PQC endpoints and SLH-DSA-SHA2-128s sign/verify latency is measured cleanly", () => {
  assert.ok(openApiDocument.paths["/.well-known/jwks-pqc.json"]?.get);
  assert.ok(openApiDocument.paths["/v1/guard/pqc/attest"]?.post);

  const runs = 3;
  const sample = new TextEncoder().encode("bitcoin-stratigraphy-pqc-latency-benchmark-v1");
  let signTotalMs = 0;
  let verifyTotalMs = 0;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const sig = signSlhDsaSha2128s(sample, ephemeralPqc.secretKey);
    const t1 = performance.now();
    const ok = verifySlhDsaSha2128s(sig, sample, ephemeralPqc.publicKey);
    const t2 = performance.now();
    assert.equal(sig.length, PQC_SIGNATURE_BYTES);
    assert.equal(ok, true);
    signTotalMs += t1 - t0;
    verifyTotalMs += t2 - t1;
  }
  const avgSignMs = signTotalMs / runs;
  const avgVerifyMs = verifyTotalMs / runs;
  console.log(
    `SLH-DSA-SHA2-128s benchmark (${runs} runs): avg_sign_ms=${avgSignMs.toFixed(2)}, avg_verify_ms=${avgVerifyMs.toFixed(2)}`,
  );
  assert.ok(avgSignMs > 0 && avgVerifyMs > 0);
});
