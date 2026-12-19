// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { DEFAULT_STRATUM_LOG_PATH } from "../scripts/seed-public-mcp-stratum.mjs";

const root = path.resolve(import.meta.dirname, "..");
const express = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("express");
const { parse: parseYaml } = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("yaml");

const load = (name) =>
  tsImport(`../artifacts/api-server/src/${name}.ts`, import.meta.url);

const GENESIS_LEAF_SHA256 =
  "11c8f39a61ba8c4e9d9bdd4922f7688f4e3967dc18a2e96fbd0beed065a40005";

test("Move 3A: daily-stratum-snapshot.yml contract, fail-closed verify-stratum-ledger.mjs & Vault invariants", async (t) => {
  // 1. Workflow file contract & least-privilege security hygiene
  const wfPath = path.join(root, ".github/workflows/daily-stratum-snapshot.yml");
  assert.ok(existsSync(wfPath), ".github/workflows/daily-stratum-snapshot.yml must exist");
  const wfRaw = readFileSync(wfPath, "utf8");
  const wf = parseYaml(wfRaw);

  assert.equal(wf.name, "Daily PB-6 Public MCP Drift Stratum Heartbeat");
  assert.equal(wf.on.schedule[0].cron, "0 6 * * *");
  assert.ok(wf.on.workflow_dispatch?.inputs?.dry_run);
  assert.ok(wf.on.workflow_dispatch?.inputs?.max_servers);
  assert.deepEqual(wf.permissions, { contents: "write", issues: "write" });
  assert.equal(wf.concurrency.cancel_in_progress ?? wf.concurrency["cancel-in-progress"], false);

  const pnpmSetupStep = wf.jobs.snapshot.steps.find(
    (step) => typeof step.uses === "string" && step.uses.startsWith("pnpm/action-setup@"),
  );
  assert.ok(pnpmSetupStep, "Workflow must include pnpm/action-setup step");
  assert.match(
    String(pnpmSetupStep.with?.version ?? ""),
    /^\d+\.\d+\.\d+$/,
    "pnpm/action-setup step must pin an explicit semver version",
  );

  assert.ok(wfRaw.includes("scripts/seed-public-mcp-stratum.mjs"));
  assert.ok(wfRaw.includes("scripts/verify-stratum-ledger.mjs"));
  assert.ok(
    wfRaw.includes(
      "git add -- artifacts/api-server/src/data/public-mcp-stratum.jsonl artifacts/api-server/src/data/public-mcp-stratum-meta.json",
    ),
    "Workflow must stage ONLY path-scoped Stratum data files",
  );
  assert.ok(!/git\s+add\s+(-A|--all|\.)\b/.test(wfRaw), "Workflow must NEVER run git add -A / git add .");
  assert.ok(
    !/(ghp_|github_pat_|sk_live_|npm_|pypi-|AKIA[0-9A-Z]{16})/.test(wfRaw),
    "Workflow must contain zero hardcoded secrets or tokens",
  );

  // 2. Standalone zero-dependency scripts/verify-stratum-ledger.mjs passes live baseline
  const verifierScript = path.join(root, "scripts/verify-stratum-ledger.mjs");
  const out = execFileSync(process.execPath, [verifierScript], { encoding: "utf8" }).trim();
  const parsed = JSON.parse(out);
  assert.ok(
    parsed.tracked_public_servers >= 51,
    `Expected tracked_public_servers >= 51, got ${parsed.tracked_public_servers}`,
  );
  assert.ok(parsed.stratum_log_length >= 51);
  assert.equal(parsed.genesis_leaf_sha256, GENESIS_LEAF_SHA256);
  assert.match(parsed.latest_leaf_sha256, /^[a-f0-9]{64}$/);
  assert.match(parsed.stratum_merkle_root_sha256, /^[a-f0-9]{64}$/);

  // 3. Fail-closed check: tampering with a copied ledger causes non-zero exit
  const tmpDir = mkdtempSync(path.join(tmpdir(), "pb6-wf-verify-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));
  const badLog = path.join(tmpDir, "public-mcp-stratum.jsonl");
  const badMeta = path.join(tmpDir, "public-mcp-stratum-meta.json");
  copyFileSync(DEFAULT_STRATUM_LOG_PATH, badLog);
  copyFileSync(
    path.join(root, "artifacts/api-server/src/data/public-mcp-stratum-meta.json"),
    badMeta,
  );
  const lines = readFileSync(badLog, "utf8").trim().split("\n");
  lines[0] = lines[0].replace(GENESIS_LEAF_SHA256, "0".repeat(64));
  writeFileSync(badLog, `${lines.join("\n")}\n`, "utf8");
  assert.throws(
    () => execFileSync(process.execPath, [verifierScript, "--log-path", badLog], { stdio: "pipe" }),
    /Command failed/,
  );

  // 4. Vault invariants strictly untouched
  const { registerX402DiscoveryRoutes } = await load("routes/x402-discovery");
  const { registerPaycheckDiscoveryRoutes } = await load("routes/paycheck-discovery");
  const { registerMcpDriftStratumRoutes } = await load("routes/mcp-drift-stratum");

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

  const paycheck = await (await fetch(`${base}/.well-known/paycheck.json`)).json();
  assert.equal(paycheck.endpoints.length, 4);

  const bundle = readFileSync(
    path.join(root, "artifacts/bitcoin-stratigraphy-dashboard/public/static/bs-verify.mjs"),
    "utf8",
  );
  assert.equal(Buffer.byteLength(bundle, "utf8"), 49252);
  assert.ok(!bundle.includes("fetch("));
});
