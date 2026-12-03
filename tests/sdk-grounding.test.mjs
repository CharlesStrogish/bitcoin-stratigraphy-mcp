import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { fixtures } from "./helpers/grounding-fixtures.mjs";

const sdk = await tsImport("../sdk/typescript/src/index.ts", import.meta.url);
const f = fixtures();
const clone = value => structuredClone(value);
const challenge = { x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1000" }] };
const encoded = value => Buffer.from(JSON.stringify(value)).toString("base64");
function transport(overrides = {}, pay = undefined) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, ...init });
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    if (pay && init.method === "POST" && (pay === "reject" || calls.filter(c => c.method === "POST").length === 1))
      return new Response("{}", { status: 402, headers: { "PAYMENT-REQUIRED": encoded(challenge) } });
    const docs = {
      "/.well-known/jwks.json": f.jwks,
      "/api/v1/grounding/daily": f.beacon,
      "/.well-known/agent-skills.json": f.skill,
      "/SKILL.md": f.rawSkillText,
      "/api/v1/guard/manifest/pin": f.pin,
      "/api/v1/guard/manifest/verify": f.verified,
      "/api/v1/guard/context/verify": f.clean,
      ...overrides,
    };
    assert.ok(Object.hasOwn(docs, path), `unexpected fetch: ${path}`);
    return new Response(typeof docs[path] === "string" ? docs[path] : JSON.stringify(docs[path]),
      { headers: pay ? { "PAYMENT-RESPONSE": encoded({ success: true }) } : {} });
  };
  return { fetchImpl, calls };
}
test("grounding SDK builds, typechecks, and exports the additive public API", () => {
  for (const command of ["typecheck", "build"])
    execFileSync("pnpm", ["--dir", "sdk/typescript", "run", command], { stdio: "pipe" });
  for (const name of ["GroundingVerificationError", "PaymentRequiredError", "verifySignedArtifactOffline",
    "groundSession", "pinManifest", "verifyManifest", "verifyContext"]) assert.equal(typeof sdk[name], "function");
});
test("session verifies backend beacon and exact SKILL bytes; only four canonical URLs", async () => {
  const t = transport();
  const session = await sdk.groundSession({ ...t, verifySkill: true });
  assert.equal(session.bitcoinHeight, 123);
  assert.equal(session.beaconDateUtc, "2026-12-02");
  assert.equal(session.skillManifest.payload_sha256, f.skill.payload_sha256);
  assert.equal(t.calls.length, 4);
  assert.deepEqual((await session.pinManifest(f.pinInput)).verdict, "PINNED");
  assert.equal((await session.verifyManifest(f.verifyInput)).verdict, "VERIFIED");
  assert.equal((await session.verifyContext(f.cleanInput)).verdict, "CLEAN");
  assert.equal(t.calls.filter(c => c.path === "/.well-known/jwks.json").length, 1);
});
for (const [name, overrides] of [
  ["tampered beacon", { "/api/v1/grounding/daily": { ...f.beacon, beacon_date_utc: "2000-01-01" } }],
  ["wrong JWKS", { "/.well-known/jwks.json": fixtures().jwks }],
  ["degraded anchor", { "/api/v1/grounding/daily": f.degraded }],
  ["altered skill byte", { "/SKILL.md": f.rawSkillText + "x" }],
  ["cross-protocol signature", { "/api/v1/grounding/daily": f.crossProtocol }],
  ["mismatched issuer", { "/api/v1/grounding/daily": f.badKid }],
]) test(`session fails closed: ${name}`, async () => {
  await assert.rejects(sdk.groundSession({ ...transport(overrides), verifySkill: true }), sdk.GroundingVerificationError);
});
test("degraded anchor requires explicit opt-in; supplied JWKS is detached and reused", async () => {
  const jwks = clone(f.jwks);
  const t = transport({ "/api/v1/grounding/daily": f.degraded });
  const session = await sdk.groundSession({ ...t, jwks, allowDegradedAnchor: true });
  jwks.keys[0].x = "A".repeat(43);
  assert.equal(session.bitcoinHeight, null);
  assert.equal((await session.verifyContext(f.cleanInput)).verdict, "CLEAN");
  assert.equal(t.calls.some(c => c.path.includes("jwks")), false);
});
test("pure offline verifies all domains and canonical Unicode/ECMAScript numbers", () => {
  for (const artifact of [f.beacon, f.skill, f.pin.receipt, f.verified.receipt, f.clean.receipt, f.unicode])
    assert.equal(sdk.verifySignedArtifactOffline({ artifact, jwks: f.jwks }).payload_sha256, artifact.payload_sha256);
  assert.throws(() => sdk.verifySignedArtifactOffline({ artifact: f.skill, jwks: f.jwks, rawSkillText: f.rawSkillText + "x" }),
    sdk.GroundingVerificationError);
  assert.equal(sdk.verifySignedArtifactOffline({ artifact: f.skill, jwks: f.jwks,
    rawSkillText: Buffer.from(f.rawSkillText) }).manifest_type, "agent_skills_discovery_v1");
});
for (const [name, mutate] of [
  ["unknown type", a => { a.receipt_type = "unknown"; }],
  ["ambiguous discriminator", a => { a.manifest_type = "agent_skills_discovery_v1"; }],
  ["missing issuer", a => { delete a.issuer_kid; }],
  ["malformed signature", a => { a.signature_ed25519 += "="; }],
  ["tampered field", a => { a.allow_execution = !a.allow_execution; }],
  ["altered payload hash", a => { a.payload_sha256 = "00".repeat(32); }],
]) test(`offline rejects ${name}`, () => {
  const artifact = clone(f.pin.receipt); mutate(artifact);
  assert.throws(() => sdk.verifySignedArtifactOffline({ artifact, jwks: f.jwks }), sdk.GroundingVerificationError);
});
test("JWKS validates fingerprint, public material and unique key selection", () => {
  for (const mutate of [
    j => { j.keys[0].x = fixtures().jwks.keys[0].x; },
    j => { j.keys.push(clone(j.keys[0])); },
    j => { j.keys[0].d = "A".repeat(43); },
    j => { j.keys[0].alg = "HS256"; },
  ]) {
    const jwks = clone(f.jwks); mutate(jwks);
    assert.throws(() => sdk.verifySignedArtifactOffline({ artifact: f.beacon, jwks }), sdk.GroundingVerificationError);
  }
});
test("manifest pin/verify round trip, signed drift detection and opt-in blocking", async () => {
  const pin = await sdk.pinManifest(f.pinInput, { ...transport(), jwks: f.jwks });
  const good = await sdk.verifyManifest({ ...f.verifyInput, baseline_receipt: pin }, transport());
  assert.equal(good.verdict, "VERIFIED"); assert.equal(good.allow_execution, true);
  const t = transport({ "/api/v1/guard/manifest/verify": f.changed });
  const bad = await sdk.verifyManifest(f.changedInput, t);
  assert.equal(bad.verdict, "RUG_PULL_DETECTED"); assert.equal(bad.allow_execution, false);
  await assert.rejects(sdk.verifyManifest(f.changedInput, { ...t, throwOnBlocked: true }), sdk.GroundingVerificationError);
});
test("context CLEAN / POISONING_DETECTED, opt-in blocking, and zero echo", async () => {
  assert.equal((await sdk.verifyContext(f.cleanInput, transport())).allow_ingestion, true);
  const t = transport({ "/api/v1/guard/context/verify": f.poison });
  const receipt = await sdk.verifyContext(f.poisonInput, t);
  assert.equal(receipt.verdict, "POISONING_DETECTED"); assert.equal(receipt.allow_ingestion, false);
  assert.ok(!JSON.stringify(receipt).includes(f.poisonInput.items[0].content));
  await assert.rejects(sdk.verifyContext(f.poisonInput, { ...t, throwOnBlocked: true }), sdk.GroundingVerificationError);
});
for (const [fn, input, path, envelope] of [
  ["pinManifest", f.pinInput, "/api/v1/guard/manifest/pin", f.pin],
  ["verifyManifest", f.verifyInput, "/api/v1/guard/manifest/verify", f.verified],
  ["verifyContext", f.cleanInput, "/api/v1/guard/context/verify", f.clean],
]) {
  test(`${fn} rejects forged HTTP 200 and cross-type receipts`, async () => {
    const forged = clone(envelope); forged.receipt.payload_sha256 = "00".repeat(32);
    for (const value of [forged, { receipt: f.beacon }])
      await assert.rejects(sdk[fn](input, transport({ [path]: value })), sdk.GroundingVerificationError);
  });
  test(`${fn} 402 without signer carries decoded challenge; paid retry is bounded and verified`, async () => {
    const unpaid = transport({}, "accept");
    await assert.rejects(sdk[fn](input, unpaid), e => e instanceof sdk.PaymentRequiredError &&
      assert.deepEqual(e.challenge, challenge) === undefined);
    assert.equal(unpaid.calls.filter(c => c.method === "POST").length, 1);
    const t = transport({}, "accept");
    let signed = 0;
    const receipt = await sdk[fn](input, { ...t, paymentSigner: async (c, raw, response) => {
      signed++; assert.deepEqual(c, challenge); assert.equal(raw, encoded(challenge)); assert.equal(response.status, 402);
      return "test-signed-header";
    } });
    assert.equal(signed, 1);
    const posts = t.calls.filter(c => c.method === "POST");
    assert.equal(posts.length, 2); assert.equal(posts[0].body, posts[1].body);
    assert.equal(posts[1].headers["PAYMENT-SIGNATURE"], "test-signed-header");
    assert.deepEqual(receipt.paymentResponse, { success: true });
    assert.equal(sdk.verifySignedArtifactOffline({ artifact: receipt, jwks: f.jwks }).payload_sha256,
      envelope.receipt.payload_sha256);
    const rejected = transport({}, "reject");
    await assert.rejects(sdk[fn](input, { ...rejected, paymentSigner: async () => "rejected" }), sdk.PaymentRequiredError);
    assert.equal(rejected.calls.filter(c => c.method === "POST").length, 2);
  });
}
test("mismatched context input cannot reuse a valid signed receipt", async () => {
  await assert.rejects(sdk.verifyContext(f.poisonInput, transport()), sdk.GroundingVerificationError);
});
test("mismatched tool definitions cannot reuse a valid signed pin or verification", async () => {
  await assert.rejects(sdk.pinManifest({ ...f.pinInput, tools: f.changedInput.observed_tools }, transport()), sdk.GroundingVerificationError);
  await assert.rejects(sdk.verifyManifest(f.changedInput, transport()), sdk.GroundingVerificationError);
});
test("payment never allows a forged receipt or unsigned receipt-selected trust", async () => {
  const forged = clone(f.clean);
  forged.receipt.jwks_url = "https://attacker.invalid/jwks.json";
  const t = transport({ "/api/v1/guard/context/verify": forged }, "accept");
  await assert.rejects(sdk.verifyContext(f.cleanInput, { ...t, paymentSigner: async () => "test-only" }),
    sdk.GroundingVerificationError);
  assert.equal(t.calls.filter(c => c.method === "POST").length, 2);
});
test("native HTTP transport verifies a local fixture and refuses redirects/timeouts", async t => {
  const server = createServer((req, res) => {
    if (req.url.startsWith("/redirect")) { res.writeHead(302, { Location: "/.well-known/jwks.json" }); res.end(); }
    else if (req.url.startsWith("/slow")) { /* aborted by timeout */ }
    else res.end(JSON.stringify(req.url.includes("jwks") ? f.jwks : f.beacon));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await sdk.groundSession({ baseUrl })).bitcoinHeight, 123);
  await assert.rejects(sdk.groundSession({ baseUrl: baseUrl + "/redirect" }), sdk.GroundingVerificationError);
  await assert.rejects(sdk.groundSession({ baseUrl: baseUrl + "/slow", timeoutMs: 25 }), sdk.GroundingVerificationError);
});
