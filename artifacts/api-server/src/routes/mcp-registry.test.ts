// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import {
  buildOfficialRegistryServerJson,
  OFFICIAL_REGISTRY_SCHEMA,
  parseMcpRegistryAuthPublicKey,
} from "../lib/mcp-registry-manifest";
import { CANONICAL_ORIGIN, RELEASE_VERSION } from "../lib/public-site";
import { buildSep2127Discovery } from "../lib/sep2127-discovery";
import { apiRootAliases } from "../middleware/apiRootAliases";
import { redirectLegacyDomain } from "../middleware/canonicalDomain";
import { registerPublicCors } from "../middleware/publicCors";
import { registerMcpRegistryRoutes } from "./mcp-registry";

const root = path.resolve(process.cwd(), "../..");
const publicKey = generateKeyPairSync("ed25519").publicKey;
const canonicalKey = Buffer.from(
  publicKey.export({ format: "jwk" }).x!,
  "base64url",
).toString("base64");

// Fetch may discard a supplied Host header; use real HTTP for redirect checks.
function legacyHostRequest(url: string, method = "GET") {
  return new Promise<{
    status: number;
    headers: Headers;
    text(): Promise<string>;
  }>((resolve, reject) => {
    const req = request(
      url,
      {
        method,
        headers: {
          Host: "old.replit.app",
          Origin: CANONICAL_ORIGIN,
          "If-None-Match": "*",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => {
          const headers = new Headers();
          for (const [name, value] of Object.entries(res.headers))
            if (value !== undefined)
              headers.set(
                name,
                Array.isArray(value) ? value.join(", ") : value,
              );
          resolve({
            status: res.statusCode!,
            headers,
            text: async () => Buffer.concat(chunks).toString(),
          });
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function serve(t: TestContext, readKey: () => string | undefined) {
  const app = express();
  registerMcpRegistryRoutes(app, readKey);
  app.use(redirectLegacyDomain);
  app.use(apiRootAliases);
  registerPublicCors(app);
  app.get("/old-discovery", (_req, res) => res.json({ unchanged: true }));
  app.use((_req, res) =>
    res.status(404).type("html").send("<html>fallback</html>"),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("root registry file matches the DRY builder byte-for-byte and shared public identity", () => {
  const document = buildOfficialRegistryServerJson();
  const bytes = readFileSync(path.join(root, "server.json"), "utf8");
  assert.equal(bytes, JSON.stringify(document, null, 2) + "\n");
  assert.deepEqual(JSON.parse(bytes), document);
  assert.equal(document.$schema, OFFICIAL_REGISTRY_SCHEMA);
  assert.equal(
    document.$schema,
    "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
  );
  assert.equal(document.name, "com.bitcoinstratigraphy/mcp");
  assert.equal(document.version, RELEASE_VERSION);
  assert.ok(document.description.length <= 100);
  const { $schema: _schema, remotes, ...identity } = document;
  const card = buildSep2127Discovery().serverCard;
  const { $schema: _cardSchema, remotes: _cardRemotes, ...cardIdentity } = card;
  assert.deepEqual(identity, cardIdentity);
  assert.deepEqual(remotes, [
    { type: "streamable-http", url: `${CANONICAL_ORIGIN}/mcp` },
  ]);
  assert.equal(new URL(remotes[0]!.url).protocol, "https:");
  assert.deepEqual(
    Object.keys(document).sort(),
    [
      "$schema",
      "name",
      "title",
      "description",
      "version",
      "websiteUrl",
      "remotes",
    ].sort(),
  );
  assert.doesNotMatch(
    bytes,
    /secret|private|credential|localhost|127\.0\.0\.1|token|compliant/i,
  );
  remotes[0]!.url = "https://example.invalid";
  assert.equal(
    buildOfficialRegistryServerJson().remotes[0]!.url,
    `${CANONICAL_ORIGIN}/mcp`,
  );
});

test("public key parser accepts canonical raw public key with exterior whitespace", () => {
  assert.equal(
    parseMcpRegistryAuthPublicKey(` \n${canonicalKey}\t`),
    `v=MCPv1; k=ed25519; p=${canonicalKey}\n`,
  );
});

const invalidKeys = {
  unset: undefined,
  empty: "",
  whitespace: " \n\t",
  malformed: "!".repeat(43) + "=",
  unpadded: canonicalKey.slice(0, -1),
  short: Buffer.alloc(31).toString("base64"),
  long: Buffer.alloc(33).toString("base64"),
  pem: publicKey.export({ format: "pem", type: "spki" }).toString(),
  privatePem:
    "-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----",
  internalWhitespace: canonicalKey.slice(0, 10) + "\n" + canonicalKey.slice(10),
  urlSafe: "_".repeat(43) + "=",
  noncanonicalPadBits: "A".repeat(42) + "B=",
};
for (const [name, value] of Object.entries(invalidKeys)) {
  test(`registry HTTP auth fails closed for ${name}`, async (t) => {
    assert.equal(parseMcpRegistryAuthPublicKey(value), null);
    const base = await serve(t, () => value);
    const r = await fetch(`${base}/.well-known/mcp-registry-auth`, {
      redirect: "manual",
    });
    assert.equal(r.status, 404);
    assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
    assert.equal(r.headers.get("location"), null);
    assert.equal(await r.text(), "MCP registry HTTP auth not configured\n");
    const head = await fetch(`${base}/.well-known/mcp-registry-auth`, {
      method: "HEAD",
    });
    assert.equal(head.status, 404);
    assert.equal(await head.text(), "");
  });
}

test("manifest GET/HEAD/OPTIONS and weak, strong, wildcard ETags work on both aliases", async (t) => {
  const base = await serve(t, () => undefined);
  const expected =
    JSON.stringify(buildOfficialRegistryServerJson(), null, 2) + "\n";
  let sharedEtag: string | null = null;
  for (const route of ["/server.json", "/api/server.json"]) {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      const r = await fetch(base + route, {
        method,
        headers: { Origin: CANONICAL_ORIGIN },
      });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("access-control-allow-origin"), "*");
      assert.equal(
        r.headers.get("access-control-allow-methods"),
        "GET, HEAD, OPTIONS",
      );
      assert.equal(r.headers.get("access-control-expose-headers"), "ETag");
      assert.equal(r.headers.get("access-control-allow-credentials"), null);
      if (method !== "OPTIONS") {
        assert.equal(
          r.headers.get("content-type"),
          "application/json; charset=utf-8",
        );
        assert.equal(r.headers.get("cache-control"), "public, max-age=3600");
        const etag = r.headers.get("etag");
        assert.match(etag!, /^"[0-9a-f]{64}"$/);
        sharedEtag ??= etag;
        assert.equal(etag, sharedEtag);
      }
      assert.equal(await r.text(), method === "GET" ? expected : "");
    }
    for (const method of ["GET", "HEAD"]) {
      for (const validator of [
        sharedEtag!,
        `W/${sharedEtag}`,
        "*",
        `"other", ${sharedEtag}`,
      ]) {
        const r = await fetch(base + route, {
          method,
          headers: { "If-None-Match": validator, "Cache-Control": "no-cache" },
        });
        assert.equal(r.status, 304);
        assert.equal(await r.text(), "");
        assert.equal(r.headers.get("etag"), sharedEtag);
      }
    }
    assert.equal(
      (await fetch(base + route, { headers: { "If-None-Match": '"miss"' } }))
        .status,
      200,
    );
  }
});

test("configured registry auth is exact, no-store and never redirects, including aliases and legacy hosts", async (t) => {
  let key: string | undefined = canonicalKey;
  const base = await serve(t, () => key);
  for (const route of [
    "/.well-known/mcp-registry-auth",
    "/api/.well-known/mcp-registry-auth",
  ]) {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      const r = await legacyHostRequest(base + route, method);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("location"), null);
      assert.equal(r.headers.get("access-control-allow-origin"), "*");
      assert.equal(
        r.headers.get("access-control-allow-methods"),
        "GET, HEAD, OPTIONS",
      );
      if (method !== "OPTIONS") {
        assert.equal(
          r.headers.get("content-type"),
          "text/plain; charset=utf-8",
        );
        assert.equal(r.headers.get("cache-control"), "no-store");
        assert.equal(r.headers.get("etag"), null);
      }
      assert.equal(
        await r.text(),
        method === "GET" ? `v=MCPv1; k=ed25519; p=${canonicalKey}\n` : "",
      );
    }
  }
  key = undefined;
  assert.equal(
    (await fetch(`${base}/.well-known/mcp-registry-auth`)).status,
    404,
  );
  const legacy = await legacyHostRequest(`${base}/old-discovery`);
  assert.equal(legacy.status, 301);
  assert.deepEqual(await (await fetch(`${base}/old-discovery`)).json(), {
    unchanged: true,
  });
});

test("API artifact explicitly owns the two new root routes", () => {
  const toml = readFileSync(
    path.join(root, "artifacts/api-server/.replit-artifact/artifact.toml"),
    "utf8",
  );
  const apiService = toml.split("[[services]]")[1]!;
  assert.match(apiService, /name = "API Server"/);
  const paths = apiService.match(/^paths = (.+)$/m)![1]!;
  assert.ok(JSON.parse(paths).includes("/server.json"));
  assert.ok(JSON.parse(paths).includes("/.well-known/mcp-registry-auth"));
});
