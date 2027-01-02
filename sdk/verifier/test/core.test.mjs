// Copyright (c) 2026 Charles R. Strogish.
// Licensed under the MIT License.
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import {
  canonicalizeRfc8785,
  inspectA2aAgentCard,
  inspectInvisibleUnicode,
  inspectMcpManifest,
  selectJwkByKid,
  sha256Hex,
  verifyCovenantPin,
} from "../dist/core.js";
import { prepareX402WitnessRequest } from "../dist/live-wedge.js";

test("core canonicalization, SHA-256, JWKS kid lookup, and covenant pin fail-closed behavior", async () => {
  assert.equal(canonicalizeRfc8785({ b: 2, a: 1 }), '{"a":1,"b":2}');
  const hash = await sha256Hex("hello");
  assert.equal(
    hash,
    "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
  );

  const pair = generateKeyPairSync("ed25519");
  const jwk = { ...createPublicKey(pair.privateKey).export({ format: "jwk" }), kid: "k1" };
  const jwks = { keys: [jwk] };
  assert.equal(selectJwkByKid(jwks, "k1").kid, "k1");
  assert.throws(() => selectJwkByKid(jwks, "missing"), /jwks_kid_not_found/);

  const coreCov = { min_yield_bps: 2100, origin_bps: 1500, verifier_bps: 600 };
  const canonicalSha = await sha256Hex(canonicalizeRfc8785(coreCov));
  const unsigned = { ...coreCov, canonical_sha256: canonicalSha };
  const protectedB64 = Buffer.from(
    canonicalizeRfc8785({ alg: "EdDSA", kid: "k1" }),
    "utf8",
  ).toString("base64url");
  const payloadB64 = Buffer.from(canonicalizeRfc8785(unsigned), "utf8").toString(
    "base64url",
  );
  const sigB64 = sign(
    null,
    Buffer.from(`${protectedB64}.${payloadB64}`, "ascii"),
    pair.privateKey,
  ).toString("base64url");
  const signedCov = {
    ...unsigned,
    signatures: [{ protected: protectedB64, signature: sigB64 }],
  };

  const ok = await verifyCovenantPin(signedCov, {
    jwks,
    expectedCanonicalSha256: canonicalSha,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.covenant_signature_valid, true);

  const tampered = { ...signedCov, min_yield_bps: 1000 };
  const bad = await verifyCovenantPin(tampered, { jwks });
  assert.equal(bad.valid, false);

  const req = prepareX402WitnessRequest({
    endpoint: "/api/v1/witness/mandate/seal",
    payload: { mandate_id: "mnd_00000001" },
    idempotencyKey: "idem-0001",
  });
  assert.equal(req.url, "https://bitcoinstratigraphy.com/api/v1/witness/mandate/seal");
  assert.equal(req.headers["Idempotency-Key"], "idem-0001");

  const uni = inspectInvisibleUnicode({ a: "ok\u202E" });
  assert.equal(uni.clean, false);
  assert.equal(uni.findings[0].codepoint, "U+202E");

  const mcpOk = await inspectMcpManifest({
    tools: [{ name: "t1", description: "Clean tool", inputSchema: { type: "object" } }],
  });
  assert.equal(mcpOk.pass, true);

  const a2aOk = await inspectA2aAgentCard({
    name: "Test Agent",
    url: "https://example.com/mcp",
    version: "1.0.0",
    capabilities: { extensions: [{ uri: "https://github.com/google-agentic-commerce/a2a-x402" }] },
    skills: [{ id: "s1", name: "Skill 1" }],
  });
  assert.equal(a2aOk.pass, true);

  // A2A v1.0 has no root url; endpoints and custom links live elsewhere.
  const v1Card = {
    name: "Test Agent",
    version: "1.0.0",
    supportedInterfaces: [{ url: "https://example.com/mcp", protocolBinding: "x", protocolVersion: "1.0" }],
    capabilities: { extensions: [{ uri: "https://github.com/google-agentic-commerce/a2a-x402",
      params: { mandate_schema_url: "https://example.com/schema.json" } }] },
    skills: [{ id: "s1", name: "Skill 1" }],
  };
  const v1 = await inspectA2aAgentCard(v1Card);
  assert.equal(v1.pass, true);
  assert.equal(v1.checks.find((check) => check.id === "info_mandate_schema_url").pass, true);
  const insecure = { ...v1Card, supportedInterfaces: [{ url: "http://example.com/mcp" }] };
  assert.equal((await inspectA2aAgentCard(insecure)).pass, false);
});
