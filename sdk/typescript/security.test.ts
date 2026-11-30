// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BitcoinStratigraphyClient as McpClient,
  StratigraphyClient,
} from "./client.js";
import { BitcoinStratigraphyClient as RestClient } from "./src/index.js";
import { NotaryClient } from "./src/notary.js";
import {
  canonicalJson,
  sha256,
  verifyCovenant,
  verifyToolIntegrity,
  verifyHandshake,
  CovenantViolationError,
  IntegrityViolationError,
} from "./src/trust.js";

const pair = generateKeyPairSync("ed25519");
const publicKey = pair.publicKey
  .export({ type: "spki", format: "pem" })
  .toString();
const kid = sha256(pair.publicKey.export({ type: "spki", format: "der" }));
const jwk = {
  ...pair.publicKey.export({ format: "jwk" }),
  kid,
  alg: "EdDSA",
  use: "sig",
};
const preimage = "ab".repeat(32),
  paymentHash = sha256(Buffer.from(preimage, "hex"));
const tool = {
  name: "proof.notarize",
  description: "Timestamp exactly one digest.",
  inputSchema: {
    type: "object",
    properties: { hash: { type: "string" } },
    required: ["hash"],
  },
};
const canonicalArtifact = JSON.parse(
  readFileSync(
    new URL(
      "../..//artifacts/bitcoin-stratigraphy-dashboard/public/covenant-21-floor.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
function signedCovenant(
  overrides: Record<string, unknown> = {},
  signer = pair,
) {
  const kid = sha256(signer.publicKey.export({ type: "spki", format: "der" }));
  const artifact = { ...canonicalArtifact, ...overrides };
  const unsigned = {
    ...artifact,
    canonical_sha256: sha256(canonicalJson(artifact)),
  };
  const protectedB64 = Buffer.from(
    canonicalJson({
      alg: "EdDSA",
      typ: "JOSE",
      kid,
      jku: "https://bitcoinstratigraphy.com/.well-known/jwks.json",
    }),
  ).toString("base64url");
  return {
    ...unsigned,
    signatures: [
      {
        protected: protectedB64,
        signature: sign(
          null,
          Buffer.from(
            `${protectedB64}.${Buffer.from(canonicalJson(unsigned)).toString("base64url")}`,
          ),
          signer.privateKey,
        ).toString("base64url"),
      },
    ],
  };
}
function fixture() {
  const description_hash = sha256(tool.description);
  const manifest = {
    server_public_key: publicKey,
    algorithm: "Ed25519",
    hash_algorithm: "SHA-256",
    signature_encoding: "base64",
    signed_message:
      "Raw 32-byte SHA-256 digest of the exact UTF-8 description string",
    key_id: kid,
    timestamp: "2026-11-29T00:00:00Z",
    tools: [
      {
        name: tool.name,
        description_hash,
        signature: sign(
          null,
          Buffer.from(description_hash, "hex"),
          pair.privateKey,
        ).toString("base64"),
      },
    ],
  };
  const documents: Record<string, any> = {
    "/.well-known/jwks.json": { keys: [jwk] },
    "/.well-known/covenant.json": signedCovenant(),
    "/.well-known/integrity.json": manifest,
  };
  const events: string[] = [],
    bodies: string[] = [];
  let paidResult = 200,
    attempts = 0;
  const action = {
    schema_version: "1.0",
    action: "pay_l402_invoice",
    protocol: "L402",
    payment: {
      method: "lightning_bolt11",
      invoice: "lnbc-test",
      payment_hash: paymentHash,
      macaroon: "bound-macaroon",
    },
    retry: {
      method: "POST",
      path: "/mcp",
      auth_header: "Authorization",
      auth_scheme: "L402",
      auth_format: "L402 <macaroon>:<preimage_hex>",
      persist_preimage_before_retry: true,
    },
  };
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init),
      path = new URL(request.url).pathname;
    if (documents[path]) return Response.json(documents[path]);
    const body = await request.text();
    const rpc = JSON.parse(body);
    if (rpc.method === "tools/list")
      return Response.json({
        jsonrpc: "2.0",
        id: rpc.id,
        result: { tools: [tool] },
      });
    attempts++;
    bodies.push(body);
    if (request.headers.get("Authorization")) {
      events.push("retry");
      assert.equal(
        request.headers.get("Authorization"),
        `L402 bound-macaroon:${preimage}`,
      );
      return Response.json(
        {
          jsonrpc: "2.0",
          id: rpc.id,
          result: { structuredContent: { status: "pending_calendar" } },
        },
        { status: paidResult },
      );
    }
    events.push("challenge");
    return Response.json(
      { ...action.payment, next_action: action },
      {
        status: 402,
        headers: {
          "WWW-Authenticate":
            'L402 macaroon="bound-macaroon", invoice="lnbc-test"',
        },
      },
    );
  };
  return {
    documents,
    events,
    bodies,
    fetcher,
    action,
    manifest,
    attempts: () => attempts,
    setPaidResult: (value: number) => {
      paidResult = value;
    },
  };
}
const baseUrl = "https://node.test";

test("real Ed25519 covenant and description signatures pass with independent issuer, raw manifest and live-schema pins", async () => {
  const f = fixture();
  const result = await verifyHandshake({
    baseUrl,
    fetcher: f.fetcher,
    expectedIssuerPublicKey: publicKey,
    expectedManifestSha256: sha256(JSON.stringify(f.manifest)),
    expectedToolSchemaHashes: {
      [tool.name]: sha256(canonicalJson(tool.inputSchema)),
    },
  });
  assert.equal(result.covenant.minYieldBps, 2100);
  assert.equal(
    result.integrity.signatureCoverage,
    "description_sha256_bytes_only",
  );
  assert.equal(result.integrity.wholeManifestPinned, true);
  assert.equal(result.inputSchemasPinned, true);
  assert.equal(result.independentlyPinnedIssuer, true);
});
test("un-pinned returns explicitly disclaim whole-document, schema and independent-issuer guarantees", async () => {
  const f = fixture();
  const result = await verifyHandshake({ baseUrl, fetcher: f.fetcher });
  assert.equal(result.inputSchemasPinned, false);
  assert.equal(result.integrity.wholeManifestPinned, false);
  assert.equal(result.independentlyPinnedIssuer, false);
});
test("handshake rejects JWKS equivocation between two separately valid signing identities", async () => {
  const f = fixture(),
    other = generateKeyPairSync("ed25519");
  f.documents["/.well-known/covenant.json"] = signedCovenant({}, other);
  let reads = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (
      new URL(request.url).pathname === "/.well-known/jwks.json" &&
      ++reads > 1
    )
      return Response.json({
        keys: [
          {
            ...other.publicKey.export({ format: "jwk" }),
            alg: "EdDSA",
            use: "sig",
            kid: sha256(
              other.publicKey.export({ type: "spki", format: "der" }),
            ),
          },
        ],
      });
    return f.fetcher(request);
  };
  await assert.rejects(
    verifyHandshake({ baseUrl, fetcher }),
    IntegrityViolationError,
  );
});
for (const overrides of [
  { min_yield_bps: 2099 },
  { origin_bps: 1499 },
  { verifier_bps: 599 },
]) {
  test(`valid issuer cannot sign away the floor: ${JSON.stringify(overrides)}`, async () => {
    const f = fixture();
    f.documents["/.well-known/covenant.json"] = signedCovenant(overrides);
    await assert.rejects(
      verifyCovenant({ baseUrl, fetcher: f.fetcher, minYieldBps: 1 }),
      CovenantViolationError,
    );
  });
}
for (const mode of [
  "tampered",
  "unsigned",
  "wrong-key",
  "wrong-kid",
  "wrong-pin",
  "unreachable",
  "bad-canonical",
]) {
  test(`covenant rejects ${mode}`, async () => {
    const f = fixture();
    const covenant = f.documents["/.well-known/covenant.json"];
    if (mode === "tampered") covenant.founder = "changed";
    if (mode === "unsigned") delete covenant.signatures;
    if (mode === "wrong-key")
      f.documents["/.well-known/jwks.json"].keys[0] = {
        ...jwk,
        ...generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }),
      };
    if (mode === "wrong-kid")
      f.documents["/.well-known/jwks.json"].keys[0] = { ...jwk, kid: "wrong" };
    if (mode === "bad-canonical") covenant.canonical_sha256 = "0".repeat(64);
    const fetcher =
      mode === "unreachable"
        ? ((async () => {
            throw Error("offline");
          }) as typeof fetch)
        : f.fetcher;
    await assert.rejects(
      verifyCovenant({
        baseUrl,
        fetcher,
        expectedIssuerPublicKey:
          mode === "wrong-pin"
            ? generateKeyPairSync("ed25519")
                .publicKey.export({ type: "spki", format: "pem" })
                .toString()
            : undefined,
      }),
      CovenantViolationError,
    );
  });
}
test("higher caller floor is enforced and JCS has ECMAScript floats and UTF-16 key ordering", async () => {
  const f = fixture();
  await assert.rejects(
    verifyCovenant({ baseUrl, fetcher: f.fetcher, minYieldBps: 2200 }),
    CovenantViolationError,
  );
  assert.equal(
    canonicalJson({ z: -0, n: 1e-7, a: 1e-6 }),
    '{"a":0.000001,"n":1e-7,"z":0}',
  );
  assert.throws(() => canonicalJson({ bad: Infinity }));
  assert.throws(() => canonicalJson({ bad: "\ud800" }));
});
for (const mode of [
  "hash",
  "signature",
  "issuer",
  "raw-pin",
  "missing-signature",
]) {
  test(`manifest rejects ${mode}`, async () => {
    const f = fixture();
    if (mode === "hash") f.manifest.tools[0].description_hash = "0".repeat(64);
    if (mode === "signature")
      f.manifest.tools[0].signature = Buffer.alloc(64).toString("base64");
    if (mode === "issuer")
      f.manifest.server_public_key = generateKeyPairSync("ed25519")
        .publicKey.export({ type: "spki", format: "pem" })
        .toString();
    if (mode === "missing-signature")
      delete (f.manifest.tools[0] as any).signature;
    await assert.rejects(
      verifyToolIntegrity({
        baseUrl,
        fetcher: f.fetcher,
        expectedManifestSha256: mode === "raw-pin" ? "0".repeat(64) : undefined,
      }),
      IntegrityViolationError,
    );
  });
}
test("optional schema pins reject changed input schemas, missing tools and live description tampering", async () => {
  const f = fixture();
  await assert.rejects(
    verifyHandshake({
      baseUrl,
      fetcher: f.fetcher,
      expectedToolSchemaHashes: { [tool.name]: "0".repeat(64) },
    }),
    IntegrityViolationError,
  );
  await assert.rejects(
    verifyHandshake({
      baseUrl,
      fetcher: f.fetcher,
      expectedToolSchemaHashes: { missing: sha256("{}") },
    }),
    IntegrityViolationError,
  );
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST") {
      const rpc = await request.json();
      return Response.json({
        jsonrpc: "2.0",
        id: rpc.id,
        result: { tools: [{ ...tool, description: "changed" }] },
      });
    }
    return f.fetcher(request);
  };
  await assert.rejects(
    verifyHandshake({ baseUrl, fetcher }),
    IntegrityViolationError,
  );
});
for (const clientType of ["notary", "mcp", "x402", "rest"]) {
  test(`${clientType} default handshake failure aborts before RPC execution or wallet access`, async () => {
    const f = fixture();
    delete f.documents["/.well-known/covenant.json"].signatures;
    let payments = 0;
    const pay = async () => {
      payments++;
      return preimage;
    };
    const call =
      clientType === "notary"
        ? new NotaryClient({
            baseUrl,
            fetcher: f.fetcher,
            payInvoice: pay,
          }).notarize({ secret: "never sent" })
        : clientType === "mcp"
          ? new McpClient(baseUrl + "/mcp", pay, f.fetcher).callTool(
              tool.name,
              { hash: "ab".repeat(32) },
            )
          : clientType === "x402"
            ? new StratigraphyClient(baseUrl + "/mcp", {
                wallet: pay,
                fetcher: f.fetcher,
              }).callTool(tool.name, {})
            : new RestClient({
                baseUrl,
                wallet: { payInvoice: pay },
                fetch: f.fetcher,
              }).verifyHandshake();
    await assert.rejects(call, CovenantViolationError);
    assert.equal(payments, 0);
    assert.equal(f.attempts(), 0);
  });
}
for (const clientType of ["notary", "mcp"]) {
  test(`${clientType} hashes locally, persists before exactly one L402 retry, and sends no label or PII`, async () => {
    const f = fixture();
    let payments = 0;
    const options = {
      expectedIssuerPublicKey: publicKey,
      payInvoice: async (invoice: string, action: any) => {
        assert.equal(invoice, "lnbc-test");
        assert.deepEqual(action, f.action);
        f.events.push("pay");
        payments++;
        return preimage;
      },
      persistPreimage: async (hash: string, proof: string) => {
        assert.equal(hash, paymentHash);
        assert.equal(proof, preimage);
        f.events.push("persist");
      },
    };
    const client =
      clientType === "notary"
        ? new NotaryClient({ ...options, baseUrl, fetcher: f.fetcher })
        : new McpClient(baseUrl + "/mcp", undefined, f.fetcher, options);
    const payload = { email: "private@example.test", z: 1, a: "π" };
    const result = await client.notarize(payload, {
      label: "private-case-name",
    });
    assert.equal(result.payloadSha256, sha256(canonicalJson(payload)));
    assert.deepEqual(f.events, ["challenge", "pay", "persist", "retry"]);
    assert.equal(payments, 1);
    assert.ok(
      f.bodies.every(
        (x) =>
          !x.includes("private") && !x.includes("email") && !x.includes("π"),
      ),
    );
    assert.deepEqual(f.bodies[0], f.bodies[1]);
  });
}
for (const failure of ["retry-402", "persist", "wallet-unknown"]) {
  test(`L402 ${failure} never pays the same challenged invoice twice`, async () => {
    const f = fixture();
    let payments = 0;
    if (failure === "retry-402") f.setPaidResult(402);
    const client = new NotaryClient({
      baseUrl,
      fetcher: f.fetcher,
      payInvoice: async () => {
        payments++;
        if (failure === "wallet-unknown") throw Error("unknown");
        return preimage;
      },
      persistPreimage: async () => {
        if (failure === "persist") throw Error("disk full");
      },
    });
    await assert.rejects(client.notarize({ a: 1 }));
    await assert.rejects(client.notarize({ a: 1 }));
    assert.equal(payments, 1);
    if (failure !== "retry-402") assert.ok(!f.events.includes("retry"));
  });
}
test("conflicting next_action fails before payment; preconfigured token does not invoke a wallet", async () => {
  const f = fixture();
  f.action.retry.path = "/attacker";
  let payments = 0;
  const client = new NotaryClient({
    baseUrl,
    fetcher: f.fetcher,
    payInvoice: async () => {
      payments++;
      return preimage;
    },
  });
  await assert.rejects(client.notarize({ a: 1 }), /Conflicting/);
  assert.equal(payments, 0);
  const good = fixture();
  const result = await new NotaryClient({
    baseUrl,
    fetcher: good.fetcher,
    l402Token: `bound-macaroon:${preimage}`,
    payInvoice: async () => {
      payments++;
      return preimage;
    },
  }).notarize({ a: 1 });
  assert.ok(result.payloadSha256);
  assert.equal(payments, 0);
  assert.deepEqual(good.events, ["retry"]);
});

test("MCP convenience and generic methods share the same failed-payment latch", async () => {
  const f = fixture();
  f.setPaidResult(402);
  let payments = 0;
  const client = new McpClient(
    baseUrl + "/mcp",
    async () => {
      payments++;
      return preimage;
    },
    f.fetcher,
  );
  await assert.rejects(client.notarize({ a: 1 }));
  await assert.rejects(
    client.callTool(tool.name, {
      hash: sha256(canonicalJson({ a: 1 })),
    }),
  );
  assert.equal(payments, 1);
});

test("notary handles bounded invoice admission before one persisted L402 retry", async () => {
  const f = fixture();
  const challenge = "test-only-compute-challenge";
  let issued = false;
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (
      request.method === "POST" &&
      (await request.clone().json()).method === "tools/call"
    ) {
      if (!issued) {
        issued = true;
        f.events.push("compute");
        return Response.json(
          {
            proof_of_work: {
              algorithm: "sha256",
              hash_input: "challenge:nonce",
              challenge,
              difficulty: 2,
              expires_at: new Date(Date.now() + 60000).toISOString(),
            },
          },
          { status: 400 },
        );
      }
      if (!request.headers.has("Authorization")) {
        assert.equal(request.headers.get("X-L402-PoW-Challenge"), challenge);
        assert.ok(
          sha256(
            `${challenge}:${request.headers.get("X-L402-PoW-Nonce")}`,
          ).startsWith("00"),
        );
      }
    }
    return f.fetcher(request);
  };
  const client = new NotaryClient({
    baseUrl,
    fetcher,
    payInvoice: async () => {
      f.events.push("pay");
      return preimage;
    },
    persistPreimage: async () => {
      f.events.push("persist");
    },
  });
  await client.notarize({ a: 1 });
  assert.deepEqual(f.events, [
    "compute",
    "challenge",
    "pay",
    "persist",
    "retry",
  ]);
});
