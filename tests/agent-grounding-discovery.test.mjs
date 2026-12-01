import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";
import { inspectMarkdown } from "../scripts/site-integrity.mjs";

const dashboard = new URL(
  "../artifacts/bitcoin-stratigraphy-dashboard/",
  import.meta.url,
);
const sha256 = (body) => createHash("sha256").update(body).digest("hex");
const section = "## Daily Agent Security Grounding & Anti-Rug-Pull Guard";
const endpoints = [
  "/api/v1/grounding/daily",
  "/api/v1/guard/manifest/pin",
  "/api/v1/guard/manifest/verify",
];
const cacheControl = "public, max-age=300, stale-while-revalidate=600";
const runbookHash =
  "9249f107ead502475686eb5757dad6774b2b37b98df588d0545eb28a1ad97761";
const duplicateUrl = /\[(https?:\/\/[^\]]+)\]\(\1\)/;
// Captured before this strictly additive upgrade; commits/history are not needed
// to prove that every byte of the previous canonical public guide is retained.
const priorGuideHash =
  "29915fbe44876182dd60f702e612231e22817fd189d19042ad809374c0fde8d4";
const credentialPatterns = [
  /-----BEGIN (?:[A-Z ]*PRIVATE KEY|OPENSSH PRIVATE KEY)-----/,
  /\b(?:sk|rk)_(?:live|test)_[a-zA-Z0-9_]{12,}/,
  /\b(?:nsec1|nostr\+walletconnect:\/\/|postgres(?:ql)?:\/\/)/i,
  /https?:\/\/[^/\s]+:[^/@\s]+@/i,
  /\b(?:authorization|x-api-key|facilitator[_-]?(?:token|secret|key))\s*[:=]\s*["']?(?:Bearer\s+)?[a-zA-Z0-9_+/=-]{24,}/i,
  /\b(?:X402_FACILITATOR_URL|NOSTR_PRIVATE_KEY|NWC_URI|SESSION_SECRET|STRIPE_SECRET_KEY)\s*[:=]/,
];
const assertNoCredentials = (body) => {
  for (const pattern of credentialPatterns) assert.doesNotMatch(body, pattern);
};

test("grounding HTTP examples pass ordinary audits and wrapped URLs are rejected without exemptions", async () => {
  const label = "artifacts/bitcoin-stratigraphy-dashboard/public/grounding.md";
  const source = await readFile(
    new URL("public/grounding.md", dashboard),
    "utf8",
  );
  const urlErrors = (body, file) =>
    inspectMarkdown(body, file).failures.filter((message) =>
      message.includes("Markdown URL inside code/data"),
    );
  const wrapped = source.replace(
    /^(GET|POST) (https:\/\/[^\s]+)$/gm,
    "$1 [$2]($2)",
  );
  assert.notEqual(wrapped, source);
  for (const file of [label, "other-runbook.md"]) {
    assert.deepEqual(inspectMarkdown(source, file).failures, []);
    assert.equal(urlErrors(wrapped, file).length, 3);
    assert.equal(
      urlErrors(
        source +
          '\n```js\nfetch("[https://example.com](https://example.com)")\n```\n',
        file,
      ).length,
      1,
    );
  }
});

for (const directory of ["public", "dist/public"]) {
  let server;
  let origin;
  before(async () => {
    server = createFrontendApp({
      publicDirectory: fileURLToPath(new URL(directory, dashboard)),
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    origin = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => {
    if (!server) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const get = (route, options) => fetch(origin + route, options);

  test(`${directory}: GET /grounding.md serves exact raw Markdown and headers`, async () => {
    const response = await get("/grounding.md");
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("content-type"),
      "text/markdown; charset=utf-8",
    );
    assert.equal(response.headers.get("cache-control"), cacheControl);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const body = await response.text();
    assert.equal(
      sha256(body),
      runbookHash,
      "requested runbook must retain all copy except the authorized URL cleanup",
    );
    assert.equal(
      body,
      await readFile(new URL("public/grounding.md", dashboard), "utf8"),
    );
    for (const domain of ["daily-security-grounding", "mcp-manifest-guard"])
      assert.ok(body.includes(`"bitcoin-stratigraphy/${domain}/v1\\n"`));
    for (const endpoint of endpoints)
      assert.ok(body.includes(`https://bitcoinstratigraphy.com${endpoint}`));
    assert.doesNotMatch(body, duplicateUrl);
    assert.doesNotMatch(body, /\\\*/);
    const httpBlocks = [...body.matchAll(/^```http\n([\s\S]*?)^```$/gm)];
    assert.equal(httpBlocks.length, 3);
    assert.deepEqual(
      httpBlocks.map(([, content]) => content.split("\n")[0]),
      endpoints.map(
        (endpoint, index) =>
          `${index === 0 ? "GET" : "POST"} https://bitcoinstratigraphy.com${endpoint}`,
      ),
    );
    for (const [, content] of httpBlocks) {
      assert.match(content, /^(?:GET|POST) https:\/\/[^\s[\]()]+\n/);
      assert.doesNotMatch(content, /[\[\]()]/);
    }
    assert.doesNotMatch(body, /<!doctype|<html/i);
  });

  test(`${directory}: GET /llms.txt retains v2 ordering and discovers all grounding routes`, async () => {
    const response = await get("/llms.txt");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/plain/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const body = await response.text();
    assert.doesNotMatch(body, duplicateUrl);
    assert.match(body, /^# [^\n]+\n\n> /);
    assert.equal((body.match(/^# /gm) ?? []).length, 1);
    assert.equal(
      (
        body.match(
          /^## Daily Agent Security Grounding & Anti-Rug-Pull Guard$/gm,
        ) ?? []
      ).length,
      1,
    );
    const h2 = body.indexOf("\n## ");
    assert.ok(h2 > body.indexOf("\n> "));
    assert.doesNotMatch(body.slice(0, h2), /^#{2,} /m);
    assert.ok(body.includes(section));
    for (const route of ["/grounding.md", ...endpoints])
      assert.ok(body.includes(`](${route})`), route);
    assert.match(body, /USDC on Base `eip155:8453` via x402 v2/);
    // Removing only the inserted section must recover the complete prior file.
    const start = body.indexOf(section);
    const end = body.indexOf("## Agent discovery, pricing and funding", start);
    assert.ok(end > start);
    assert.equal(
      sha256(body.slice(0, start) + body.slice(end)),
      priorGuideHash,
    );
    for (const entry of [
      "https://bitcoinstratigraphy.com/openapi.json",
      "https://bitcoinstratigraphy.com/.well-known/ai-plugin.json",
      "https://bitcoinstratigraphy.com/.well-known/llms.txt",
      "`proof.ground`",
      "`clearing.settle_contract`",
      "21%",
      "Lightning L402",
      "250 sats/call",
    ])
      assert.ok(body.includes(entry), entry);
  });

  test(`${directory}: public discovery documents contain no credential material`, async () => {
    for (const route of ["/llms.txt", "/grounding.md"]) {
      const response = await get(route);
      assert.equal(response.status, 200);
      assertNoCredentials(await response.text());
    }
  });

  test(`${directory}: HEAD and query strings retain raw Markdown behavior`, async () => {
    const response = await get("/grounding.md?agent=startup", {
      method: "HEAD",
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), cacheControl);
    assert.equal(
      response.headers.get("content-type"),
      "text/markdown; charset=utf-8",
    );
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await response.text(), "");
    const getResponse = await get("/grounding.md?agent=startup");
    const body = await getResponse.text();
    assert.equal(sha256(body), runbookHash);
    assert.equal(
      Number(response.headers.get("content-length")),
      Buffer.byteLength(body),
    );
  });

  test(`${directory}: discovery does not accept writes or replace missing assets with HTML`, async () => {
    const write = await get("/grounding.md", { method: "POST" });
    assert.equal(write.status, 405);
    assert.equal(write.headers.get("allow"), "GET, HEAD");
    const missing = await get("/missing-grounding.md");
    assert.equal(missing.status, 404);
    assert.doesNotMatch(await missing.text(), /<!doctype|<html/i);
  });
}

test("credential checks reject representative synthetic leaks without reading environment secrets", () => {
  for (const sample of [
    "-----BEGIN PRIVATE KEY-----",
    "sk_live_SYNTHETIC_NOT_A_REAL_KEY",
    "nostr+walletconnect://synthetic",
    "https://user:password@example.invalid",
    `Authorization: Bearer ${"synthetic".repeat(5)}`,
    "NOSTR_PRIVATE_KEY=synthetic",
  ])
    assert.throws(() => assertNoCredentials(sample));
});
