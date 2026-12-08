// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { powFetch as fetch } from "../helpers/pow-fetch";
import { createHash, createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { createMemoryMacaroonRevocationStore } from "../../src/lib/macaroon-revocation-store";
import { PQC_ATTEST_TOOL_PRICE_SATS, quoteMcpTools } from "../../src/lib/mcp-pricing";
import { verifyHybridPqcReceipt } from "../../src/lib/pqc-attest";
import { PQC_SIGNATURE_BYTES } from "../../src/lib/pqc-slh-dsa";
import { createToolIntegrityManifest } from "../../src/lib/tool-integrity";
import { registerMcpServerCardRoute } from "../../src/routes/mcp-server-card";
import { registerA2aDiscoveryRoutes } from "../../src/routes/a2a-discovery";
import {
  mcpToolDefinitions,
  pqcAttestToolDefinition,
  registerMcpRoute,
} from "../../src/routes/mcp";
import { registerPqcAttestRoutes } from "../../src/routes/pqc-attest";
import { registerRugPullGuardRoutes } from "../../src/routes/rug-pull-guard";
import { registerToolIntegrityRoute } from "../../src/routes/tool-integrity";
import type { SettlementRouter } from "../../src/lib/settlement-router";

const testPqcKeys = slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(0x27));
const testPqcSecretHex = Buffer.from(testPqcKeys.secretKey).toString("hex");
const testEdKeys = generateKeyPairSync("ed25519");

function createMockSettlementRouter(): {
  router: SettlementRouter;
  payInvoice: (paymentHash: string) => string;
} {
  const preimages = new Map<string, string>();
  const paid = new Set<string>();
  const router = {
    isConfigured: () => true,
    activeProvider: () => "test-wallet",
    circuitState: () => "closed",
    async createInvoice(input: { amountMsats: number; description: string }) {
      const amountSats = Math.round(input.amountMsats / 1000);
      const preimage = randomBytes(32);
      const paymentHash = createHash("sha256").update(preimage).digest("hex");
      preimages.set(paymentHash, preimage.toString("hex"));
      return {
        invoice: `lnbc${amountSats}0n1pqcphase2test`,
        paymentHash,
        provider: "test-wallet",
        amountMsats: input.amountMsats,
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      };
    },
    async verifyPayment(paymentHash: string) {
      return {
        settled: paid.has(paymentHash),
        provider: "test-wallet",
      };
    },
  } as unknown as SettlementRouter;
  return {
    router,
    payInvoice(paymentHash: string) {
      paid.add(paymentHash);
      const preimage = preimages.get(paymentHash);
      if (!preimage) throw new Error("Unknown invoice paymentHash");
      return preimage;
    },
  };
}

function parseL402Header(header: string): { macaroon: string; invoice: string } {
  const mac = /macaroon="([^"]+)"/.exec(header)?.[1];
  const inv = /invoice="([^"]+)"/.exec(header)?.[1];
  assert.ok(mac && inv, `Expected L402 header, got: ${header}`);
  return { macaroon: mac, invoice: inv };
}

test("proof.attest_pqc is registered at 750 sats, signed in integrity.json, and free of banned wording", () => {
  assert.equal(PQC_ATTEST_TOOL_PRICE_SATS, 750);
  assert.equal(pqcAttestToolDefinition.annotations.l402.amountSats, 750);
  assert.doesNotMatch(JSON.stringify(pqcAttestToolDefinition), /hallucinat/i);

  const names = mcpToolDefinitions.map((t) => t.name);
  assert.equal(names.length, 18, "16 core + payment.get_escrow + proof.attest_pqc");
  assert.ok(names.includes("proof.attest_pqc"));

  const quote = quoteMcpTools(["proof.attest_pqc"]);
  assert.equal(quote.total_sats, 750);

  const manifest = createToolIntegrityManifest(mcpToolDefinitions, testEdKeys.privateKey);
  const entry = manifest.tools.find((t) => t.name === "proof.attest_pqc");
  assert.ok(entry, "proof.attest_pqc must be signed in /.well-known/integrity.json");
  const expectedHash = createHash("sha256")
    .update(pqcAttestToolDefinition.description, "utf8")
    .digest("hex");
  assert.equal(entry.description_hash, expectedHash);
});

test("proof.attest_pqc enforces pay-before-compute (402 at 750 sats), verifies paid receipt against JWKS, and fails closed on missing key", async () => {
  const { router, payInvoice } = createMockSettlementRouter();
  const app = express();
  app.use(express.json());
  registerPqcAttestRoutes(
    app,
    testEdKeys.privateKey,
    {},
    {
      BS_PQC_SLH_DSA_SECRET_KEY_HEX: testPqcSecretHex,
      BS_PQC_SLH_DSA_KID: "bs-slh-dsa-sha2-128s-v1",
    },
  );
  registerRugPullGuardRoutes(app, { signingKey: testEdKeys.privateKey });
  registerToolIntegrityRoute(app, mcpToolDefinitions, testEdKeys.privateKey);
  registerMcpServerCardRoute(app);
  registerA2aDiscoveryRoutes(app, testEdKeys.privateKey);
  registerMcpRoute(app, {
    settlementRouter: router,
    revocationStore: createMemoryMacaroonRevocationStore(),
    pqcEnv: {
      BS_PQC_SLH_DSA_SECRET_KEY_HEX: testPqcSecretHex,
      BS_PQC_SLH_DSA_KID: "bs-slh-dsa-sha2-128s-v1",
    },
    pqcSigningKey: testEdKeys.privateKey,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. /.well-known/integrity.json & /.well-known/agent-card.json include proof.attest_pqc
    const integrityRes = await fetch(`${base}/.well-known/integrity.json`);
    assert.equal(integrityRes.status, 200);
    const integrity = (await integrityRes.json()) as {
      tools: Array<{ name: string; description_hash: string }>;
    };
    assert.equal(integrity.tools.length, 18);
    assert.ok(integrity.tools.some((t) => t.name === "proof.attest_pqc"));

    const agentCardRes = await fetch(`${base}/.well-known/agent-card.json`);
    assert.equal(agentCardRes.status, 200);
    const agentCardText = await agentCardRes.text();
    assert.match(agentCardText, /proof\.attest_pqc/);

    // 2. Malformed input rejected BEFORE invoicing
    const badInputRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "proof.attest_pqc",
          arguments: {
            artifactSha256: "not-hex",
            artifactType: "mcp_manifest",
            extraForbiddenField: true,
          },
        },
      }),
    });
    assert.notEqual(badInputRes.status, 402, "Invalid params must not issue an invoice");

    // 3. Unpaid call returns HTTP 402 L402 challenge at 750 sats BEFORE signing
    const callBody = {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "proof.attest_pqc",
        arguments: {
          artifactSha256: "c".repeat(64),
          artifactType: "mcp_manifest",
          subjectId: "stdio://test/mcp-pqc",
          metadata: { source: "unit-test" },
        },
      },
    };
    const unpaidRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(callBody),
    });
    assert.equal(unpaidRes.status, 402);
    const unpaidJson = (await unpaidRes.json()) as {
      amount_sats?: number;
      payment_hash?: string;
      invoice?: string;
    };
    assert.equal(unpaidJson.amount_sats, 750);
    assert.ok(unpaidJson.payment_hash, "L402 challenge must include payment_hash");
    const wwwAuth = unpaidRes.headers.get("www-authenticate");
    assert.ok(wwwAuth, "Expected WWW-Authenticate L402 challenge");
    const { macaroon } = parseL402Header(wwwAuth);

    // 4. Paid retry returns valid dual-signed receipt verifiable against BOTH JWKS endpoints
    const preimage = payInvoice(unpaidJson.payment_hash);
    const paidRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `L402 ${macaroon}:${preimage}`,
      },
      body: JSON.stringify(callBody),
    });
    assert.equal(paidRes.status, 200);
    const paidText = await paidRes.text();
    const dataLine = paidText
      .split("\n")
      .find((line) => line.startsWith("data: "));
    const rpcPayload = JSON.parse(dataLine ? dataLine.slice(6) : paidText) as {
      result: { structuredContent: { ok: boolean; receipt: Record<string, unknown>; verification: Record<string, unknown> } };
    };
    const result = rpcPayload.result.structuredContent;
    assert.equal(result.ok, true);
    assert.equal(result.verification.hybrid_mode, "dual_must_verify");
    assert.equal(result.verification.pqc_signature_bytes, PQC_SIGNATURE_BYTES);

    // Fetch live JWKS endpoints from the same app and verify independently
    const jwksClassical = (await (await fetch(`${base}/.well-known/jwks.json`)).json()) as {
      keys: Array<{ kty: string; crv: string; x: string }>;
    };
    const jwksPqc = (await (await fetch(`${base}/.well-known/jwks-pqc.json`)).json()) as {
      keys: Array<{ kty: string; alg: string; pub: string }>;
    };
    const edPubKey = createPublicKey({ key: jwksClassical.keys[0]!, format: "jwk" });
    const pqcPubBytes = new Uint8Array(Buffer.from(jwksPqc.keys[0]!.pub, "base64url"));
    const verified = verifyHybridPqcReceipt(result.receipt, edPubKey, pqcPubBytes);
    assert.deepEqual(verified, {
      ok: true,
      ed25519Valid: true,
      pqcValid: true,
      payloadHashValid: true,
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 5. Fail-closed 503 BEFORE invoicing when BS_PQC_SLH_DSA_SECRET_KEY_HEX is unset
  const closedApp = express();
  closedApp.use(express.json());
  registerMcpRoute(closedApp, {
    settlementRouter: router,
    revocationStore: createMemoryMacaroonRevocationStore(),
    pqcEnv: {},
    pqcSigningKey: testEdKeys.privateKey,
  });
  const closedServer = await new Promise<ReturnType<typeof closedApp.listen>>((resolve) => {
    const s = closedApp.listen(0, "127.0.0.1", () => resolve(s));
  });
  const closedBase = `http://127.0.0.1:${(closedServer.address() as AddressInfo).port}`;
  try {
    const res = await fetch(`${closedBase}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "proof.attest_pqc",
          arguments: {
            artifactSha256: "d".repeat(64),
            artifactType: "custom_digest",
          },
        },
      }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error?: { message?: string } };
    assert.match(body.error?.message ?? "", /PQC_SIGNER_UNAVAILABLE/);
  } finally {
    await new Promise<void>((resolve) => closedServer.close(() => resolve()));
  }
});
