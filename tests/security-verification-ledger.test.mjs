// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import express from "../artifacts/bitcoin-stratigraphy-dashboard/node_modules/express/index.js";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";
import { registerNavigationApi } from "../scripts/site-navigation-api.mjs";
import { tsImport } from "tsx/esm/api";

const dashboard = new URL("../artifacts/bitcoin-stratigraphy-dashboard/", import.meta.url);
const load = (file) => readFile(new URL(file, dashboard), "utf8");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const historicalHash = "0af222f2cdce3f8681b2270217f1d7c9a166b852fc5ef444400a37fa663c68da";
const metadata = JSON.parse(await load("src/lib/security-regression-artifact.json"));
const snapshotBytes = await readFile(new URL(`public/${metadata.filename}`, dashboard));
const fields = Object.fromEntries(snapshotBytes.toString("utf8").trim().split("\n")
  .filter(Boolean).map((line) => {
    const equals = line.indexOf("=");
    assert.ok(equals > 0);
    return [line.slice(0, equals), line.slice(equals + 1)];
  }));
const endpoints = [
  "/.well-known/integrity.json", "/server.json", "/.well-known/mcp-registry-auth",
  "/.well-known/agent-card.json", "/.well-known/jwks.json",
  "/api/v1/compliance/revocation-snapshot", "/static/verify.html", "/sandbox",
];
const { enterpriseSeoPlugin } = await tsImport(
  "../artifacts/bitcoin-stratigraphy-dashboard/enterprise-seo-plugin.ts", import.meta.url,
);
const template = await load("index.html");
const render = (route) => enterpriseSeoPlugin().transformIndexHtml.handler(template, { path: route });
const html = render("/security");
let directory, server, origin, cleanup;
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "security-ledger-"));
  for (const folder of ["security", "sandbox", "static"])
    await mkdir(path.join(directory, folder), { recursive: true });
  await writeFile(path.join(directory, "index.html"), "UNCHANGED SPA");
  await writeFile(path.join(directory, "security/index.html"), html);
  await writeFile(path.join(directory, "sandbox/index.html"), render("/sandbox"));
  for (const filename of [metadata.filename, "opus-max-audit-log-2026.txt", "static/verify.html"])
    await copyFile(new URL(`public/${filename}`, dashboard), path.join(directory, filename));
  const app = express();
  cleanup = await registerNavigationApi(app);
  app.use(createFrontendApp({ publicDirectory: directory }));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  cleanup?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("security ledger preserves the historical audit bytes, displayed hash and report wording", async () => {
  const historicalBytes = await readFile(new URL("public/opus-max-audit-log-2026.txt", dashboard));
  assert.equal(hash(historicalBytes), historicalHash);
  const historicalMetadata = JSON.parse(await load("src/lib/security-audit-artifact.json"));
  assert.equal(historicalMetadata.sha256, historicalHash);
  assert.ok(html.includes(historicalHash));
  const source = await load("src/pages/security-content.tsx");
  for (const [start, end, expected] of [
    ['<section id="executive-summary"', '<section id="machine-readable-verification"', "85272bfea1f65ac94b19eb48a884b66b26cb96deeec3efbb09d9096f95a16f06"],
    ['<section id="enterprise-deployment"', '<aside className="panel mf-end"', "0713d7935eac29cd2b9324d4f4ea0af2888dc3976a029ae154fa5c0362bd911e"],
  ]) assert.equal(hash(source.slice(source.indexOf(start), source.indexOf(end)).trimEnd()), expected);
});

test("regression snapshot records real baseline command outcomes without a circular artifact or commit hash", () => {
  assert.equal(hash(snapshotBytes), metadata.sha256);
  assert.equal(fields.verified_baseline_commit, "6617ed0c29f21a851d7b7fafc448c8827df54f60");
  assert.equal(metadata.baselineCommit, fields.verified_baseline_commit);
  assert.equal(fields.generated_at_utc, metadata.generatedAtUtc);
  assert.match(fields.generated_at_utc, /^2026-11-29T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(fields.snapshot_date, "2026-11-29");
  assert.equal(fields.status, "PASS");
  assert.ok(!snapshotBytes.toString("utf8").includes(metadata.sha256), "file must not contain its own SHA-256");
  const counts = { node: 1186, python: 280, pipeline: 28 };
  for (const [suite, count] of Object.entries(counts)) {
    assert.equal(Number(fields[`${suite}.tests`]), count);
    assert.equal(Number(fields[`${suite}.pass`]), count);
    for (const key of ["fail", "cancelled", "skipped", "exit_code"])
      assert.equal(fields[`${suite}.${key}`], "0");
  }
  assert.equal(Number(fields.automated_tests_total), metadata.totalTests);
  assert.equal(metadata.totalTests, Object.values(counts).reduce((a, b) => a + b, 0));
  assert.equal(Number(fields["pipeline.coverage_percent"]), 100);
  for (const gate of ["typecheck", "build", "responsive"]) {
    assert.equal(fields[`${gate}.exit_code`], "0");
    assert.equal(fields[`${gate}.checks_passed`], "1");
    assert.equal(fields[`${gate}.checks_failed`], "0");
    assert.ok(fields[`${gate}.command`]);
  }
  assert.equal(fields["node.command"], "pnpm test");
  assert.equal(fields["python.command"], "pnpm test:python");
  assert.equal(fields["pipeline.command"], "pnpm test:pipeline");
  assert.equal(fields["responsive.findings"], "0");
  assert.deepEqual(endpoints.map((_, index) => fields[`verification_endpoint.${index + 1}`]), endpoints);
  assert.equal(fields.historical_artifact_sha256, historicalHash);
  assert.match(fields.notice, /strictly separate from the historical 1,064-test audit/);
  assert.match(fields.later_changes_note, /verified separately/);
});

test("security initial HTML adds both ledger sections and Contents anchors above the unchanged historical sections", () => {
  const ids = [
    "live-verification-surfaces", "current-regression-snapshot",
    "executive-summary", "audit-results", "fiduciary-armor", "fiduciary-oracle",
    "high-frequency-engine", "machine-readable-verification", "enterprise-deployment",
  ];
  for (const id of ids) {
    assert.ok(html.includes(`href="#${id}"`), id);
    assert.ok(html.includes(`id="${id}"`), id);
  }
  const positions = ids.map((id) => html.indexOf(`id="${id}"`));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
  assert.ok(html.includes("Live Verification Surfaces (Verify, Don&#x27;t Trust)"));
  assert.ok(html.includes("Current Automated Regression Snapshot (2026-11-29)"));
  assert.ok(html.includes("1,494 automated test executions passing"));
  assert.ok(html.includes(metadata.baselineCommit));
  assert.ok(html.includes("Historical Audit Log (1,064-test scope)"));
  const sectionC = html.slice(html.indexOf('id="machine-readable-verification"'), html.indexOf('id="enterprise-deployment"'));
  assert.ok(sectionC.includes(metadata.filename));
  assert.ok(sectionC.includes(metadata.sha256));
  assert.ok(sectionC.includes("opus-max-audit-log-2026.txt"));
  assert.ok(sectionC.includes(historicalHash));
  for (const endpoint of endpoints) assert.ok(html.includes(`href="${endpoint}"`), endpoint);
});

test("security HTTP 200 and downloadable artifact bytes match both rendered SHA-256 references", async () => {
  for (const route of ["/security", "/security/"]) {
    const response = await fetch(origin + route, { redirect: "manual" });
    assert.equal(response.status, 200);
    const document = await response.text();
    const advertised = [...document.matchAll(/data-regression-sha256="([0-9a-f]{64})"/g)].map((match) => match[1]);
    assert.deepEqual(advertised, [metadata.sha256, metadata.sha256]);
    const artifact = await fetch(`${origin}/${metadata.filename}`, { redirect: "manual" });
    assert.equal(artifact.status, 200);
    assert.equal(hash(Buffer.from(await artifact.arrayBuffer())), metadata.sha256);
  }
  const historical = await fetch(origin + "/opus-max-audit-log-2026.txt");
  assert.equal(historical.status, 200);
  assert.equal(hash(Buffer.from(await historical.arrayBuffer())), historicalHash);
});

test("every live verification link resolves through real read-only handlers or the actual public verifier", async () => {
  for (const endpoint of endpoints) {
    const response = await fetch(origin + endpoint, { redirect: "manual" });
    assert.equal(response.status, 200, endpoint);
    const body = await response.text();
    assert.ok(body.length > 0, endpoint);
    if (endpoint === "/.well-known/mcp-registry-auth")
      assert.match(body, /^v=MCPv1; k=ed25519; p=[A-Za-z0-9+/]{43}=\n$/);
    else if (endpoint !== "/sandbox" && endpoint !== "/static/verify.html")
      assert.doesNotThrow(() => JSON.parse(body), endpoint);
  }
});

test("ledger cards use two desktop columns, one mobile column, wrapping hashes and the existing sticky Contents rail", async () => {
  const css = await load("src/pages/security.css");
  const shared = await load("src/pages/manifesto.css");
  assert.match(css, /\.sec-verification-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /@media \(max-width: 767px\)\s*\{\s*\.sec-verification-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.sec-artifact code\s*\{[^}]*overflow-wrap:\s*anywhere|\.sec-artifact a,\s*\.sec-artifact code\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(shared, /\.mf-toc\s*\{[^}]*position:\s*sticky/);
  // The full site audit drives the actual production page at 375px and 1440px.
  const browserAudit = await readFile(new URL("../scripts/audit-site-integrity.mjs", import.meta.url), "utf8");
  assert.ok(browserAudit.includes("responsive ? 375"));
  assert.ok(browserAudit.includes("browser.inspect(base + route, 1440"));
});
