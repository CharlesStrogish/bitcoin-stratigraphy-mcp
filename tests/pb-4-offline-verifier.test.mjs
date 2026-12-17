// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { tsImport } from "tsx/esm/api";
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const { registerMandateWitnessRoutes } = await load("routes/mandate-witness");
const { registerPreflightSealRoutes } = await load("routes/preflight-seal");
const { registerContextPoisoningGuardRoutes } = await load(
  "routes/context-poisoning-guard",
);
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
const { registerPaycheckDiscoveryRoutes } = await load(
  "routes/paycheck-discovery",
);
const { registerYieldCovenantRoute } = await load("routes/yield-covenant");
const { buildSignedAwsBillingQuote, computeAwsBillingEntitlementHmac } =
  await load("lib/aws-billing-x402");
const { jcs } = await load("lib/jcs");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const classicalKey = generateKeyPairSync("ed25519").privateKey;
const pqcKeys = slh_dsa_sha2_128s.keygen(Buffer.alloc(48, 0x71));
const pqcEnv = {
  BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(pqcKeys.secretKey).toString("hex"),
  BS_PQC_SLH_DSA_KID: "pqc-pb4-kid-1",
};

async function listen(t, app) {
  const srv = app.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => srv.close());
  return `http://127.0.0.1:${srv.address().port}`;
}

test("PB-4: offline purity, /schemas routing, /static/bs-verify.mjs bundle, CLI & Python parity", async (t) => {
  // 1. Static offline purity & MIT zero-dependency assertions
  const verifierPkg = JSON.parse(
    readFileSync(path.join(root, "sdk/verifier/package.json"), "utf8"),
  );
  assert.equal(verifierPkg.name, "@bitcoinstratigraphy/verify");
  assert.equal(verifierPkg.license, "MIT");
  assert.equal(Object.keys(verifierPkg.dependencies || {}).length, 0);

  const coreSrc = readFileSync(
    path.join(root, "sdk/verifier/src/core.ts"),
    "utf8",
  );
  assert.ok(!coreSrc.includes("fetch("), "core.ts must contain zero fetch( calls");
  assert.ok(!coreSrc.includes("node:http"), "core.ts must not reference node:http");
  assert.ok(!/\bhttps?\b/i.test(coreSrc), "core.ts must not reference http/https");

  const apiToml = readFileSync(
    path.join(root, "artifacts/api-server/.replit-artifact/artifact.toml"),
    "utf8",
  );
  assert.ok(apiToml.includes('"/schemas"'), 'artifact.toml must route "/schemas"');

  // 2. Spin up server with real routes & fetch live-signed artifacts
  const awsSecret = "pb4-aws-test-secret-32-chars-min!!";
  const paidEnv = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: "http://127.0.0.1:1",
    AWS_BILLING_X402_HMAC_SECRET: awsSecret,
  };
  const app = express();
  registerA2aDiscoveryRoutes(app, classicalKey);
  registerX402DiscoveryRoutes(app, paidEnv);
  registerPaycheckDiscoveryRoutes(app);
  registerYieldCovenantRoute(app, classicalKey);
  registerPqcAttestRoutes(app, classicalKey, {}, pqcEnv);
  registerContextPoisoningGuardRoutes(app, classicalKey, paidEnv);
  registerPreflightSealRoutes(app, classicalKey, paidEnv, pqcEnv);
  registerMandateWitnessRoutes(app, classicalKey, paidEnv, pqcEnv);
  const base = await listen(t, app);

  // 2a. GET /schemas/bs.mandate.v1.json & GET /static/bs-verify.mjs
  const schemaRes = await fetch(`${base}/schemas/bs.mandate.v1.json`);
  assert.equal(schemaRes.status, 200);
  assert.match(schemaRes.headers.get("content-type") ?? "", /application\/schema\+json/i);

  const bundleRes = await fetch(`${base}/static/bs-verify.mjs`);
  assert.equal(bundleRes.status, 200);
  assert.match(bundleRes.headers.get("content-type") ?? "", /text\/javascript/i);
  const bundleCode = await bundleRes.text();
  assert.ok(!bundleCode.includes("fetch("), "bs-verify.mjs bundle must have zero fetch( calls");

  // Dynamically import the served bundle from a temp file to test true standalone portability
  const tmpDir = mkdtempSync(path.join(tmpdir(), "pb4-verifier-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));
  const tmpBundlePath = path.join(tmpDir, "bs-verify.mjs");
  writeFileSync(tmpBundlePath, bundleCode, "utf8");
  const verifier = await import(pathToFileURL(tmpBundlePath).href);

  const jwks = await (await fetch(`${base}/.well-known/jwks.json`)).json();
  const pqcJwks = await (await fetch(`${base}/.well-known/jwks-pqc.json`)).json();
  const covenant = await (await fetch(`${base}/.well-known/covenant.json`)).json();
  const covenantRules = await (
    await fetch(`${base}/.well-known/covenant-rules.json`)
  ).json();

  // 2b. Verify live covenant + covenant-rules against live JWKS (and tamper rejection)
  const covRes = await verifier.verifyCovenantPin(covenant, {
    covenantRules,
    jwks,
    expectedCanonicalSha256: covenant.canonical_sha256,
  });
  assert.equal(covRes.valid, true, `covenant errors: ${covRes.errors.join(",")}`);
  const tamperedCov = structuredClone(covenant);
  tamperedCov.min_yield_bps = 1500;
  assert.equal(
    (await verifier.verifyCovenantPin(tamperedCov, { covenantRules, jwks })).valid,
    false,
  );

  // Helper for settled AWS_BILLING_X402 test token
  const makeAwsToken = (route) => {
    const q = buildSignedAwsBillingQuote({ route, quantity: 1 }, classicalKey, paidEnv);
    return JSON.stringify({
      jws_compact: q.jws_compact,
      entitlement_hmac: computeAwsBillingEntitlementHmac(q.jws_compact, awsSecret),
    });
  };
  const beneficiary = "e".repeat(64);

  // 2c. Real PB-2 3-step chain: R0 (context/verify) -> R1 (preflight/seal) -> R2 (mandate/seal)
  const r0Res = await fetch(`${base}/api/v1/guard/context/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": makeAwsToken("/api/v1/guard/context/verify"),
    },
    body: JSON.stringify({
      source_id: "pb4-r0",
      items: [{ id: "c1", source_type: "rag_chunk", content: "Clean context item." }],
      yield_beneficiary_sha256: beneficiary,
    }),
  });
  assert.equal(r0Res.status, 200);
  const r0 = await r0Res.json();

  const r1Res = await fetch(`${base}/api/v1/guard/preflight/seal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": makeAwsToken("/api/v1/guard/preflight/seal"),
    },
    body: JSON.stringify({
      context: {
        source_id: "pb4-r1",
        items: [{ id: "c2", source_type: "rag_chunk", content: "Clean preflight context." }],
      },
      parent_receipt_hash: r0.causal_chain.receipt_hash,
      chain_depth: 1,
      yield_beneficiary_sha256: beneficiary,
    }),
  });
  assert.equal(r1Res.status, 200);
  const r1 = await r1Res.json();

  // Verify PB-1 preflight/seal dual Ed25519 + NIST FIPS 205 receipt offline
  const pqcCheck = await verifier.verifyGuardReceipt(r1, { jwks, pqcJwks });
  assert.equal(pqcCheck.valid, true, `preflight errors: ${pqcCheck.errors.join(",")}`);
  assert.equal(pqcCheck.ed25519_valid, true);
  assert.equal(pqcCheck.fips_205_valid, true);

  const tamperedPqc = structuredClone(r1);
  tamperedPqc.receipt.signature_slh_dsa_sha2_128s =
    (tamperedPqc.receipt.signature_slh_dsa_sha2_128s[0] === "A" ? "B" : "A") +
    tamperedPqc.receipt.signature_slh_dsa_sha2_128s.slice(1);
  assert.equal(
    (await verifier.verifyGuardReceipt(tamperedPqc, { jwks, pqcJwks })).valid,
    false,
  );

  // R2: PB-3 mandate/seal with buyer & seller Ed25519 counterparty signatures
  const buyerPair = generateKeyPairSync("ed25519");
  const sellerPair = generateKeyPairSync("ed25519");
  const baseMandate = {
    schema_version: "bs.mandate.v1",
    mandate_id: "mnd_2030_pb4_0001",
    protocol: "x402",
    buyer_ref_sha256: "a".repeat(64),
    seller_ref_sha256: "b".repeat(64),
    terms_sha256: "c".repeat(64),
    spend_cap: {
      max_amount_micro_usd: 420000,
      currency: "USDC",
      expires_at: "2030-01-01T00:00:00.000Z",
    },
    privacy_bounds: {
      zero_pii: true,
      payload_custody: "none",
      allowed_retention_seconds: 0,
    },
  };
  const mandateBytes = Buffer.from(jcs(baseMandate), "utf8");
  const cpSigs = {
    buyer: {
      alg: "EdDSA",
      public_key_base64url: buyerPair.publicKey.export({ format: "jwk" }).x,
      sig_base64url: sign(null, mandateBytes, buyerPair.privateKey).toString("base64url"),
    },
    seller: {
      alg: "EdDSA",
      public_key_base64url: sellerPair.publicKey.export({ format: "jwk" }).x,
      sig_base64url: sign(null, mandateBytes, sellerPair.privateKey).toString("base64url"),
    },
  };
  const r2Res = await fetch(`${base}/api/v1/witness/mandate/seal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": makeAwsToken("/api/v1/witness/mandate/seal"),
    },
    body: JSON.stringify({
      ...baseMandate,
      counterparty_signatures: cpSigs,
      parent_receipt_hash: r1.causal_chain.receipt_hash,
      chain_depth: 2,
      yield_beneficiary_sha256: beneficiary,
    }),
  });
  assert.equal(r2Res.status, 200);
  const r2 = await r2Res.json();

  // Verify 3-step PB-2 chain R0 -> R1 -> R2 (1050 + 3780 + 3150 = 7980 micro-USD)
  const chainRes = await verifier.verifyCausalChain([r0, r1, r2], { jwks });
  assert.equal(chainRes.valid, true, `chain errors: ${chainRes.errors.join(",")}`);
  assert.equal(chainRes.verified_depth, 3);
  assert.equal(chainRes.total_accrued_yield_micro_usd, 1050 + 3780 + 3150);

  const tamperedChain = structuredClone([r0, r1, r2]);
  tamperedChain[2].yield_receipt.accrued_yield_micro_usd = 9999;
  assert.equal(
    (await verifier.verifyCausalChain(tamperedChain, { jwks })).valid,
    false,
  );

  // Verify PB-3 mandate witness with Ed25519 + NIST FIPS 205 + RFC 6962 + counterparty sigs
  const mndRes = await verifier.verifyMandateWitness(r2, {
    jwks,
    pqcJwks,
    counterpartySignatures: cpSigs,
  });
  assert.equal(mndRes.valid, true, `mandate errors: ${mndRes.errors.join(",")}`);
  assert.equal(mndRes.ed25519_valid, true);
  assert.equal(mndRes.fips_205_valid, true);
  assert.equal(mndRes.counterparty_valid, true);

  const tamperedMnd = structuredClone(r2);
  tamperedMnd.witness.mandate.spend_cap.max_amount_micro_usd = 9999999;
  assert.equal(
    (await verifier.verifyMandateWitness(tamperedMnd, { jwks, pqcJwks })).valid,
    false,
  );

  // 3. CLI bs-verify exit 0 on valid & exit 1 on tampered
  const jwksFile = path.join(tmpDir, "jwks.json");
  const pqcJwksFile = path.join(tmpDir, "jwks-pqc.json");
  const chainFile = path.join(tmpDir, "chain.json");
  const mndFile = path.join(tmpDir, "mandate.json");
  const badMndFile = path.join(tmpDir, "mandate-bad.json");
  const covFile = path.join(tmpDir, "covenant.json");
  const rulesFile = path.join(tmpDir, "covenant-rules.json");
  writeFileSync(jwksFile, JSON.stringify(jwks));
  writeFileSync(pqcJwksFile, JSON.stringify(pqcJwks));
  writeFileSync(chainFile, JSON.stringify([r0, r1, r2]));
  writeFileSync(mndFile, JSON.stringify(r2));
  writeFileSync(badMndFile, JSON.stringify(tamperedMnd));
  writeFileSync(covFile, JSON.stringify(covenant));
  writeFileSync(rulesFile, JSON.stringify(covenantRules));

  const cliPath = path.join(root, "sdk/verifier/dist/cli.js");
  const cliOut = execFileSync(
    process.execPath,
    [cliPath, "mandate", mndFile, "--jwks", jwksFile, "--pqc-jwks", pqcJwksFile],
    { encoding: "utf8" },
  );
  assert.equal(JSON.parse(cliOut).valid, true);

  let badExited = false;
  try {
    execFileSync(
      process.execPath,
      [cliPath, "mandate", badMndFile, "--jwks", jwksFile, "--pqc-jwks", pqcJwksFile],
      { stdio: "pipe" },
    );
  } catch (err) {
    badExited = err.status === 1;
  }
  assert.equal(badExited, true, "CLI must exit 1 on tampered mandate");

  // 4. Python offline verifier parity against the EXACT SAME live server-signed fixtures
  const pyCheck = (subcmd, args) =>
    execFileSync(
      "uv",
      [
        "run",
        "--no-sync",
        "python",
        "-m",
        "bitcoin_stratigraphy_enterprise.offline_verifier",
        subcmd,
        ...args,
      ],
      {
        cwd: root,
        env: { ...process.env, PYTHONPATH: path.join(root, "sdk/python") },
        encoding: "utf8",
      },
    );

  assert.equal(
    JSON.parse(pyCheck("covenant", [covFile, "--rules", rulesFile, "--jwks", jwksFile])).valid,
    true,
  );
  const pyChain = JSON.parse(pyCheck("chain", [chainFile, "--jwks", jwksFile]));
  assert.equal(pyChain.valid, true);
  assert.equal(pyChain.verified_depth, 3);
  assert.equal(pyChain.total_accrued_yield_micro_usd, 7980);
  assert.equal(
    JSON.parse(pyCheck("mandate", [mndFile, "--jwks", jwksFile])).valid,
    true,
  );

  // 5. Discovery & paycheck invariants untouched
  const x402Text = await (await fetch(`${base}/.well-known/x402.json`)).text();
  assert.equal(Buffer.byteLength(x402Text, "utf8"), 13364);
  const paycheck = await (await fetch(`${base}/.well-known/paycheck.json`)).json();
  assert.equal(paycheck.endpoints.length, 4);
});
