// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import {
  createHash,
  generateKeyPairSync,
  verify,
  webcrypto,
} from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import test, { type TestContext } from "node:test";
import express from "express";
import {
  canonical,
  signIssuerPayload,
} from "../../src/lib/article12-signature";
import { mintSandboxReceipt } from "../../src/lib/sandbox-notary";
import { registerSandboxRoutes } from "../../src/routes/sandbox";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const directory = resolve(
  process.cwd(),
  "../bitcoin-stratigraphy-dashboard/public/static",
);
const html = readFileSync(resolve(directory, "verify.html"), "utf8");
const core = html.match(
  /\/\* BEGIN SANDBOX VERIFIER \*\/([\s\S]*?)\/\* END SANDBOX VERIFIER \*\//,
)![0];
type Bundle = ReturnType<typeof mintSandboxReceipt>["receipt"];
type Checker = {
  verify(bundle: unknown, pin?: string): Promise<Record<string, unknown>>;
};
const context = {
  crypto: webcrypto,
  TextEncoder,
  Uint8Array,
  atob,
  btoa,
  SandboxNotaryVerifier: undefined as Checker | undefined,
};
runInNewContext(core, context);
const checker = context.SandboxNotaryVerifier!;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
async function serve(t: TestContext, clock: () => number = Date.now) {
  const app = express();
  let forbiddenCalls = 0;
  registerSandboxRoutes(app, privateKey, clock);
  // Any generic identity, accounting or paid middleware would run here.
  app.use((_req, res) => {
    forbiddenCalls++;
    res.status(402).end();
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    calls: () => forbiddenCalls,
    post: (payload: unknown) =>
      fetch(base + "/api/v1/sandbox/notarize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
  };
}

test("downloaded HTTP bundle verifies through the exact offline HTML and shared browser core", async (t) => {
  assert.equal(
    readFileSync(resolve(directory, "sandbox-verifier.js"), "utf8").match(
      /\/\* BEGIN SANDBOX VERIFIER \*\/([\s\S]*?)\/\* END SANDBOX VERIFIER \*\//,
    )![0],
    core,
  );
  const server = await serve(t);
  const payload = ' {"model":"underwriter-1","decision":"review"}\n';
  const r = await server.post({ payload, label: "  <demo>\n " });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  const result = await r.json();
  assert.equal(
    result.payload_sha256,
    createHash("sha256").update(Buffer.from(payload)).digest("hex"),
  );
  assert.equal(result.receipt.receipt.label, "demo");
  assert.equal(result.verification.algorithm, "Ed25519");
  assert.equal(result.verification.merkle_standard, "RFC 6962");
  assert.equal(
    result.verification.verifier_url,
    "https://bitcoinstratigraphy.com/static/verify.html",
  );
  const checked = await checker.verify(JSON.stringify(result.receipt));
  assert.equal(checked.verified, true);
  assert.equal(checked.signature, true);
  assert.equal(checked.merkle, true);
  assert.equal(checked.evaluation_only, true);
  assert.match(String(checked.notice), /not independently trusted/);
  assert.equal(server.calls(), 0);
});

test("raw payload UTF-8 bytes, not JSON canonicalization, determine the payload digest", () => {
  const a = mintSandboxReceipt('{"a":1}', undefined, privateKey);
  const b = mintSandboxReceipt('{ "a":1 }', undefined, privateKey);
  assert.notEqual(a.payload_sha256, b.payload_sha256);
  assert.equal(
    mintSandboxReceipt("é", undefined, privateKey).payload_sha256,
    createHash("sha256").update(Buffer.from("é", "utf8")).digest("hex"),
  );
});

for (const [field, replacement] of Object.entries({
  sandbox: false,
  evaluation_only: false,
  ots_anchored: true,
  attestation_tier: "production",
  bitcoin_finality: "confirmed",
  non_commercial_notice: "",
  payload_sha256: "0".repeat(64),
  label: "tampered",
  merkle_root: "0".repeat(64),
})) {
  test(`tampering ${field} invalidates the Ed25519 signature and offline acceptance`, async () => {
    const bundle = clone(
      mintSandboxReceipt("evaluation", "demo", privateKey).receipt,
    );
    const receipt = bundle.receipt as Record<string, unknown>;
    const { issuer_attestation: attestation, ...unsigned } = receipt;
    unsigned[field] = replacement;
    const att = attestation as { signature: string };
    assert.equal(
      verify(
        null,
        Buffer.from(
          "bitcoin-stratigraphy/sandbox-notary/v1\n" + canonical(unsigned),
        ),
        publicKey,
        Buffer.from(att.signature, "base64"),
      ),
      false,
    );
    receipt[field] = replacement;
    await assert.rejects(checker.verify(bundle));
  });
}

test("independent pin verification succeeds, wrong key and one-byte signature mutation fail", async () => {
  const bundle = mintSandboxReceipt("demo", undefined, privateKey).receipt;
  assert.equal(
    (await checker.verify(bundle, bundle.public_key_pem)).verified,
    true,
  );
  const wrong = generateKeyPairSync("ed25519")
    .publicKey.export({ format: "pem", type: "spki" })
    .toString();
  await assert.rejects(checker.verify(bundle, wrong), /fingerprint mismatch/);
  const changed = clone(bundle);
  const att = changed.receipt.issuer_attestation as { signature: string };
  const bytes = Buffer.from(att.signature, "base64");
  bytes[0] ^= 1;
  att.signature = bytes.toString("base64");
  await assert.rejects(checker.verify(changed), /signature is invalid/);
});

test("even a correctly re-signed invalid Merkle proof cannot pass the offline verifier", async () => {
  const bundle: Bundle = clone(
    mintSandboxReceipt("demo", undefined, privateKey).receipt,
  );
  const { issuer_attestation: _signature, ...payload } = bundle.receipt;
  payload.merkle_root = "0".repeat(64);
  bundle.receipt = signIssuerPayload(
    payload,
    privateKey,
    "sandbox-ed25519-v1",
    "bitcoin-stratigraphy/sandbox-notary/v1\n",
  );
  await assert.rejects(checker.verify(bundle), /Merkle proof is invalid/);
});

test("sandbox receipt is rejected by the unchanged production Article 12 verifier", async () => {
  const production = {
    crypto: webcrypto,
    TextEncoder,
    Uint8Array,
    atob,
    Article12Verifier: undefined as
      { verify(...args: unknown[]): Promise<unknown> } | undefined,
  };
  runInNewContext(
    readFileSync(resolve(directory, "receipt-verifier.js"), "utf8"),
    production,
  );
  const bundle = mintSandboxReceipt("demo", undefined, privateKey).receipt;
  await assert.rejects(
    production.Article12Verifier!.verify(
      bundle.receipt,
      bundle.public_key_pem,
      "ab".repeat(32),
    ),
    /unsupported|supported Ed25519/i,
  );
});

for (const [name, input, status] of [
  ["empty", { payload: "" }, 400],
  ["blank", { payload: " \n " }, 400],
  ["missing", {}, 400],
  ["non-string", { payload: 1 }, 400],
  ["long label", { payload: "x", label: "x".repeat(81) }, 400],
  ["ascii overflow", { payload: "x".repeat(2049) }, 413],
  ["unicode overflow", { payload: "😀".repeat(513) }, 413],
  ["envelope overflow", { payload: "x".repeat(20000) }, 413],
] as const) {
  test(`sandbox rejects ${name} with no-store`, async (t) => {
    const server = await serve(t);
    const r = await server.post(input);
    assert.equal(r.status, status);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(server.calls(), 0);
  });
}

test("exact 2048-byte UTF-8 boundary passes; malformed JSON fails without reaching generic handlers", async (t) => {
  const server = await serve(t);
  const r = await server.post({ payload: "😀".repeat(512) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).receipt.receipt.payload_utf8_bytes, 2048);
  const malformed = await fetch(server.base + "/api/v1/sandbox/notarize", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.headers.get("cache-control"), "no-store");
  assert.equal(server.calls(), 0);
});

test("strict 10-attempt cap returns 429 with Retry-After and paid upgrade pointers; resets after 15 minutes", async (t) => {
  let now = 1_000_000;
  const server = await serve(t, () => now);
  for (let i = 0; i < 10; i++)
    assert.equal((await server.post({ payload: "demo" })).status, 200);
  const limited = await server.post({ payload: "demo" });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "900");
  assert.equal(limited.headers.get("cache-control"), "no-store");
  const body = await limited.json();
  assert.equal(body.docs_url, "https://bitcoinstratigraphy.com/docs");
  assert.equal(
    body.enterprise_licensing_url,
    "https://bitcoinstratigraphy.com/#enterprise-licensing",
  );
  assert.match(body.error, /\$500 Scanner Pack/);
  now += 900_000;
  assert.equal((await server.post({ payload: "demo" })).status, 200);
  assert.equal(server.calls(), 0);
});

test("preflight never mints and sibling paid routes are not intercepted", async (t) => {
  const server = await serve(t);
  const r = await fetch(server.base + "/api/v1/sandbox/notarize", {
    method: "OPTIONS",
  });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  assert.equal(
    (await fetch(server.base + "/mcp", { method: "POST" })).status,
    402,
  );
  assert.equal(
    (await fetch(server.base + "/api/v1/paid", { method: "POST" })).status,
    402,
  );
  assert.equal(server.calls(), 2);
});

test("sandbox signing and request path have no database, OTS, wallet, Stripe or derivation dependency", () => {
  const pure = readFileSync(
    resolve(process.cwd(), "src/lib/sandbox-notary.ts"),
    "utf8",
  );
  const route = readFileSync(
    resolve(process.cwd(), "src/routes/sandbox.ts"),
    "utf8",
  );
  assert.doesNotMatch(
    pure + route,
    /from ["'][^"']*(?:@workspace\/db|services\/|settlement|waiver|stripe|opentimestamps)|\b(?:fetch|query|deriveAddress|stamp|spawn|execFile)\s*\(/i,
  );
  const app = readFileSync(resolve(process.cwd(), "src/app.ts"), "utf8");
  assert.ok(
    app.indexOf("registerSandboxRoutes(app,") <
      app.indexOf("app.use(createSwarmRadar"),
  );
  assert.ok(
    app.indexOf("registerSandboxRoutes(app,") <
      app.indexOf("app.use(computeRequestContext)"),
  );
});
