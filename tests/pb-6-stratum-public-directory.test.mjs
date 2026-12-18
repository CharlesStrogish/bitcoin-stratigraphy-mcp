// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { tsImport } from "tsx/esm/api";
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";
import {
  DEFAULT_STRATUM_LOG_PATH,
  isPrivateIpAddress,
  parseMcpJsonOrSseResponse,
  validatePublicHttpsUrl,
} from "../scripts/seed-public-mcp-stratum.mjs";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const { registerMcpDriftStratumRoutes } = await load("routes/mcp-drift-stratum");
const { registerA2aDiscoveryRoutes } = await load("routes/a2a-discovery");
const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
const { registerPaycheckDiscoveryRoutes } = await load("routes/paycheck-discovery");
const { registerPqcAttestRoutes } = await load("routes/pqc-attest");
const { registerPublicCors } = await load("middleware/publicCors");
const { buildSignedAwsBillingQuote, computeAwsBillingEntitlementHmac } =
  await load("lib/aws-billing-x402");
const {
  computeRfc6962InclusionProof,
  computeRfc6962MerkleRoot,
  GENESIS_LEAF_SHA256,
  McpDriftStratumStore,
} = await load("lib/mcp-drift-stratum");

const PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db";
const classicalKey = generateKeyPairSync("ed25519").privateKey;
const pqcKeys = slh_dsa_sha2_128s.keygen(Buffer.alloc(48, 0x77));
const pqcEnv = {
  BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(pqcKeys.secretKey).toString("hex"),
  BS_PQC_SLH_DSA_KID: "pqc-pb6-dir-kid-1",
};

async function listen(t, app) {
  const srv = app.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => {
    srv.closeAllConnections?.();
    srv.close();
  });
  return `http://127.0.0.1:${srv.address().port}`;
}

test("PB-6 Seeder: SSRF validator rejects private/local/non-HTTPS URLs & parses JSON-RPC + SSE responses", () => {
  const rejectedUrls = [
    "http://127.0.0.1",
    "https://localhost:3000",
    "https://10.0.0.1/mcp",
    "https://169.254.169.254/latest",
    "https://internal.local/mcp",
    "http://mcp.deepwiki.com/mcp",
    "https://user:pass@mcp.deepwiki.com/mcp",
    "https://mcp.deepwiki.com/mcp?token=secret",
    "https://192.168.1.10/mcp",
    "https://[::1]/mcp",
  ];
  for (const bad of rejectedUrls) {
    const check = validatePublicHttpsUrl(bad);
    assert.equal(check.ok, false, `SSRF validator must reject: ${bad}`);
  }

  const validCheck = validatePublicHttpsUrl("https://mcp.deepwiki.com/mcp/");
  assert.equal(validCheck.ok, true);
  assert.equal(validCheck.canonical_url, "https://mcp.deepwiki.com/mcp");

  // Private IP classifier
  for (const ip of [
    "127.0.0.1",
    "10.0.0.5",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "::1",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
  ]) {
    assert.equal(isPrivateIpAddress(ip), true, `Must classify ${ip} as private`);
  }
  assert.equal(isPrivateIpAddress("1.1.1.1"), false);
  assert.equal(isPrivateIpAddress("8.8.8.8"), false);

  // Plain JSON-RPC parsing
  const plain = parseMcpJsonOrSseResponse(
    JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [{ name: "ping" }] } }),
    "application/json",
  );
  assert.deepEqual(plain.result.tools, [{ name: "ping" }]);

  // Streamable HTTP SSE parsing (event: message / data: {...})
  const sseBody = [
    "event: endpoint",
    "data: /messages",
    "",
    "event: message",
    'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"ask_question"},{"name":"read_wiki_contents"}]}}',
    "",
  ].join("\n");
  const sseParsed = parseMcpJsonOrSseResponse(sseBody, "text/event-stream");
  assert.equal(sseParsed.result.tools.length, 2);
  assert.equal(sseParsed.result.tools[0].name, "ask_question");
});

test("PB-6 Public Directory: live persisted ledger, GET /api/v1/stratum/servers, offline verifyStratumHead, 402/400 query & vault invariants", async (t) => {
  const facilitator = express();
  facilitator.get("/supported", (_req, res) =>
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  );
  const facilitatorUrl = await listen(t, facilitator);

  const awsSecret = "pb6-dir-aws-test-secret-32-chars!!";
  const paidEnv = {
    X402_PAY_TO: PAY_TO,
    X402_NETWORK: "eip155:8453",
    X402_FACILITATOR_URL: facilitatorUrl,
    AWS_BILLING_X402_HMAC_SECRET: awsSecret,
  };

  // Mount against the real persisted committed Stratum ledger (read-only operations only)
  const app = express();
  registerPublicCors(app);
  registerA2aDiscoveryRoutes(app, classicalKey);
  registerX402DiscoveryRoutes(app, paidEnv);
  registerPaycheckDiscoveryRoutes(app);
  registerPqcAttestRoutes(app, classicalKey, {}, pqcEnv);
  registerMcpDriftStratumRoutes(app, classicalKey, paidEnv, pqcEnv, {
    logPath: DEFAULT_STRATUM_LOG_PATH,
  });
  const base = await listen(t, app);

  const staticBundlePath = path.join(
    root,
    "artifacts/bitcoin-stratigraphy-dashboard/public/static/bs-verify.mjs",
  );
  const bundleCode = readFileSync(staticBundlePath, "utf8");
  assert.equal(Buffer.byteLength(bundleCode, "utf8"), 49252);
  assert.ok(!bundleCode.includes("fetch("), "bs-verify.mjs must contain zero fetch( calls");
  const verifier = await import(pathToFileURL(staticBundlePath).href);

  const jwks = await (await fetch(`${base}/.well-known/jwks.json`)).json();
  const pqcJwks = await (await fetch(`${base}/.well-known/jwks-pqc.json`)).json();

  // 1. GET /api/v1/stratum/head -> HTTP 200, tracked_public_servers >= 5, locked genesis, offline verifyStratumHead()
  const headRes = await fetch(`${base}/api/v1/stratum/head`);
  assert.equal(headRes.status, 200);
  const head = await headRes.json();
  assert.equal(head.schema_version, "bs.drift.stratum.head.v1");
  assert.ok(
    head.tracked_public_servers >= 5,
    `Expected tracked_public_servers >= 5, got ${head.tracked_public_servers}`,
  );
  assert.equal(head.genesis_leaf_sha256, GENESIS_LEAF_SHA256);
  assert.equal(head.pii_collected, false);
  assert.equal(head.payload_custody, false);
  assert.equal(head.private_urls_stored, false);
  const headCheck = await verifier.verifyStratumHead(head, { jwks });
  assert.equal(headCheck.valid, true, `head errors: ${headCheck.errors.join(",")}`);

  // 2. GET /api/v1/stratum/servers -> HTTP 200, bs.drift.stratum.directory.v1, zero private URLs, zero raw tool descriptions
  const dirRes = await fetch(`${base}/api/v1/stratum/servers`);
  assert.equal(dirRes.status, 200);
  assert.match(dirRes.headers.get("cache-control") ?? "", /public,\s*max-age=60/i);
  assert.equal(dirRes.headers.get("access-control-allow-origin"), "*");
  const dir = await dirRes.json();
  assert.equal(dir.schema_version, "bs.drift.stratum.directory.v1");
  assert.equal(dir.tracked_public_servers, head.tracked_public_servers);
  assert.equal(dir.stratum_log_length, head.stratum_log_length);
  assert.equal(dir.stratum_merkle_root_sha256, head.stratum_merkle_root_sha256);
  assert.equal(dir.genesis_leaf_sha256, GENESIS_LEAF_SHA256);
  assert.equal(dir.pii_collected, false);
  assert.equal(dir.payload_custody, false);
  assert.equal(dir.private_urls_stored, false);
  assert.equal(dir.query_endpoint, "/api/v1/stratum/drift/query");
  assert.equal(dir.servers.length, dir.tracked_public_servers);

  assert.equal(dir.servers[0].server_id, "com.bitcoinstratigraphy/mcp");
  const deepwiki = dir.servers.find((s) => s.canonical_url === "https://mcp.deepwiki.com/mcp");
  assert.ok(deepwiki, "Directory must include live-seeded https://mcp.deepwiki.com/mcp");
  assert.equal(deepwiki.server_id, "com.deepwiki/mcp");
  assert.ok(deepwiki.tool_count >= 1);

  const allowedServerKeys = new Set([
    "server_id",
    "canonical_url",
    "tool_count",
    "latest_manifest_sha256",
    "unicode_smuggling_detected",
    "drift_transitions",
    "first_seen_at",
    "last_verified_at",
  ]);
  for (const srv of dir.servers) {
    assert.deepEqual(
      Object.keys(srv).sort(),
      Array.from(allowedServerKeys).sort(),
      "Directory server object must expose only concise zero-payload metadata fields",
    );
    assert.equal(
      validatePublicHttpsUrl(srv.canonical_url).ok,
      true,
      `Directory must not contain private/non-HTTPS URL: ${srv.canonical_url}`,
    );
    assert.match(srv.latest_manifest_sha256, /^[a-f0-9]{64}$/);
    assert.equal(typeof srv.unicode_smuggling_detected, "boolean");
  }

  // 3. POST /api/v1/stratum/drift/query for newly seeded public server -> HTTP 402 ($0.005 / 5000 atomic USDC)
  const unpaidDeepwiki = await fetch(`${base}/api/v1/stratum/drift/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ public_server_id: "com.deepwiki/mcp" }),
  });
  assert.equal(unpaidDeepwiki.status, 402);
  const prHeader = unpaidDeepwiki.headers.get("payment-required");
  assert.ok(prHeader);
  const challenge = JSON.parse(Buffer.from(prHeader, "base64").toString("utf8"));
  assert.equal(challenge.accepts[0].amount, "5000");

  // Paid read-only query for https://mcp.deepwiki.com/mcp resolves via canonical URL alias & verifies offline
  const q = buildSignedAwsBillingQuote(
    { route: "/api/v1/stratum/drift/query", quantity: 1 },
    classicalKey,
    paidEnv,
  );
  const awsToken = JSON.stringify({
    jws_compact: q.jws_compact,
    entitlement_hmac: computeAwsBillingEntitlementHmac(q.jws_compact, awsSecret),
  });
  const paidDeepwiki = await fetch(`${base}/api/v1/stratum/drift/query`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AWS-Billing-X402-Token": awsToken,
    },
    body: JSON.stringify({ public_server_id: "https://mcp.deepwiki.com/mcp" }),
  });
  assert.equal(paidDeepwiki.status, 200);
  const paidBody = await paidDeepwiki.json();
  assert.equal(paidBody.status, "STABLE_SINGLE_HASH");
  assert.equal(paidBody.call_0_safe_signal, true);
  assert.equal(
    paidBody.stratum_report.latest_manifest_sha256,
    deepwiki.latest_manifest_sha256,
  );
  const reportVerify = await verifier.verifyStratumReport(paidBody, { jwks, pqcJwks });
  assert.equal(reportVerify.valid, true, `report errors: ${reportVerify.errors.join(",")}`);

  // Pre-payment HTTP 400 firewall for localhost
  const badLocal = await fetch(`${base}/api/v1/stratum/drift/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ public_server_id: "https://localhost:3000/mcp" }),
  });
  assert.equal(badLocal.status, 400);
  assert.equal((await badLocal.json()).error, "private_endpoint_forbidden_in_public_stratum");

  // 4. Fail-closed RFC 6962 integrity verification on corrupted ledger + inclusion proof check
  const tmpDir = mkdtempSync(path.join(tmpdir(), "pb6-corrupt-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));
  const badLog = path.join(tmpDir, "bad-stratum.jsonl");
  copyFileSync(DEFAULT_STRATUM_LOG_PATH, badLog);
  const rawLines = readFileSync(badLog, "utf8").trim().split("\n");
  const leaves = rawLines.map((l) => JSON.parse(l).rfc6962_leaf_sha256);
  assert.equal(computeRfc6962MerkleRoot(leaves), head.stratum_merkle_root_sha256);
  const proof = computeRfc6962InclusionProof(leaves, 0);
  assert.ok(proof.length >= 1, "RFC 6962 inclusion proof must be non-empty for multi-leaf tree");

  // Tamper entry 1 manifest_sha256 -> store MUST fail closed on load
  const tampered = JSON.parse(rawLines[1]);
  tampered.manifest_sha256 = createHash("sha256").update("tampered").digest("hex");
  rawLines[1] = JSON.stringify(tampered);
  writeFileSync(badLog, `${rawLines.join("\n")}\n`, "utf8");
  assert.throws(() => new McpDriftStratumStore(badLog), /Stratum ledger corruption/);

  // 5. Vault invariants strictly preserved
  const x402Text = await (await fetch(`${base}/.well-known/x402.json`)).text();
  assert.equal(Buffer.byteLength(x402Text, "utf8"), 15037);
  assert.equal(JSON.parse(x402Text).resources.length, 7);

  const paycheck = await (await fetch(`${base}/.well-known/paycheck.json`)).json();
  assert.equal(paycheck.endpoints.length, 4);
});
