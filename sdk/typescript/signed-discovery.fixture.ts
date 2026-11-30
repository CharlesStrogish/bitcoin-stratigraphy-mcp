// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
/** Test-only signed discovery for pre-handshake plugin fixtures. No wallet. */
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalJson, sha256 } from "./src/trust.js";

export function withSignedDiscovery(application: typeof fetch): typeof fetch {
  const pair = generateKeyPairSync("ed25519");
  const kid = sha256(pair.publicKey.export({ type: "spki", format: "der" }));
  const artifact = JSON.parse(
    readFileSync(
      new URL(
        "../../artifacts/bitcoin-stratigraphy-dashboard/public/covenant-21-floor.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const unsigned = {
    ...artifact,
    canonical_sha256: sha256(canonicalJson(artifact)),
  };
  const protectedHeader = Buffer.from(
    canonicalJson({
      alg: "EdDSA",
      typ: "JOSE",
      kid,
      jku: "https://bitcoinstratigraphy.com/.well-known/jwks.json",
    }),
  ).toString("base64url");
  const tools = [
    "stratigraphy.query",
    "proof.verify",
    "mesh.broadcast",
    "proof.notarize",
  ].map((name) => ({
    name,
    description: `Test-only signed description for ${name}`,
    inputSchema: { type: "object" },
  }));
  const documents: Record<string, unknown> = {
    "/.well-known/jwks.json": {
      keys: [
        {
          ...pair.publicKey.export({ format: "jwk" }),
          kid,
          alg: "EdDSA",
          use: "sig",
        },
      ],
    },
    "/.well-known/covenant.json": {
      ...unsigned,
      signatures: [
        {
          protected: protectedHeader,
          signature: sign(
            null,
            Buffer.from(
              `${protectedHeader}.${Buffer.from(canonicalJson(unsigned)).toString("base64url")}`,
            ),
            pair.privateKey,
          ).toString("base64url"),
        },
      ],
    },
    "/.well-known/integrity.json": {
      server_public_key: pair.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
      key_id: kid,
      algorithm: "Ed25519",
      hash_algorithm: "SHA-256",
      signature_encoding: "base64",
      signed_message:
        "Raw 32-byte SHA-256 digest of the exact UTF-8 description string",
      tools: tools.map((tool) => {
        const digest = sha256(tool.description);
        return {
          name: tool.name,
          description_hash: digest,
          signature: sign(
            null,
            Buffer.from(digest, "hex"),
            pair.privateKey,
          ).toString("base64"),
        };
      }),
    },
  };
  return async (input, init) => {
    const request = new Request(input, init),
      path = new URL(request.url).pathname;
    if (request.method === "GET" && documents[path])
      return Response.json(documents[path]);
    if (request.method === "POST") {
      const rpc = await request.clone().json();
      if (rpc.method === "tools/list")
        return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { tools } });
    }
    return application(input, init);
  };
}
