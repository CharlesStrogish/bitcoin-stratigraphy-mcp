// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  verify,
} from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import express from "express";
import {
  A2A_DISCOVERY_PATHS,
  A2A_REGISTRY_EXTENSION_URI,
  A2A_TRUST_EXTENSION_URI,
  buildA2aDiscovery,
} from "../lib/a2a-agent-card";
import { NEUTRALITY_SHA256, NEUTRALITY_URL } from "../lib/neutrality";
import { issuerKeyId } from "../lib/article12-signature";
import { jcs } from "../lib/jcs";
import {
  CANONICAL_ORIGIN,
  RELEASE_VERSION,
  canonicalUrl,
} from "../lib/public-site";
import { apiRootAliases } from "../middleware/apiRootAliases";
import { registerPublicCors } from "../middleware/publicCors";
import { registerA2aDiscoveryRoutes } from "./a2a-discovery";
import { registerSep2127DiscoveryRoutes } from "./sep2127-discovery";

// Synthetic keys only: tests must never load/export configured private material.
const key = generateKeyPairSync("ed25519").privateKey;

async function serve(t: TestContext) {
  const app = express();
  app.use(apiRootAliases);
  registerPublicCors(app);
  registerA2aDiscoveryRoutes(app, key);
  registerSep2127DiscoveryRoutes(app);
  let gateCalls = 0;
  app.use(express.json());
  app.use((_req, res) => {
    gateCalls++;
    res.status(402).end();
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    gateCalls: () => gateCalls,
  };
}

test("A2A v1.0 card makes only honest MCP interface and capability claims", () => {
  const { agentCard: card, jwks } = buildA2aDiscovery(key);
  assert.equal(
    card.name,
    "Bitcoin Stratigraphy — Fail-Closed AI Agent Security & Post-Quantum Verification",
  );
  assert.equal(
    card.description,
    "Fail-closed AI agent security and stateless NIST FIPS 205 (SLH-DSA-SHA2-128s) post-quantum verification across 20 live MCP tools and 7 paid x402 V2 routes ($0.005–$0.018 Base USDC, zero human permission, zero API keys, OWASP ASI01/ASI04/ASI06). Interfaces are MCP and documented REST, not an A2A task messaging service.",
  );
  // Only A2A v1.0 AgentCard fields at the root.
  assert.deepEqual(Object.keys(card).sort(), [
    "capabilities", "defaultInputModes", "defaultOutputModes", "description", "documentationUrl",
    "name", "provider", "securitySchemes", "signatures", "skills", "supportedInterfaces", "version",
  ]);
  const extension = (uri: string) => {
    const found = card.capabilities.extensions.find((entry) => entry.uri === uri);
    assert.ok(found, uri);
    assert.equal(found.required, false);
    return found.params as Record<string, any>;
  };
  const trust = extension(A2A_TRUST_EXTENSION_URI);
  assert.equal(trust.url, CANONICAL_ORIGIN);
  assert.equal(trust.sampleInvocationUrl, canonicalUrl("/api/v1/guard/context/verify"));
  assert.equal(trust.neutrality_url, NEUTRALITY_URL);
  assert.equal(trust.neutrality_canonical_sha256, NEUTRALITY_SHA256);
  assert.equal(trust.links.neutrality, NEUTRALITY_URL);
  const registry = extension(A2A_REGISTRY_EXTENSION_URI);
  assert.deepEqual(registry.identity, {
    provider: "domain", domain: "bitcoinstratigraphy.com", packageName: "com.bitcoinstratigraphy.mcp",
  });
  assert.equal(registry.payment.model, "freemium");
  assert.deepEqual(registry.payment.protocols, ["x402", "stripe", "lightning-invoice"]);
  assert.deepEqual(registry.payment.rails.map((rail: { network: string; token: string }) =>
    [rail.network, rail.token]), [["base", "USDC"], ["stripe", "USD"], ["lightning", "BTC"]]);
  for (const priced of registry.payment.skills)
    assert.ok(card.skills.some((skill) => skill.id === priced.skillId), priced.skillId);
  assert.deepEqual(Object.keys(trust.skillEndpoints), card.skills.map((skill) => skill.id));
  assert.doesNotMatch(JSON.stringify(card), /liquid|taproot|aws[-_ ]|circle/i);
  assert.equal(card.version, RELEASE_VERSION);
  assert.match(
    card.version,
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
  );
  assert.deepEqual(card.provider, {
    organization: "Bitcoin Stratigraphy",
    url: CANONICAL_ORIGIN,
  });
  assert.equal(card.documentationUrl, canonicalUrl("/docs"));
  assert.deepEqual(card.supportedInterfaces, [
    {
      url: canonicalUrl("/mcp"),
      protocolBinding:
        "https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#streamable-http",
      protocolVersion: "1.0",
    },
    {
      url: canonicalUrl("/openapi.json"),
      protocolBinding: "https://spec.openapis.org/oas/v3.1.0",
      protocolVersion: "3.1.0",
    },
  ]);
  assert.equal(card.capabilities.streaming, false);
  assert.equal(card.capabilities.pushNotifications, false);
  // Not an A2A v1.0 capability field.
  assert.equal("stateTransitionHistory" in card.capabilities, false);
  assert.equal(card.capabilities.extendedAgentCard, false);
  assert.equal(card.capabilities.extensions.length, 3);
  assert.equal(
    card.capabilities.extensions[0]!.uri,
    "https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.1",
  );
  assert.equal(card.capabilities.extensions[0]!.params.extension, "a2a-x402");
  assert.equal(
    card.capabilities.extensions[0]!.params.payTo,
    "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db",
  );
  assert.deepEqual(card.defaultInputModes, ["application/json"]);
  assert.deepEqual(card.defaultOutputModes, ["application/json"]);
  assert.equal(card.securitySchemes.l402.httpAuthSecurityScheme.scheme, "L402");
  assert.equal(
    card.securitySchemes.l402.httpAuthSecurityScheme.description,
    "Bitcoin Lightning L402 capability macaroon and payment preimage (Authorization: L402 <macaroon>:<preimage>).",
  );
  assert.equal("preferredTransport" in card, false);
  assert.deepEqual(
    card.skills.map((skill) => skill.id),
    [
      "bitcoin-state-grounding",
      "opentimestamps-notarization",
      "l402-capability-delegation",
      "context-rag-injection-guard",
      "mcp-manifest-pin-guard",
      "anti-rug-pull-manifest-verify",
    ],
  );
  for (const skill of card.skills) {
    assert.deepEqual(Object.keys(skill).sort(), [
      "description",
      "examples",
      "id",
      "name",
      "tags",
    ]);
    for (const value of [
      skill.id,
      skill.name,
      skill.description,
      ...skill.tags,
      ...skill.examples,
    ])
      assert.ok(typeof value === "string" && value.length > 0);
    assert.ok(skill.tags.length);
    assert.equal(new Set(skill.examples).size, 3);
    assert.equal("inputSchema" in skill || "outputSchema" in skill, false);
  }
  const jwk = jwks.keys[0]!;
  assert.deepEqual(Object.keys(jwk).sort(), [
    "alg",
    "crv",
    "kid",
    "kty",
    "use",
    "x",
  ]);
  assert.equal(jwk.kty, "OKP");
  assert.equal(jwk.crv, "Ed25519");
  assert.equal(jwk.alg, "EdDSA");
  assert.equal(jwk.use, "sig");
  assert.match(jwk.x, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(jwk.x, "base64url").length, 32);
  assert.equal(jwk.kid, issuerKeyId(key));
  assert.equal("d" in jwk, false);
  assert.ok(
    !/PRIVATE KEY|localhost|127\.0\.0\.1/.test(JSON.stringify({ card, jwks })),
  );
});

test("A2A signing is deterministic and fails closed for non-private/non-Ed25519 keys", () => {
  assert.equal(
    JSON.stringify(buildA2aDiscovery(key)),
    JSON.stringify(buildA2aDiscovery(key)),
  );
  assert.throws(
    () => buildA2aDiscovery(createPublicKey(key)),
    /Ed25519 private key/,
  );
  assert.throws(
    () => buildA2aDiscovery(generateKeyPairSync("x25519").privateKey),
    /Ed25519 private key/,
  );
  const first = buildA2aDiscovery(key);
  first.agentCard.skills.length = 0;
  assert.equal(buildA2aDiscovery(key).agentCard.skills.length, 6);
});

test("HTTP A2A detached JWS verifies with fetched public JWKS; field/header/signature tampering fails", async (t) => {
  const { base } = await serve(t);
  const cardResponse = await fetch(base + A2A_DISCOVERY_PATHS[0]);
  const jwksResponse = await fetch(base + A2A_DISCOVERY_PATHS[1]);
  assert.equal(cardResponse.status, 200);
  assert.equal(jwksResponse.status, 200);
  const card = (await cardResponse.json()) as ReturnType<
    typeof buildA2aDiscovery
  >["agentCard"];
  const { keys } = (await jwksResponse.json()) as ReturnType<
    typeof buildA2aDiscovery
  >["jwks"];
  const { signatures, ...unsigned } = card;
  assert.equal(signatures.length, 1);
  const signature = signatures[0]!;
  assert.deepEqual(Object.keys(signature).sort(), ["protected", "signature"]);
  const header = JSON.parse(
    Buffer.from(signature.protected, "base64url").toString("utf8"),
  );
  const jwk = keys.find((candidate) => candidate.kid === header.kid);
  assert.ok(jwk);
  assert.equal("d" in jwk, false);
  assert.deepEqual(header, {
    alg: "EdDSA",
    typ: "JOSE",
    kid: jwk.kid,
    jku: canonicalUrl(A2A_DISCOVERY_PATHS[1]),
  });
  assert.equal(
    Buffer.from(signature.protected, "base64url").toString("utf8"),
    jcs(header),
  );
  const publicKey = createPublicKey({ key: jwk, format: "jwk" });
  assert.deepEqual(
    publicKey.export({ format: "der", type: "spki" }),
    createPublicKey(key).export({ format: "der", type: "spki" }),
  );
  const input = (value: unknown, protectedHeader = signature.protected) =>
    Buffer.from(
      `${protectedHeader}.${Buffer.from(jcs(value), "utf8").toString("base64url")}`,
      "ascii",
    );
  const bytes = Buffer.from(signature.signature, "base64url");
  assert.equal(bytes.length, 64);
  assert.equal(verify(null, input(unsigned), publicKey, bytes), true);
  assert.equal(
    verify(
      null,
      input({ ...unsigned, description: unsigned.description + "!" }),
      publicKey,
      bytes,
    ),
    false,
  );
  const altered = structuredClone(unsigned);
  altered.supportedInterfaces[0]!.url += "x";
  assert.equal(verify(null, input(altered), publicKey, bytes), false);
  const changedHeader = Buffer.from(jcs({ ...header, kid: "wrong" })).toString(
    "base64url",
  );
  assert.equal(
    verify(null, input(unsigned, changedHeader), publicKey, bytes),
    false,
  );
  const changedSignature = Buffer.from(bytes);
  changedSignature[0] = changedSignature[0]! ^ 1;
  assert.equal(
    verify(null, input(unsigned), publicKey, changedSignature),
    false,
  );
  assert.equal(
    verify(null, input(card), publicKey, bytes),
    false,
    "signatures must be excluded",
  );
  assert.equal(
    verify(
      null,
      Buffer.from(`${signature.protected}.${jcs(unsigned)}`),
      publicKey,
      bytes,
    ),
    false,
    "not RFC 7797 unencoded payload",
  );
  const reordered = Object.fromEntries(Object.entries(unsigned).reverse());
  assert.equal(
    verify(null, input(reordered), publicKey, bytes),
    true,
    "key ordering does not alter JCS signatures",
  );
  const catalog = (await (
    await fetch(base + "/.well-known/ai-catalog.json")
  ).json()) as { entries: { type: string; url: string; data?: unknown }[] };
  assert.deepEqual(
    catalog.entries.map((entry) => entry.type),
    ["application/mcp-server-card+json", "application/a2a-agent-card+json"],
  );
  for (const entry of catalog.entries) {
    assert.equal("data" in entry, false);
    const linked = await fetch(base + new URL(entry.url).pathname);
    assert.equal(linked.status, 200);
  }
});

for (const [index, path] of A2A_DISCOVERY_PATHS.entries()) {
  test(`${path}: public GET/HEAD, CORS, ETag, empty 304, preflight and /api alias`, async (t) => {
    const { base, gateCalls } = await serve(t);
    const headers = {
      Origin: CANONICAL_ORIGIN,
      Authorization: "Bearer synthetic-must-not-echo",
    };
    const get = await fetch(base + path, { headers });
    assert.equal(get.status, 200);
    const body = await get.text();
    assert.equal(
      body,
      JSON.stringify(
        index !== 1
          ? buildA2aDiscovery(key).agentCard
          : buildA2aDiscovery(key).jwks,
      ),
    );
    assert.ok(!body.includes("synthetic-must-not-echo"));
    const etag = `"${createHash("sha256").update(body).digest("hex")}"`;
    const common = (response: Response) => {
      assert.equal(response.headers.get("etag"), etag);
      assert.equal(
        response.headers.get("cache-control"),
        "public, max-age=3600",
      );
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      assert.equal(
        response.headers.get("access-control-allow-methods"),
        "GET, HEAD, OPTIONS",
      );
      assert.ok(
        response.headers
          .get("access-control-expose-headers")
          ?.split(/,\s*/)
          .includes("ETag"),
      );
      assert.equal(
        response.headers.has("access-control-allow-credentials"),
        false,
      );
      assert.equal(response.headers.has("www-authenticate"), false);
      assert.equal(response.headers.get("location"), null);
    };
    common(get);
    for (const method of ["GET", "HEAD"]) {
      const normal = await fetch(base + path, { method, headers });
      assert.equal(normal.status, 200);
      common(normal);
      assert.equal(
        normal.headers.get("content-type"),
        `${["application/a2a+json", "application/jwk-set+json", "application/json"][index]}; charset=utf-8`,
      );
      assert.equal(
        normal.headers.get("content-length"),
        String(Buffer.byteLength(body)),
      );
      assert.equal(await normal.text(), method === "HEAD" ? "" : body);
      for (const validator of [etag, `W/${etag}`, `"old", ${etag}`, "*"]) {
        const cached = await fetch(base + path, {
          method,
          headers: { ...headers, "If-None-Match": validator },
        });
        assert.equal(cached.status, 304);
        common(cached);
        assert.equal(await cached.text(), "");
      }
    }
    const changed = await fetch(base + path, {
      headers: { "If-None-Match": '"old"' },
    });
    assert.equal(changed.status, 200);
    assert.equal(await changed.text(), body);
    const alias = await fetch(base + "/api" + path, { headers });
    assert.equal(alias.status, 200);
    common(alias);
    assert.equal(await alias.text(), body);
    const options = await fetch(base + path, {
      method: "OPTIONS",
      headers: {
        Origin: "https://untrusted.example",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "Authorization, If-None-Match",
      },
      body: "invalid JSON",
    });
    assert.equal(options.status, 200);
    assert.equal(options.headers.get("access-control-allow-origin"), "*");
    assert.equal(
      options.headers.get("access-control-allow-methods"),
      "GET, HEAD, OPTIONS",
    );
    assert.ok(
      options.headers.get("access-control-expose-headers")?.includes("ETag"),
    );
    assert.equal(gateCalls(), 0);
  });
}
