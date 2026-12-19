// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { DEFAULT_STRATUM_LOG_PATH } from "../scripts/seed-public-mcp-stratum.mjs";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

test("Move 2 Release Readiness: @bitcoinstratigraphy/verify v0.1.0 (npm), sdk/python v0.4.0 (PyPI), root README.md parity & Vault invariants", async (t) => {
  // 1. @bitcoinstratigraphy/verify package.json, LICENSE, README.md, bin shebang & 0 fetch( tokens
  const verifierDir = path.join(root, "sdk/verifier");
  const pkg = JSON.parse(readFileSync(path.join(verifierDir, "package.json"), "utf8"));
  assert.equal(pkg.name, "@bitcoinstratigraphy/verify");
  assert.equal(pkg.version, "0.1.0");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.publishConfig?.access, "public");
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.ok(pkg.bin?.["bs-verify"], "bin.bs-verify must be defined");
  const binPath = path.join(verifierDir, pkg.bin["bs-verify"]);
  assert.ok(existsSync(binPath), `bin file must exist at ${binPath}`);
  assert.ok(
    readFileSync(binPath, "utf8").startsWith("#!/usr/bin/env node\n"),
    "bs-verify bin must start with #!/usr/bin/env node",
  );
  assert.ok(existsSync(path.join(verifierDir, "LICENSE")), "MIT LICENSE must exist");
  assert.ok(existsSync(path.join(verifierDir, "README.md")), "README.md must exist");
  const verifierReadme = readFileSync(path.join(verifierDir, "README.md"), "utf8");
  assert.ok(!/\]\(\.\.?\//.test(verifierReadme), "verifier README must not contain relative markdown links");

  for (const file of readdirSync(path.join(verifierDir, "src"))) {
    if (!/\.(ts|js|mjs)$/.test(file)) continue;
    const text = readFileSync(path.join(verifierDir, "src", file), "utf8");
    assert.ok(!text.includes("fetch("), `sdk/verifier/src/${file} must contain zero fetch( calls`);
  }

  // 2. sdk/python/pyproject.toml v0.4.0 & PyPI README.md with zero broken relative markdown links
  const pyproject = readFileSync(path.join(root, "sdk/python/pyproject.toml"), "utf8");
  assert.match(pyproject, /^version\s*=\s*"0\.4\.0"$/m);
  const pyInit = readFileSync(
    path.join(root, "sdk/python/bitcoin_stratigraphy_enterprise/__init__.py"),
    "utf8",
  );
  assert.match(pyInit, /^__version__\s*=\s*"0\.4\.0"$/m);
  const pyReadmePath = path.join(root, "sdk/python/README.md");
  assert.ok(existsSync(pyReadmePath), "sdk/python/README.md must exist");
  const pyReadme = readFileSync(pyReadmePath, "utf8");
  assert.ok(!/\]\(\.\.?\//.test(pyReadme), "sdk/python/README.md must not contain relative markdown links");

  // 3. Root README.md 7-route PB-1–PB-6 + 51-server Stratum parity
  const rootReadme = readFileSync(path.join(root, "README.md"), "utf8");
  for (const token of [
    "/api/v1/guard/context/verify",
    "/api/v1/guard/manifest/pin",
    "/api/v1/guard/manifest/verify",
    "/api/v1/guard/pqc/attest",
    "/api/v1/guard/preflight/seal",
    "/api/v1/witness/mandate/seal",
    "/api/v1/stratum/drift/query",
    "/api/v1/stratum/servers",
    "public_server_id",
    "@bitcoinstratigraphy/verify",
    "/blog/zero-custody-ai-agent-security-six-layer-moat-pb1-pb6/",
  ]) {
    assert.ok(rootReadme.includes(token), `Root README.md missing required token: ${token}`);
  }

  // 4. Vault invariants strictly untouched
  const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
  const { registerPaycheckDiscoveryRoutes } = await load("routes/paycheck-discovery");
  const { registerMcpDriftStratumRoutes } = await load("routes/mcp-drift-stratum");
  const { GENESIS_LEAF_SHA256 } = await load("lib/mcp-drift-stratum");
  const { parse: parseYaml } = createRequire(
    path.join(root, "artifacts/api-server/package.json"),
  )("yaml");

  const key = generateKeyPairSync("ed25519").privateKey;
  const app = express();
  registerX402DiscoveryRoutes(app, {
    X402_PAY_TO: "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db",
    X402_NETWORK: "eip155:8453",
  });
  registerPaycheckDiscoveryRoutes(app);
  registerMcpDriftStratumRoutes(app, key, {}, {}, { logPath: DEFAULT_STRATUM_LOG_PATH });

  const srv = app.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => {
    srv.closeAllConnections?.();
    srv.close();
  });
  const base = `http://127.0.0.1:${srv.address().port}`;

  const x402Text = await (await fetch(`${base}/.well-known/x402.json`)).text();
  assert.equal(Buffer.byteLength(x402Text, "utf8"), 15037);
  assert.equal(JSON.parse(x402Text).resources.length, 7);

  const oasCompact = JSON.stringify(
    parseYaml(readFileSync(path.join(root, "lib/api-spec/openapi.yaml"), "utf8")),
  );
  assert.equal(Buffer.byteLength(oasCompact, "utf8"), 296697);

  const paycheck = await (await fetch(`${base}/.well-known/paycheck.json`)).json();
  assert.equal(paycheck.endpoints.length, 4);

  const bundle = readFileSync(
    path.join(root, "artifacts/bitcoin-stratigraphy-dashboard/public/static/bs-verify.mjs"),
    "utf8",
  );
  assert.equal(Buffer.byteLength(bundle, "utf8"), 49252);
  assert.ok(!bundle.includes("fetch("));

  const head = await (await fetch(`${base}/api/v1/stratum/head`)).json();
  assert.equal(head.tracked_public_servers, 51);
  assert.equal(head.genesis_leaf_sha256, GENESIS_LEAF_SHA256);
});
