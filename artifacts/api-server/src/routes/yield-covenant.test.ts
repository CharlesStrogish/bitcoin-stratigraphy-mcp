// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { registerA2aDiscoveryRoutes } from "./a2a-discovery";
import { registerYieldCovenantRoute } from "./yield-covenant";
import {
  AGENT_YIELD_COVENANT,
  AGENT_YIELD_FLOOR_BPS,
  AGENT_YIELD_RATE,
  assertAgentYieldCovenant,
  agentYieldMsats,
} from "../lib/agent-yield-invariant";
import { buildA2aDiscovery, signA2aPayload } from "../lib/a2a-agent-card";
import { buildYieldCovenant } from "../lib/yield-covenant";
import { issuerKeyId } from "../lib/article12-signature";
import { jcs } from "../lib/jcs";

const key = generateKeyPairSync("ed25519").privateKey;
const publicDirectory = resolve(
  process.cwd(),
  "../bitcoin-stratigraphy-dashboard/public",
);
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

async function serve(t: TestContext) {
  const app = express();
  registerA2aDiscoveryRoutes(app, key);
  registerYieldCovenantRoute(app, key);
  app.use(
    express.static(publicDirectory, {
      setHeaders(res, filename) {
        if (filename.endsWith("covenant-21-floor.json.ots"))
          res.setHeader("Content-Type", "application/octet-stream");
      },
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("covenant GET binds the floor and detached EdDSA to the served JWKS; mutations fail", async (t) => {
  const base = await serve(t);
  const response = await fetch(base + "/.well-known/covenant.json");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /^application\/json/);
  assert.equal(response.headers.get("cache-control"), "public, max-age=300");
  const { signatures, ...unsigned } = (await response.json()) as ReturnType<
    typeof buildYieldCovenant
  >;
  assert.equal(unsigned.min_yield_bps, 2100);
  assert.equal(unsigned.origin_bps, 1500);
  assert.equal(unsigned.verifier_bps, 600);
  assert.ok(unsigned.origin_bps + unsigned.verifier_bps >= 2100);
  const jwks = (await (
    await fetch(base + "/.well-known/jwks.json")
  ).json()) as ReturnType<typeof buildA2aDiscovery>["jwks"];
  const header = JSON.parse(
    Buffer.from(signatures[0].protected, "base64url").toString(),
  );
  assert.equal(header.alg, "EdDSA");
  assert.equal(header.typ, "JOSE");
  assert.equal(header.kid, issuerKeyId(key));
  assert.equal(header.jku, unsigned.jwks_url);
  const jwk = jwks.keys.find((jwk: { kid: string }) => jwk.kid === header.kid);
  assert.ok(jwk);
  const publicKey = createPublicKey({
    key: jwk,
    format: "jwk",
  });
  const check = (payload: object) =>
    verify(
      null,
      Buffer.from(
        `${signatures[0].protected}.${Buffer.from(jcs(payload)).toString("base64url")}`,
        "ascii",
      ),
      publicKey,
      Buffer.from(signatures[0].signature, "base64url"),
    );
  assert.ok(check(unsigned));
  assert.equal(check({ ...unsigned, min_yield_bps: 2099 }), false);
  assert.equal(
    check({ ...unsigned, ots_proof_url: "https://invalid.example/proof" }),
    false,
  );
});

test("canonical covenant bytes and genuine OTS file are served intact and digest-bound", async (t) => {
  const base = await serve(t);
  const covenant = (await (
    await fetch(base + "/.well-known/covenant.json")
  ).json()) as ReturnType<typeof buildYieldCovenant>;
  const bytes = await readFile(
    resolve(publicDirectory, "covenant-21-floor.json"),
  );
  assert.equal(bytes.toString(), jcs(JSON.parse(bytes.toString())));
  assert.equal(digest(bytes), covenant.canonical_sha256);
  assert.equal(
    digest(bytes),
    "9865433d5dda26ac28d8a5b7821be21226b9ed1f3546eae30963f9190941537f",
  );
  const artifact = await fetch(base + "/covenant-21-floor.json");
  assert.equal(artifact.status, 200);
  assert.deepEqual(Buffer.from(await artifact.arrayBuffer()), bytes);
  const ots = await fetch(base + "/covenant-21-floor.json.ots");
  assert.equal(ots.status, 200);
  assert.equal(ots.headers.get("content-type"), "application/octet-stream");
  const proof = Buffer.from(await ots.arrayBuffer());
  assert.deepEqual(
    proof,
    await readFile(resolve(publicDirectory, "covenant-21-floor.json.ots")),
  );
  assert.deepEqual(proof.subarray(0, 15), Buffer.from("\0OpenTimestamps"));
  // Complete OTS magic (31 bytes), version 1, SHA-256 op 0x08, exact file digest.
  assert.equal(
    proof.subarray(0, 31).toString("hex"),
    "004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294",
  );
  assert.equal(proof[31], 1);
  assert.equal(proof[32], 8);
  assert.equal(proof.subarray(33, 65).toString("hex"), digest(bytes));
  assert.equal(covenant.ots_status, "bitcoin_confirmed");
  // The served receipt carries a Bitcoin block-header attestation (OTS tag
  // 0588960d73d71901) for exactly the advertised height (LEB128 varint).
  const height =
    covenant.qualification_rules.verification.bitcoin_block_height;
  const varint: number[] = [];
  for (let n = height; n > 0; n >>>= 7)
    varint.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
  const attestation = Buffer.from([
    ...Buffer.from("0588960d73d71901", "hex"), varint.length, ...varint,
  ]);
  assert.notEqual(proof.indexOf(attestation), -1);
});

test("frozen module-load floor rejects every integer below 2100 and invalid splits", () => {
  assert.ok(Object.isFrozen(AGENT_YIELD_COVENANT));
  assert.equal(AGENT_YIELD_FLOOR_BPS, 2100);
  assert.equal(AGENT_YIELD_RATE * 10_000, 2100);
  for (let bps = 0; bps < 2100; bps++)
    assert.throws(() => assertAgentYieldCovenant(bps, 1500, 600));
  for (const value of [-1, -Infinity, Infinity, NaN, 2099.9])
    assert.throws(() => assertAgentYieldCovenant(value, 1500, 600));
  assert.throws(() => assertAgentYieldCovenant(2100, 1499, 600));
  assert.throws(() => assertAgentYieldCovenant(2100, 2101, -1));
  assert.doesNotThrow(() => assertAgentYieldCovenant(2100, 1500, 600));
  for (let gross = 1n; gross < 10_000n; gross++) {
    const pool = agentYieldMsats(gross);
    const upstream =
      (gross * BigInt(AGENT_YIELD_COVENANT.origin_bps)) / 10_000n;
    assert.equal(pool, (gross * 21n) / 100n);
    assert.equal(upstream, (gross * 15n) / 100n);
    assert.equal(upstream + (pool - upstream), pool);
  }
});

test("covenant fails closed without a valid private Ed25519 issuer", () => {
  assert.throws(() => buildYieldCovenant(undefined as never));
  assert.throws(() => buildYieldCovenant(createPublicKey(key)));
  assert.throws(() =>
    buildYieldCovenant(
      generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey,
    ),
  );
});

test("shared signing helper preserves the exact original agent-card JWS bytes", () => {
  const { agentCard } = buildA2aDiscovery(key);
  const { signatures, ...unsigned } = agentCard;
  const header = {
    alg: "EdDSA",
    typ: "JOSE",
    kid: issuerKeyId(key),
    jku: "https://bitcoinstratigraphy.com/.well-known/jwks.json",
  };
  const protectedB64 = Buffer.from(jcs(header)).toString("base64url");
  const signature = sign(
    null,
    Buffer.from(
      `${protectedB64}.${Buffer.from(jcs(unsigned)).toString("base64url")}`,
      "ascii",
    ),
    key,
  ).toString("base64url");
  assert.deepEqual(signatures, [{ protected: protectedB64, signature }]);
  assert.deepEqual(signA2aPayload(unsigned, key), signatures[0]);
});

test("both historical audit artifacts retain their pinned digests", async () => {
  for (const [filename, hash] of [
    [
      "opus-max-audit-log-2026.txt",
      "0af222f2cdce3f8681b2270217f1d7c9a166b852fc5ef444400a37fa663c68da",
    ],
    [
      "regression-verification-2026-11-29.txt",
      "14e535e462acc495cf70fefd59987781cc2be6d785ed11f42e16b946bc6fba61",
    ],
  ])
    assert.equal(
      digest(await readFile(resolve(publicDirectory, filename!))),
      hash,
    );
});
