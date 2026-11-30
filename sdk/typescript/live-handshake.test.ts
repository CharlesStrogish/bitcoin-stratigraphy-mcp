// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import test from "node:test";
import { verifyHandshake, sha256, canonicalJson } from "./src/trust.js";

// Explicit integration command, never a paid RPC: tsx --test live-handshake.test.ts
test("running preview passes real JWKS, description, covenant and caller-schema checks without payment", async () => {
  const baseUrl = process.env.SDK_PREVIEW_BASE_URL ?? "http://localhost:80";
  const first = await verifyHandshake({ baseUrl });
  const manifest = await (
    await fetch(baseUrl + "/.well-known/integrity.json")
  ).json();
  const rpc = await (
    await fetch(baseUrl + "/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/list",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    })
  ).json();
  const tool = rpc.result.tools.find((t: any) => t.name === "proof.notarize");
  const result = await verifyHandshake({
    baseUrl,
    expectedIssuerPublicKey: manifest.server_public_key,
    expectedManifestSha256: first.integrity.manifestSha256,
    expectedToolSchemaHashes: {
      "proof.notarize": sha256(canonicalJson(tool.inputSchema)),
    },
  });
  assert.equal(result.covenant.minYieldBps, 2100);
  assert.equal(result.inputSchemasPinned, true);
  // Pin above is observed for consistency testing, NOT an independently trusted production pin.
  assert.equal(
    Object.keys(result.integrity.signedDescriptionHashes).length,
    17,
  );
});
