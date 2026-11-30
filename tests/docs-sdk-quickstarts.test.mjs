import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { tsImport } from "tsx/esm/api";
import express from "../artifacts/bitcoin-stratigraphy-dashboard/node_modules/express/index.js";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";

const root = path.resolve(import.meta.dirname, "..");
const dashboard = path.join(root, "artifacts/bitcoin-stratigraphy-dashboard");
const publicRoot = path.join(root, "artifacts/api-server/src/public");
const read = (file) => readFile(path.join(root, file), "utf8");
const { registerDocsRoutes } = await tsImport("../artifacts/api-server/src/routes/docs.ts", import.meta.url);
const { enterpriseSeoPlugin } = await tsImport("../artifacts/bitcoin-stratigraphy-dashboard/enterprise-seo-plugin.ts", import.meta.url);
const template = await readFile(path.join(dashboard, "index.html"), "utf8");
const render = (route) => enterpriseSeoPlugin().transformIndexHtml.handler(template, { path: route });
const sourcePaths = ["sdk/typescript", "sdk/agent-yield", "sdk/python", "sdk/python/mcp-client"];
let server, origin, directory;

before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "docs-sdk-"));
  for (const route of ["sandbox", "security"]) {
    await mkdir(path.join(directory, route));
    await writeFile(path.join(directory, route, "index.html"), render(`/${route}`));
  }
  for (const name of ["covenant-21-floor.json", "covenant-21-floor.json.ots"])
    await cp(path.join(dashboard, "public", name), path.join(directory, name));
  const app = express();
  registerDocsRoutes(app, publicRoot);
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
  if (directory) await rm(directory, { recursive: true, force: true });
});

for (const route of ["/docs", "/cookbooks"]) {
  test(`${route} serves all source SDKs and live Sandbox/Security navigation`, async () => {
    const response = await fetch(origin + route);
    assert.equal(response.status, 200);
    const html = await response.text();
    for (const target of ["/sandbox", "/security"]) {
      assert.ok(html.includes(`href="${target}"`));
      const destination = await fetch(origin + target);
      assert.equal(destination.status, 200);
      assert.doesNotMatch(await destination.text(), /404 Page Not Found/);
    }
    for (const source of sourcePaths) {
      assert.ok(html.includes(`https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/tree/main/${source}`));
      assert.ok((await read(`${source}/README.md`)).length > 0);
    }
    for (const distribution of ["@bitcoin-stratigraphy/sdk", "@bitcoinstratigraphy/agent-yield", "bitcoin-stratigraphy-enterprise", "bitcoin-stratigraphy-mcp-client"])
      assert.ok(html.includes(distribution));
    assert.match(html, /public npm\/PyPI package publishing is staged next/i);
    const visible = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    assert.doesNotMatch(visible, /(?:npm|pnpm|yarn)\s+(?:install|add)\s+["']?@bitcoin(?:-stratigraphy|stratigraphy)\//i);
    assert.doesNotMatch(visible, /pip(?:3)?\s+install\s+["']?bitcoin-stratigraphy-/i);
  });

  test(`${route} reuses the shipped five-line SDK APIs and honest trust boundaries`, async () => {
    const html = await (await fetch(origin + route)).text();
    for (const [language, sdk] of [["python", "sdk/python"], ["typescript", "sdk/typescript"]]) {
      const snippet = html.match(new RegExp(`<code class="language-${language}">([\\s\\S]*?)<\\/code>`))?.[1];
      assert.ok(snippet);
      assert.equal(snippet.split("\n").length, 5);
      assert.ok((await read(`${sdk}/README.md`)).includes(snippet), "must match the shipped SDK README verbatim");
    }
    const text = html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
    for (const claim of [
      "server Ed25519 signatures authenticate tool description SHA-256 hashes",
      "whole-manifest SHA-256 and live tool input-schema integrity are enforced locally only when optional caller pins are supplied",
      "2100 bps", "jwks.json", "integrity.json", "covenant.json",
      "expectedManifestSha256", "expectedToolSchemaHashes",
      "expected_manifest_sha256", "expected_tool_schema_hashes",
      "canonical UTF-8 JSON locally", "next_action", "before one authorized retry",
      "in-memory only", "not independent issuer trust",
    ]) assert.ok(text.includes(claim), claim);
  });
}

test("security serves the binary proof with an adjacent verification hint and real confirmed status", async () => {
  const html = await (await fetch(origin + "/security")).text();
  const hint = "Binary OpenTimestamps proof (application/octet-stream) — verify with ots verify covenant-21-floor.json.ots or drop both files onto opentimestamps.org.";
  assert.ok(html.includes(hint));
  assert.match(html, /covenant-21-floor\.json\.ots<\/code><\/a><p class="sec-ots-hint">/);
  assert.match(html, /confirmed Bitcoin inclusion at block 978143/);
  assert.match(html, /not full-node chain validation/);
  const response = await fetch(origin + "/covenant-21-floor.json.ots");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /application\/octet-stream/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 31).toString("hex"), "004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294");
});

test("historical logs and covenant remain byte-identical to their independent pinned hashes", async () => {
  for (const [file, digest] of [
    ["opus-max-audit-log-2026.txt", "0af222f2cdce3f8681b2270217f1d7c9a166b852fc5ef444400a37fa663c68da"],
    ["regression-verification-2026-11-29.txt", "14e535e462acc495cf70fefd59987781cc2be6d785ed11f42e16b946bc6fba61"],
    ["covenant-21-floor.json", "9865433d5dda26ac28d8a5b7821be21226b9ed1f3546eae30963f9190941537f"],
  ]) {
    const bytes = await readFile(path.join(dashboard, "public", file));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), digest, file);
  }
});
