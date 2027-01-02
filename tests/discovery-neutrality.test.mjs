// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const root = path.resolve(import.meta.dirname, "..");
const apiRequire = createRequire(path.join(root, "artifacts/api-server/package.json"));
const express = apiRequire("express");
const { slh_dsa_sha2_128s } = apiRequire("@noble/post-quantum/slh-dsa.js");
const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const guard = await load("lib/x402-guard");
const { PAID_X402_ROUTES } = await load("lib/x402-paid-routes");
const { registerRugPullGuardRoutes } = await load("routes/rug-pull-guard");
const { registerContextPoisoningGuardRoutes } = await load("routes/context-poisoning-guard");
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerPreflightSealRoutes } = await load("routes/preflight-seal");
const { registerMandateWitnessRoutes } = await load("routes/mandate-witness");
const { registerMcpDriftStratumRoutes } = await load("routes/mcp-drift-stratum");

const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerYieldCovenantRoute } = await load("routes/yield-covenant");
const { registerNeutralityRoute } = await load("routes/neutrality");
const { clearingToolDefinitions } = await load("routes/clearing");
const { MCP_SERVER_INFO } = await load("lib/mcp-stateless");
const { jcs } = await load("lib/jcs");
const { verifyCovenantPin } = await tsImport("../sdk/verifier/src/core.ts", import.meta.url);

const { preflightSealDiscoveryInput } = await load("lib/preflight-guard-discovery");
const { mandateWitnessDiscoveryInput } = await load("lib/mandate-witness-discovery");
const exampleFor = (index) =>
  index === 4 ? preflightSealDiscoveryInput : mandateWitnessDiscoveryInput;

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";

async function listen(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function discovery(t) {
  const key = generateKeyPairSync("ed25519").privateKey;
  const app = express();
  registerA2aDiscoveryRoutes(app, key);
  registerYieldCovenantRoute(app, key);
  registerNeutralityRoute(app, key);
  const base = await listen(t, app);
  const json = async (name) => (await fetch(`${base}/.well-known/${name}`)).json();
  return { base, json, jwks: await json("jwks.json") };
}

function assertSigned(document, jwks) {
  const { signatures, ...unsigned } = document;
  const [{ protected: header, signature }] = signatures;
  const key = createPublicKey({ key: jwks.keys[0], format: "jwk" });
  const input = `${header}.${Buffer.from(jcs(unsigned)).toString("base64url")}`;
  assert.equal(
    verify(null, Buffer.from(input), key, Buffer.from(signature, "base64url")),
    true,
  );
}

test("neutrality.json is signed, carries both principles and is cross-linked", async (t) => {
  const { base, json, jwks } = await discovery(t);
  const response = await fetch(`${base}/.well-known/neutrality.json`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const document = await response.json();
  assert.equal(document.core_principle, "Make doing the right security check easier than skipping it.");
  assert.equal(
    document.non_discrimination,
    "No AI agent shall be disadvantaged because of its developer, model provider, organizational affiliation, or economic scale.",
  );
  assert.deepEqual(Object.keys(document.invariants).sort(), [
    "economic_covenant",
    "multi_rail_independence",
    "self_host_exit_ramp",
    "strict_offline_verification",
    "zero_pii_zero_custody",
  ]);
  assertSigned(document, jwks);
  const covenant = await json("covenant.json");
  assert.equal(document.invariants.economic_covenant.covenant_sha256, covenant.canonical_sha256);
  const card = await json("agent-card.json");
  const trust = card.capabilities.extensions.find((entry) => entry.uri.endsWith("/extensions/trust/v1")).params;
  for (const link of [trust.links.neutrality, trust.neutrality_url, MCP_SERVER_INFO.neutrality_url])
    assert.equal(link, "https://bitcoinstratigraphy.com/.well-known/neutrality.json");
  assert.equal(trust.neutrality_canonical_sha256, document.canonical_sha256);
  assert.equal(MCP_SERVER_INFO.neutrality_canonical_sha256, document.canonical_sha256);
});

test("covenant documents declare their signing spec and still pass the published verifier", async (t) => {
  const { json, jwks } = await discovery(t);
  const covenant = await json("covenant.json");
  const rules = await json("covenant-rules.json");
  for (const spec of [covenant.qualification_rules.verification, rules]) {
    assert.equal(spec.canonicalization, "RFC 8785 JCS");
    assert.deepEqual(spec.signed_excluded_fields, ["signatures"]);
  }
  for (const document of [covenant, rules]) {
    assertSigned(document, jwks);
    assert.deepEqual(document.qualification_rules.eligible_rails, [
      "x402_base_usdc",
      "l402_lightning",
      "stripe_enterprise",
    ]);
  }
  const { signatures: _signatures, canonical_sha256, ...body } = rules;
  assert.equal(canonical_sha256, createHash("sha256").update(jcs(body)).digest("hex"));
  const pinned = await verifyCovenantPin(covenant, { covenantRules: rules, jwks });
  assert.deepEqual(pinned.errors, []);
});

test("clearing tools document their errors and invoice lifetime", () => {
  for (const tool of clearingToolDefinitions) {
    assert.match(tool.description, /expires 900 seconds/);
    assert.match(tool.description, /ERRORS \(JSON-RPC error\.message\)/);
    assert.match(tool.description, /CLEARING_INVALID_ARGUMENTS/);
    assert.ok(tool.inputSchema.description);
    for (const property of Object.values(tool.inputSchema.properties))
      assert.ok(property.description);
  }
});

test("agent card carries every A2A v1.0 required field", async (t) => {
  const { json } = await discovery(t);
  const card = await json("agent-card.json");
  for (const field of ["name", "description", "version"]) assert.ok(card[field], field);
  assert.equal(typeof card.capabilities, "object");
  for (const field of ["supportedInterfaces", "defaultInputModes", "defaultOutputModes", "skills"])
    assert.ok(card[field].length, field);
  for (const entry of card.supportedInterfaces)
    for (const field of ["url", "protocolBinding", "protocolVersion"]) assert.ok(entry[field], field);
  for (const skill of card.skills)
    for (const field of ["id", "name", "description", "tags"]) assert.ok(skill[field]?.length, field);
});

test("each route's advertised 402 example succeeds on a paid call with only the payment header", async (t) => {
  const facilitator = express();
  facilitator.use(express.json());
  facilitator.get("/supported", (_req, res) =>
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  );
  facilitator.post("/verify", (_req, res) => res.json({ isValid: true, payer: PAY_TO }));
  facilitator.post("/settle", (_req, res) =>
    res.json({ success: true, transaction: `0x${"cd".repeat(32)}`, network: "eip155:8453" }),
  );
  const env = { X402_PAY_TO: PAY_TO, X402_FACILITATOR_URL: await listen(t, facilitator) };
  const pqc = {
    BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(
      slh_dsa_sha2_128s.keygen(new Uint8Array(randomBytes(48))).secretKey,
    ).toString("hex"),
  };
  const dir = mkdtempSync(path.join(tmpdir(), "x402-cold-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = generateKeyPairSync("ed25519").privateKey;
  const app = express();
  registerRugPullGuardRoutes(app, key, env);
  registerContextPoisoningGuardRoutes(app, key, env);
  registerPqcAttestRoutes(app, key, env, pqc);
  registerPreflightSealRoutes(app, key, env, pqc);
  registerMandateWitnessRoutes(app, key, env, pqc, { logPath: path.join(dir, "m.jsonl") });
  registerMcpDriftStratumRoutes(app, key, env, pqc, { logPath: path.join(dir, "s.jsonl") });
  const base = await listen(t, app);
  const decode = (response) =>
    JSON.parse(Buffer.from(response.headers.get("payment-required"), "base64").toString("utf8"));
  const post = (route, body, headers = {}) =>
    fetch(base + route, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  for (const [index, route] of PAID_X402_ROUTES.entries()) {
    // A cold agent may have no valid body yet; the drift route answers 400 first.
    const quote = await post(route, { public_server_id: "com.bitcoinstratigraphy/mcp" });
    const challenge = quote.status === 402 ? decode(quote) : null;
    const source = challenge ?? decode(await post(route, exampleFor(index)));
    const example = source.extensions.bazaar.info.input.body;
    const payment = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: source.resource,
        accepted: source.accepts[0],
        payload: {
          signature: `0x${"22".repeat(65)}`,
          authorization: {
            from: PAY_TO,
            to: PAY_TO,
            value: source.accepts[0].amount,
            validAfter: "0",
            validBefore: "9999999999",
            nonce: `0x${String(index + 1).padStart(64, "0")}`,
          },
        },
      }),
    ).toString("base64");
    const paid = await post(route, example, { "PAYMENT-SIGNATURE": payment });
    assert.equal(paid.status, 200, `${route}: ${await paid.text()}`);
  }
});
