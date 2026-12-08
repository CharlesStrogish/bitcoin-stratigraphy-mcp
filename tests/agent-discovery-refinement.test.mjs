import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { agentDiscoveryHeaders } from "../artifacts/bitcoin-stratigraphy-dashboard/agent-discovery-headers.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const json = (file) => JSON.parse(read(file));
const require = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const { parse } = require("yaml");
const origin = "https://bitcoinstratigraphy.com";
const guardPaths = ["/v1/guard/context/verify", "/v1/guard/manifest/pin", "/v1/guard/manifest/verify"];
const provenance = "Three registry packages (bitcoin-stratigraphy-enterprise, bitcoin-stratigraphy-mcp-client, and @bitcoinstratigraphy/agent-yield) ship via GitHub Actions OIDC Trusted Publishing with cryptographic build provenance attestations; @bitcoin-stratigraphy/sdk ships under 2FA-locked npm publishing with zero long-lived registry tokens.";

test("OpenAPI guard server/path composition resolves every existing paid guard unambiguously", () => {
  const spec = parse(read("lib/api-spec/openapi.yaml"));
  for (const path of guardPaths) {
    const item = spec.paths[path];
    assert.ok(item.post);
    const servers = item.post.servers ?? item.servers ?? spec.servers;
    for (const server of servers) {
      const base = new URL(server.url, origin).href.replace(/\/$/, "");
      assert.equal(base + path, origin + "/api" + path);
    }
  }
});

test("passive discovery agrees on 20-tool capacity, four published clients and three guard URLs", () => {
  const plugin = json(".well-known/ai-plugin.json")["x-agent-discovery"];
  const config = json(".well-known/mcp-configuration.json");
  assert.equal(plugin.tool_count, 20);
  assert.equal(config.mcp.capabilities.tools.count, 18);
  assert.equal(config.mcp.capabilities.tools.platform_count, 20);
  assert.equal(new Set([
    ...config.mcp.capabilities.tools.namespaces,
    ...config.mcp.capabilities.tools.optional_namespaces,
  ]).size, 6);
  assert.equal(config.tools.length, 18, "preserve the canonical runtime catalog");
  const capacityNames = [
    ...config.tools.map((tool) => tool.name),
    ...config.mcp.capabilities.tools.optional_tools,
  ];
  assert.equal(new Set(capacityNames).size, 20);
  assert.deepEqual(capacityNames.sort(),
    plugin.tools.map((tool) => tool.name).sort());
  assert.equal(json("glama.json").toolCount, 19);
  assert.deepEqual(plugin.guard_routes.map(({ method, url }) => {
    assert.equal(method, "POST");
    return url;
  }), guardPaths.map((path) => origin + "/api" + path));
  assert.deepEqual(plugin.client_packages.map(({ name, version }) => [name, version]), [
    ["bitcoin-stratigraphy-enterprise", "0.3.0"],
    ["bitcoin-stratigraphy-mcp-client", "0.1.0"],
    ["@bitcoin-stratigraphy/sdk", "0.1.0"],
    ["@bitcoinstratigraphy/agent-yield", "0.4.0"],
  ]);
  for (const file of [
    "artifacts/bitcoin-stratigraphy-dashboard/public/llms.txt",
    "artifacts/bitcoin-stratigraphy-dashboard/public/llms-full.txt",
    "artifacts/api-server/src/public/.well-known/llms.txt",
  ]) {
    const text = read(file);
    for (const { name, version, registry_url, install } of plugin.client_packages) {
      assert.ok(text.includes(name), file);
      assert.ok(text.includes(version), file);
      assert.ok(text.includes(registry_url), file);
      assert.ok(text.includes(install), file);
    }
    for (const path of guardPaths) assert.ok(text.includes("/api" + path), file);
  }
});

test("text discovery headers declare UTF-8 and public noncredentialed CORS without changing other routes", () => {
  for (const route of ["/llms.txt", "/llms-full.txt", "/robots.txt", "/sitemap.xml", "/unrelated"]) {
    const headers = new Map([["Access-Control-Allow-Credentials", "true"]]);
    let next = 0;
    agentDiscoveryHeaders({ url: route + "?cache=1" }, {
      setHeader: (key, value) => headers.set(key, value),
      removeHeader: (key) => headers.delete(key),
    }, () => next++);
    assert.equal(next, 1);
    if (route === "/unrelated") {
      assert.deepEqual([...headers], [["Access-Control-Allow-Credentials", "true"]]);
    } else {
      assert.equal(headers.get("Content-Type"), route === "/sitemap.xml"
        ? "application/xml; charset=utf-8" : "text/plain; charset=utf-8");
      assert.equal(headers.get("Access-Control-Allow-Origin"), "*");
      assert.equal(headers.has("Access-Control-Allow-Credentials"), false);
    }
  }
});

test("SDK provenance copy names the three OIDC packages and the distinct 2FA npm publication", () => {
  for (const file of [
    "README.md", "cookbooks/README.md",
    "artifacts/api-server/src/public/docs/index.html",
    "artifacts/api-server/src/public/cookbooks/index.html",
    "artifacts/bitcoin-stratigraphy-dashboard/src/pages/developers.tsx",
  ]) assert.ok(read(file).includes(provenance), file);
});
