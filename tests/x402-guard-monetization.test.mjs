// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import express from "../artifacts/api-server/node_modules/express/index.js";
import { validateDiscoveryExtension } from "../artifacts/api-server/node_modules/@x402/extensions/dist/esm/bazaar/index.mjs";

const { registerRugPullGuardRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/rug-pull-guard.ts",
  import.meta.url,
);
const { parseGuardPaymentConfig, guardFacilitatorConfig } = await tsImport(
  "../artifacts/api-server/src/lib/x402-guard.ts",
  import.meta.url,
);
const { canonicalGuardJson } = await tsImport(
  "../artifacts/api-server/src/lib/rug-pull-guard.ts",
  import.meta.url,
);
const { registerA2aDiscoveryRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/a2a-discovery.ts",
  import.meta.url,
);
const { privateKey } = generateKeyPairSync("ed25519");
const payTo = "0x1234567890123456789012345678901234567890";
const payer = "0x9876543210987654321098765432109876543210";
const transaction = `0x${"ab".repeat(32)}`;
const base = "/api/v1/guard/manifest";
const tool = {
  name: "files.read",
  description: "Read one file.",
  inputSchema: { type: "object", properties: { path: { type: "string" } } },
  annotations: { readOnlyHint: true, destructiveHint: false },
};
const pinInput = { server_id: "stdio://untrusted.example", tools: [tool] };

async function listen(app, t) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return `http://127.0.0.1:${server.address().port}`;
}
async function guardApp(t, env = {}) {
  const app = express();
  registerA2aDiscoveryRoutes(app, privateKey);
  registerRugPullGuardRoutes(app, privateKey, env);
  return listen(app, t);
}
const decode = (response, header) => {
  const raw = response.headers.get(header);
  assert.ok(raw, `missing ${header}`);
  assert.match(raw, /^[A-Za-z0-9+/]+={0,2}$/);
  return JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
};
const post = (url, mode, input = {}, header) =>
  fetch(`${url}${base}/${mode}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(header ? { "PAYMENT-SIGNATURE": header } : {}),
    },
    body: JSON.stringify(input),
  });

async function mockFacilitator(t, network = "eip155:8453") {
  const state = {
    verification: true,
    settlement: true,
    calls: [],
    throwAt: undefined,
  };
  const app = express();
  app.use(express.json());
  app.get("/supported", (_req, res) =>
    res.json({
      kinds: [{ x402Version: 2, scheme: "exact", network }],
      extensions: ["bazaar"],
      signers: {},
    }),
  );
  app.post("/verify", (req, res) => {
    state.calls.push({ stage: "verify", body: req.body });
    if (state.throwAt === "verify") {
      res.status(500).json({ error: "mock outage" });
      return;
    }
    res.json(
      state.verification
        ? { isValid: true, payer }
        : {
            isValid: false,
            invalidReason: "invalid_exact_evm_payload_signature",
          },
    );
  });
  app.post("/settle", async (req, res) => {
    state.calls.push({ stage: "settle", body: req.body });
    await state.settleWait;
    if (state.throwAt === "settle") {
      res.status(500).json({ error: "mock outage" });
      return;
    }
    res.json(
      state.settlement
        ? { success: true, transaction, network, payer }
        : {
            success: false,
            errorReason: "insufficient_funds",
            transaction: "",
            network,
            payer,
          },
    );
  });
  return { state, url: await listen(app, t) };
}
async function paidFixture(t, overrides = {}) {
  const mock = await mockFacilitator(t, overrides.X402_NETWORK);
  const url = await guardApp(t, {
    X402_PAY_TO: payTo,
    X402_FACILITATOR_URL: mock.url,
    ...overrides,
  });
  return { ...mock, url, facilitatorUrl: mock.url };
}
function payment(challenge, nonce = "01") {
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      resource: challenge.resource,
      accepted: challenge.accepts[0],
      payload: {
        signature: `0x${"11".repeat(65)}`,
        authorization: {
          from: payer,
          to: payTo,
          value: challenge.accepts[0].amount,
          validAfter: "0",
          validBefore: "9999999999",
          nonce: `0x${nonce.repeat(32)}`,
        },
      },
    }),
  ).toString("base64");
}
async function verifyReceiptAgainstJwks(url, receipt) {
  const response = await fetch(`${url}/.well-known/jwks.json`);
  assert.equal(response.status, 200);
  const jwks = await response.json();
  const key = jwks.keys.find((k) => k.kid === receipt.issuer_kid);
  assert.ok(key);
  const { signature_ed25519, ...unsigned } = receipt;
  assert.equal(
    verify(
      null,
      Buffer.from(
        "bitcoin-stratigraphy/mcp-manifest-guard/v1\n" +
          canonicalGuardJson(unsigned),
      ),
      createPublicKey({ key, format: "jwk" }),
      Buffer.from(signature_ed25519, "base64url"),
    ),
    true,
  );
}

test("guard payments stay dormant without a receive address, with no facilitator I/O", async (t) => {
  assert.deepEqual(parseGuardPaymentConfig({}), { enabled: false });
  assert.deepEqual(parseGuardPaymentConfig({ X402_PAY_TO: " \t " }), {
    enabled: false,
  });
  const url = await guardApp(t, { X402_FACILITATOR_URL: "http://127.0.0.1:1" });
  const pin = await post(url, "pin", pinInput);
  assert.equal(pin.status, 200);
  assert.equal(pin.headers.has("PAYMENT-RESPONSE"), false);
  const { receipt } = await pin.json();
  const checked = await post(url, "verify", {
    server_id: pinInput.server_id,
    observed_tools: [tool],
    baseline_receipt: receipt,
  });
  assert.equal(checked.status, 200);
  assert.equal((await checked.json()).verdict, "VERIFIED");
});
test("config rejects malformed receive addresses, networks, URLs and non-USDC prices at registration", () => {
  for (const [field, bad] of [
    ["X402_PAY_TO", "not-an-address"],
    ["X402_PAY_TO", `0x${"a".repeat(39)}`],
    ["X402_PAY_TO", ` ${payTo}`],
    ["X402_NETWORK", "eip155:1"],
    ["X402_NETWORK", ""],
    ["X402_GUARD_PIN_PRICE", "$0"],
    ["X402_GUARD_VERIFY_PRICE", "$0.0000001"],
    ["X402_GUARD_PIN_PRICE", "0.005"],
    ["X402_GUARD_VERIFY_PRICE", "$1e-3"],
    ["X402_FACILITATOR_URL", "not-a-url"],
    ["X402_FACILITATOR_URL", "http://example.com"],
    ["X402_FACILITATOR_URL", "https://user:password@example.com"],
  ]) {
    assert.throws(
      () =>
        registerRugPullGuardRoutes(express(), privateKey, {
          X402_PAY_TO: payTo,
          [field]: bad,
        }),
      new RegExp(`Invalid ${field}`),
    );
  }
  const config = parseGuardPaymentConfig({ X402_PAY_TO: payTo });
  assert.equal(config.network, "eip155:8453");
  assert.equal(config.pinPrice, "$0.005");
  assert.equal(config.verifyPrice, "$0.005");
});
test("mainnet fails closed with 503 if either CDP credential is missing", async (t) => {
  for (const partial of [
    {},
    { CDP_API_KEY_ID: "mock-id" },
    { CDP_API_KEY_SECRET: "mock-secret" },
  ]) {
    const url = await guardApp(t, { X402_PAY_TO: payTo, ...partial });
    for (const mode of ["pin", "verify"]) {
      const response = await post(url, mode);
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        error: "X402_FACILITATOR_UNCONFIGURED",
      });
      assert.equal(response.headers.has("PAYMENT-RESPONSE"), false);
    }
  }
});
test("facilitator precedence is explicit URL, authenticated CDP, testnet fallback, then fail closed", () => {
  const resolve = (env) =>
    guardFacilitatorConfig(
      parseGuardPaymentConfig({
        X402_PAY_TO: payTo,
        ...env,
      }),
    );
  assert.equal(resolve({}), undefined);
  assert.deepEqual(resolve({ X402_NETWORK: "eip155:84532" }), {
    url: "https://x402.org/facilitator",
  });
  const authenticated = resolve({
    CDP_API_KEY_ID: "mock-id",
    CDP_API_KEY_SECRET: "mock-api-secret",
  });
  assert.equal(
    authenticated.url,
    "https://api.cdp.coinbase.com/platform/v2/x402",
  );
  assert.equal(typeof authenticated.createAuthHeaders, "function");
  assert.deepEqual(
    resolve({
      CDP_API_KEY_ID: "mock-id",
      CDP_API_KEY_SECRET: "mock-api-secret",
      X402_FACILITATOR_URL: "http://127.0.0.1:9999",
    }),
    { url: "http://127.0.0.1:9999" },
  );
});
for (const mode of ["pin", "verify"]) {
  test(`${mode}: unpaid empty and Bazaar probe bodies receive v2 discovery before guard validation`, async (t) => {
    const { url, state } = await paidFixture(t);
    for (const body of [
      {},
      { probe: "bazaar" },
      mode === "pin" ? pinInput : { observed_tools: [tool] },
    ]) {
      const response = await post(url, mode, body);
      assert.equal(response.status, 402);
      const challenge = decode(response, "PAYMENT-REQUIRED");
      assert.equal(challenge.x402Version, 2);
      const accepts = challenge.accepts[0];
      assert.equal(accepts.scheme, "exact");
      assert.equal(accepts.network, "eip155:8453");
      assert.equal(accepts.payTo, payTo);
      assert.equal(accepts.amount, "5000");
      assert.equal(
        accepts.asset.toLowerCase(),
        "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      );
      assert.ok(challenge.resource.url.endsWith(`${base}/${mode}`));
      assert.ok(
        challenge.resource.description.length > 0 &&
          challenge.resource.description.length <= 500,
      );
      const bazaar = challenge.extensions.bazaar;
      const validated = validateDiscoveryExtension(bazaar);
      assert.equal(validated.valid, true, JSON.stringify(validated.errors));
      assert.equal(bazaar.info.input.method, "POST");
      assert.ok(bazaar.info.input.body.server_id);
      // Validate exactly what the HTTP 402 header advertises, not a replacement
      // fixture. A local unfunded host exercises the real request validator.
      const validatorHost = await guardApp(t);
      const exampleResponse = await post(validatorHost, mode, bazaar.info.input.body);
      assert.equal(exampleResponse.status, 200, await exampleResponse.clone().text());
      if (mode === "pin") {
        assert.equal(typeof bazaar.info.input.body.tools[0].name, "string");
        assert.equal(typeof bazaar.info.input.body.tools[0].inputSchema, "object");
      }
      assert.ok(bazaar.info.output.example.receipt.signature_ed25519);
      assert.ok(
        Object.keys(bazaar.schema.properties.input.properties.body.properties)
          .length,
      );
      assert.ok(Object.keys(bazaar.schema.properties.output.properties).length);
      assert.equal(response.headers.has("PAYMENT-RESPONSE"), false);
      assert.equal((await response.json()).receipt, undefined);
      assert.equal(
        bazaar.info.output.example.receipt.signature_ed25519,
        "A".repeat(86),
      );
    }
    assert.deepEqual(state.calls, []);
  });
}
for (const mode of ["pin", "verify"]) {
  test(`${mode}: paid retry verifies, executes and settles before delivering a JWKS-verifiable receipt`, async (t) => {
    const { url, state } = await paidFixture(t);
    const dormant = await guardApp(t);
    const baseline = await (await post(dormant, "pin", pinInput)).json();
    const input =
      mode === "pin"
        ? pinInput
        : {
            server_id: pinInput.server_id,
            observed_tools: [tool],
            baseline_receipt: baseline.receipt,
          };
    const challenge = decode(await post(url, mode), "PAYMENT-REQUIRED");
    const response = await post(url, mode, input, payment(challenge));
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json();
    const documented = structuredClone(challenge.extensions.bazaar);
    documented.info.input.body = input;
    documented.info.output.example = result;
    const schemaCheck = validateDiscoveryExtension(documented);
    assert.equal(schemaCheck.valid, true, JSON.stringify(schemaCheck.errors));
    await verifyReceiptAgainstJwks(url, result.receipt);
    const settlement = decode(response, "PAYMENT-RESPONSE");
    assert.equal(settlement.success, true);
    assert.equal(settlement.network, "eip155:8453");
    assert.equal(settlement.transaction, transaction);
    assert.deepEqual(
      state.calls.map((c) => c.stage),
      ["verify", "settle"],
    );
    for (const call of state.calls) {
      assert.equal(call.body.paymentRequirements.payTo, payTo);
      assert.equal(call.body.paymentRequirements.amount, "5000");
    }
    if (mode === "verify") assert.equal(result.verdict, "VERIFIED");
  });
}
for (const stage of ["verify", "settle"]) {
  for (const mode of ["pin", "verify"]) {
    test(`${mode}: ${stage} rejection returns 402 without releasing the request receipt`, async (t) => {
      const { url, state } = await paidFixture(t);
      state[stage === "verify" ? "verification" : "settlement"] = false;
      const dormant = await guardApp(t);
      const baseline = await (await post(dormant, "pin", pinInput)).json();
      const input =
        mode === "pin"
          ? pinInput
          : {
              server_id: pinInput.server_id,
              observed_tools: [tool],
              baseline_receipt: baseline.receipt,
            };
      const challenge = decode(await post(url, mode), "PAYMENT-REQUIRED");
      const response = await post(url, mode, input, payment(challenge));
      assert.equal(response.status, 402, await response.clone().text());
      const body = await response.json();
      assert.equal(body.receipt, undefined);
      assert.equal(body.summary, undefined);
      assert.equal(response.headers.has("X-Stratigraphy-Guard-Verdict"), false);
      assert.equal(
        state.calls.filter((c) => c.stage === "settle").length,
        stage === "settle" ? 1 : 0,
      );
    });
  }
}
for (const stage of ["verify", "settle"]) {
  // A failed settle may already have moved funds: 502, never a new 402 quote.
  const status = stage === "settle" ? 502 : 402;
  test(`facilitator ${stage} transport failure returns ${status} with no receipt`, async (t) => {
    const { url, state } = await paidFixture(t);
    state.throwAt = stage;
    const challenge = decode(await post(url, "pin"), "PAYMENT-REQUIRED");
    const response = await post(url, "pin", pinInput, payment(challenge));
    assert.equal(response.status, status);
    assert.equal((await response.json()).receipt, undefined);
    assert.equal(
      state.calls.filter((c) => c.stage === "settle").length,
      stage === "settle" ? 1 : 0,
    );
  });
}
test("a signed result stays buffered until settlement has actually completed", async (t) => {
  const { url, state } = await paidFixture(t);
  let release;
  state.settleWait = new Promise((resolve) => {
    release = resolve;
  });
  const challenge = decode(await post(url, "pin"), "PAYMENT-REQUIRED");
  let delivered = false;
  const pending = post(url, "pin", pinInput, payment(challenge)).then(
    (response) => {
      delivered = true;
      return response;
    },
  );
  try {
    for (
      let i = 0;
      i < 100 && !state.calls.some((c) => c.stage === "settle");
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(state.calls.some((c) => c.stage === "settle"));
    assert.equal(delivered, false);
  } finally {
    release();
  }
  const response = await pending;
  assert.equal(response.status, 200);
  await verifyReceiptAgainstJwks(url, (await response.json()).receipt);
});
test("wire encoding and size limits still apply before payments; paid invalid inputs do not settle", async (t) => {
  const { url, state } = await paidFixture(t);
  const compressed = await fetch(`${url}${base}/pin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" },
    body: gzipSync(JSON.stringify(pinInput)),
  });
  assert.equal(compressed.status, 415);
  const large = await post(url, "pin", { padding: "a".repeat(512 * 1024) });
  assert.equal(large.status, 413);
  const challenge = decode(await post(url, "pin"), "PAYMENT-REQUIRED");
  const invalid = await post(url, "pin", {}, payment(challenge));
  assert.equal(invalid.status, 400);
  assert.deepEqual(
    state.calls.map((c) => c.stage),
    ["verify"],
  );
});
test("mismatched price, network or seller and malformed payment headers fail before execution", async (t) => {
  const { url, state } = await paidFixture(t);
  const challenge = decode(await post(url, "pin"), "PAYMENT-REQUIRED");
  for (const accepted of [
    { amount: "1" },
    { network: "eip155:84532" },
    { payTo: payer },
  ]) {
    const altered = structuredClone(challenge);
    Object.assign(altered.accepts[0], accepted);
    const response = await post(url, "pin", pinInput, payment(altered));
    assert.equal(response.status, 402);
    assert.equal((await response.json()).receipt, undefined);
  }
  const malformed = await post(url, "pin", pinInput, "not-base64-json");
  assert.equal(malformed.status, 402);
  assert.equal((await malformed.json()).receipt, undefined);
  assert.deepEqual(state.calls, []);
});
test("shared rate budget remains ahead of the payment facilitator", async (t) => {
  const { url, state } = await paidFixture(t);
  for (let i = 0; i < 60; i++) {
    const response = await post(url, i % 2 ? "verify" : "pin");
    assert.equal(response.status, 402);
    await response.arrayBuffer();
  }
  const limited = await post(url, "verify");
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.has("PAYMENT-REQUIRED"), false);
  assert.deepEqual(state.calls, []);
});
test("network and configured prices are isolated to these guard routes", async (t) => {
  const { url } = await paidFixture(t, {
    X402_NETWORK: "eip155:84532",
    X402_GUARD_PIN_PRICE: "$0.01",
    X402_GUARD_VERIFY_PRICE: "$0.000001",
  });
  for (const [mode, amount] of [
    ["pin", "10000"],
    ["verify", "1"],
  ]) {
    const challenge = decode(await post(url, mode), "PAYMENT-REQUIRED");
    assert.equal(challenge.accepts[0].network, "eip155:84532");
    assert.equal(challenge.accepts[0].amount, amount);
  }
  const jwks = await fetch(`${url}/.well-known/jwks.json`);
  assert.equal(jwks.status, 200);
  assert.equal(jwks.headers.has("PAYMENT-REQUIRED"), false);
  assert.equal(
    (await fetch(`${url}${base}/unregistered`, { method: "POST" })).status,
    404,
  );
});
test("every installed x402 package meets the patched version floor", () => {
  for (const name of [
    "@x402/core",
    "@x402/express",
    "@x402/evm",
    "@x402/extensions",
  ]) {
    const manifest = JSON.parse(
      readFileSync(
        new URL(
          `../artifacts/api-server/node_modules/${name}/package.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const [major, minor] = manifest.version.split(".").map(Number);
    assert.ok(
      major > 2 || (major === 2 && minor >= 23),
      `${name}: ${manifest.version}`,
    );
  }
});
