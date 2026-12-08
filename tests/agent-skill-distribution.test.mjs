// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import assert from "node:assert/strict";
import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import express from "../artifacts/api-server/node_modules/express/index.js";
import { parse as yaml } from "../artifacts/api-server/node_modules/yaml/dist/index.js";
import { createFrontendApp } from "../artifacts/bitcoin-stratigraphy-dashboard/server.mjs";
import { withoutPublishedClientSection } from "./fixtures/client-discovery-section.mjs";
import { inspectMarkdown } from "../scripts/site-integrity.mjs";

const lib = await tsImport(
  "../artifacts/api-server/src/lib/agent-skills-manifest.ts",
  import.meta.url,
);
const { registerAgentSkillsRoutes, readAgentSkillFile } = await tsImport(
  "../artifacts/api-server/src/routes/agent-skills.ts",
  import.meta.url,
);
const { registerA2aDiscoveryRoutes } = await tsImport(
  "../artifacts/api-server/src/routes/a2a-discovery.ts",
  import.meta.url,
);
const { loadToolIntegrityKey } = await tsImport(
  "../artifacts/api-server/src/lib/tool-integrity.ts",
  import.meta.url,
);
const { apiRootAliases, rewriteApiRootAlias } = await tsImport(
  "../artifacts/api-server/src/middleware/apiRootAliases.ts",
  import.meta.url,
);
const guard = await tsImport(
  "../artifacts/api-server/src/lib/rug-pull-guard.ts",
  import.meta.url,
);
const context = await tsImport(
  "../artifacts/api-server/src/lib/context-poisoning-guard.ts",
  import.meta.url,
);
const beacon = await tsImport(
  "../artifacts/api-server/src/lib/daily-grounding-beacon.ts",
  import.meta.url,
);
// Reuse the existing canonical identity; never generate or rotate a keypair.
const key = loadToolIntegrityKey();
const publicKey = createPublicKey(key);
const at = Date.parse("2026-12-01T12:00:00.000Z");
const dashboard = new URL(
  "../artifacts/bitcoin-stratigraphy-dashboard/",
  import.meta.url,
);
const raw = await readFile(new URL("public/SKILL.md", dashboard));
const rawText = raw.toString("utf8");
const metadata = yaml(/^---\n([\s\S]*?)\n---\n/.exec(rawText)[1]);
const cacheControl = "public, max-age=300, stale-while-revalidate=600";
const manifestPath = "/.well-known/agent-skills.json";
const pqcBullet =
  "- `proof.attest_pqc` — dual-signed Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s hybrid post-quantum receipt (750 sats L402).";
const skillBullet =
  "- [Drop-In Agent Skill (SKILL.md)](/SKILL.md): Installable Agent Skill for Claude Code, Cursor, Codex, OpenClaw, and LangGraph runtimes with live SHA-256 + Ed25519 provenance published at `/.well-known/agent-skills.json`.";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const input = (overrides = {}) => ({
  now: at,
  rawSkillText: raw,
  x402: { enabled: false, network: "eip155:8453" },
  ...overrides,
});
const build = (overrides = {}) =>
  lib.buildAgentSkillsManifest(key, input(overrides));
const canonical = guard.canonicalGuardJson;
function independentlyVerify(
  manifest,
  trusted,
  domain = lib.AGENT_SKILLS_MANIFEST_DOMAIN,
) {
  const { signature_ed25519, ...unsigned } = manifest;
  return verify(
    null,
    Buffer.from(domain + canonical(unsigned)),
    trusted,
    Buffer.from(signature_ed25519, "base64url"),
  );
}
function noCredentials(body) {
  for (const pattern of [
    /-----BEGIN (?:[A-Z ]*PRIVATE KEY|OPENSSH PRIVATE KEY)-----/,
    /\b(?:sk|rk)_(?:live|test)_[a-zA-Z0-9_]{12,}/,
    /\b(?:nsec1|nostr\+walletconnect:\/\/|postgres(?:ql)?:\/\/)/i,
    /https?:\/\/[^/\s]+:[^/@\s]+@/i,
    /\b(?:authorization|x-api-key|facilitator[_-]?(?:token|secret|key))\s*[:=]\s*["']?(?:Bearer\s+)?[a-zA-Z0-9_+/=-]{24,}/i,
    /\b(?:X402_FACILITATOR_URL|NOSTR_PRIVATE_KEY|NWC_URI|SESSION_SECRET|STRIPE_SECRET_KEY)\s*[:=]/,
  ])
    assert.doesNotMatch(body, pattern);
}
async function listen(t, app) {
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
async function host(t, options = {}, signingKey = key) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(apiRootAliases);
  registerA2aDiscoveryRoutes(app, key);
  registerAgentSkillsRoutes(app, signingKey, {
    now: () => at,
    paymentRail: () => input().x402,
    ...options,
  });
  return listen(t, app);
}
function checkSkill(response, bytes) {
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get("content-type"),
    "text/markdown; charset=utf-8",
  );
  assert.equal(response.headers.get("cache-control"), cacheControl);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(bytes, raw);
}

test("skill metadata and content match the requested protocol without clipboard artifacts or audit exceptions", () => {
  assert.equal(metadata.name, "bitcoin-stratigraphy-security-grounding");
  assert.equal(metadata.version, "1.0.0");
  assert.equal(metadata.license, "MIT");
  assert.equal(metadata.homepage, "https://bitcoinstratigraphy.com");
  assert.equal(
    metadata.description,
    "Daily pre-flight security grounding for autonomous AI agents via bitcoinstratigraphy.com. Anchors session time to Bitcoin L1, pins and verifies third-party MCP tool manifests against rug pulls, and screens untrusted context and memory for poisoning with Ed25519-signed receipts.",
  );
  for (const domain of [
    "agent-skills-manifest",
    "daily-security-grounding",
    "mcp-manifest-guard",
    "context-poisoning-guard",
  ])
    assert.ok(rawText.includes(`"bitcoin-stratigraphy/${domain}/v1\\n"`));
  const blocks = [...rawText.matchAll(/^```http\n([\s\S]*?)^```$/gm)];
  assert.deepEqual(
    blocks.map(([, content]) => content.split("\n")[0]),
    [
      "GET https://bitcoinstratigraphy.com/api/v1/grounding/daily",
      ...["manifest/pin", "manifest/verify", "context/verify"].map(
        (path) => `POST https://bitcoinstratigraphy.com/api/v1/guard/${path}`,
      ),
    ],
  );
  assert.doesNotMatch(rawText, /\[(https?:\/\/[^\]]+)\]\(\1\)|\\\*/);
  const wrapped = rawText.replace(
    /^(GET|POST) (https:\/\/[^\s]+)$/gm,
    "$1 [$2]($2)",
  );
  for (const label of [
    "artifacts/bitcoin-stratigraphy-dashboard/public/SKILL.md",
    "ordinary-runbook.md",
  ]) {
    assert.deepEqual(inspectMarkdown(rawText, label).failures, []);
    assert.equal(
      inspectMarkdown(wrapped, label).failures.filter((m) =>
        m.includes("Markdown URL inside code/data"),
      ).length,
      4,
    );
  }
  noCredentials(rawText);
});

test("pure builder deterministically hashes exact UTF-8 bytes and signs every field with the canonical identity", () => {
  const m = build();
  assert.deepEqual(m, build());
  assert.equal(m.manifest_type, "agent_skills_discovery_v1");
  assert.equal(m.schema_version, "1.0.0");
  assert.equal(m.issuer, "bitcoinstratigraphy.com");
  assert.equal(m.issued_at, new Date(at).toISOString());
  assert.equal(m.skills.length, 1);
  assert.equal(m.skills[0].description, metadata.description);
  assert.equal(m.skills[0].skill_sha256, sha(raw));
  assert.equal(m.skills[0].content_bytes, raw.length);
  assert.deepEqual(m.skills[0].supported_runtimes, [
    "claude-code",
    "cursor",
    "codex",
    "openclaw",
    "langgraph",
    "mcp-client",
  ]);
  const { signature_ed25519, payload_sha256, ...payload } = m;
  assert.equal(payload_sha256, sha(canonical(payload)));
  assert.ok(independentlyVerify(m, publicKey));
  for (const trusted of [
    publicKey,
    publicKey.export({ format: "jwk" }),
    publicKey.export({ type: "spki", format: "pem" }),
  ])
    assert.ok(lib.verifyAgentSkillsManifest(m, trusted, raw));
  const text = rawText + "\nUnicode byte-binding fixture: 🟠\n";
  const changed = build({ rawSkillText: text });
  assert.equal(changed.skills[0].content_bytes, Buffer.byteLength(text));
  assert.notEqual(changed.skills[0].content_bytes, text.length);
  assert.ok(lib.verifyAgentSkillsManifest(changed, publicKey, text));
  assert.notEqual(changed.skills[0].skill_sha256, m.skills[0].skill_sha256);
});

test("all manifest leaf-field mutations, deletions and unsigned extensions fail closed", () => {
  const original = build();
  function mutateLeaves(value, path = []) {
    for (const [name, child] of Object.entries(value)) {
      const next = [...path, name];
      if (child !== null && typeof child === "object")
        mutateLeaves(child, next);
      else {
        const copy = structuredClone(original);
        let parent = copy;
        for (const part of path) parent = parent[part];
        parent[name] =
          typeof child === "boolean"
            ? !child
            : typeof child === "number"
              ? child + 1
              : child + "tampered";
        assert.equal(
          lib.verifyAgentSkillsManifest(copy, publicKey, raw),
          false,
          next.join("."),
        );
        delete parent[name];
        assert.equal(
          lib.verifyAgentSkillsManifest(copy, publicKey),
          false,
          `${next.join(".")} missing`,
        );
      }
    }
  }
  mutateLeaves(original);
  assert.equal(
    lib.verifyAgentSkillsManifest(
      { ...original, extra: "unsigned" },
      publicKey,
    ),
    false,
  );
  const { signature_ed25519, payload_sha256, ...payload } =
    structuredClone(original);
  payload.skills[0].description = "Modified even after rehashing";
  assert.equal(
    lib.verifyAgentSkillsManifest(
      {
        ...payload,
        payload_sha256: sha(canonical(payload)),
        signature_ed25519,
      },
      publicKey,
    ),
    false,
  );
  const changedByte = Buffer.from(raw);
  changedByte[changedByte.length - 2] ^= 1;
  for (const bytes of [
    changedByte,
    Buffer.concat([raw, Buffer.from("\n")]),
    raw.subarray(0, raw.length - 1),
  ])
    assert.equal(
      lib.verifyAgentSkillsManifest(original, publicKey, bytes),
      false,
    );
  assert.equal(
    lib.verifyAgentSkillsManifest(
      { ...original, signature_ed25519: signature_ed25519 + "=" },
      publicKey,
    ),
    false,
  );
});

test("malformed manifests, unsafe signing inputs and incorrect trust material never verify", () => {
  for (const value of [
    null,
    [],
    {},
    "manifest",
    { ...build(), skills: [] },
    { ...build(), issued_at: "yesterday" },
  ])
    assert.equal(lib.verifyAgentSkillsManifest(value, publicKey), false);
  for (const trusted of [key, {}, null, "invalid public key"])
    assert.equal(lib.verifyAgentSkillsManifest(build(), trusted, raw), false);
  assert.throws(() => lib.buildAgentSkillsManifest(publicKey, input()));
  for (const options of [
    { now: NaN },
    { rawSkillText: "missing frontmatter" },
    { rawSkillText: Buffer.from([255]) },
    { x402: { enabled: "yes", network: "eip155:8453" } },
  ])
    assert.throws(() => build(options));
  const changedDescription = rawText.replace(
    metadata.description,
    "A changed frontmatter description.",
  );
  const changed = build({ rawSkillText: changedDescription });
  assert.equal(
    changed.skills[0].description,
    "A changed frontmatter description.",
  );
  assert.ok(
    lib.verifyAgentSkillsManifest(changed, publicKey, changedDescription),
  );
  assert.equal(
    lib.verifyAgentSkillsManifest(build(), publicKey, changedDescription),
    false,
  );
  for (const network of ["eip155:8453", "eip155:84532"]) {
    const m = build({ x402: { enabled: true, network } });
    assert.deepEqual(m.skills[0].payment_rails.x402, {
      enabled: true,
      version: 2,
      network,
      scheme: "exact",
    });
  }
});

test("agent skills, daily beacons, manifest guards and context guards cannot replay across domains", () => {
  const m = build();
  const b = beacon.buildDailyGroundingBeacon(key, {
    now: at,
    bitcoinTimeAnchor: beacon.degradedBitcoinAnchor(),
    x402: input().x402,
  });
  const p = guard.pinGuardManifest(
    {
      server_id: "synthetic-local",
      tools: [{ name: "echo", inputSchema: { type: "object" } }],
    },
    key,
  ).receipt;
  const c = context.evaluateContextPoisoning(
    {
      source_id: "synthetic-local",
      items: [{ id: "one", source_type: "rag_chunk", content: "Benign data." }],
    },
    key,
    at,
  );
  for (const [receipt, domain] of [
    [b, beacon.DAILY_GROUNDING_DOMAIN],
    [p, "bitcoin-stratigraphy/mcp-manifest-guard/v1\n"],
    [c, context.CONTEXT_GUARD_DOMAIN],
  ]) {
    assert.ok(independentlyVerify(receipt, publicKey, domain));
    assert.equal(independentlyVerify(m, publicKey, domain), false);
    assert.equal(independentlyVerify(receipt, publicKey), false);
    assert.equal(lib.verifyAgentSkillsManifest(receipt, publicKey), false);
    // Even recomputing the new-domain signature cannot turn the wrong schema
    // into a valid skills manifest.
    const { signature_ed25519, ...unsigned } = receipt;
    const resigned = {
      ...unsigned,
      signature_ed25519: sign(
        null,
        Buffer.from(lib.AGENT_SKILLS_MANIFEST_DOMAIN + canonical(unsigned)),
        key,
      ).toString("base64url"),
    };
    assert.equal(lib.verifyAgentSkillsManifest(resigned, publicKey), false);
  }
  assert.equal(beacon.verifyDailyGroundingBeacon(m, publicKey), false);
  assert.equal(guard.verifyGuardReceipt(m, publicKey), false);
  assert.equal(context.verifyContextGuardReceipt(m, publicKey), false);
});

test("API serves exact skill bytes and a live manifest verifiable against its unchanged canonical JWKS", async (t) => {
  const origin = await host(t);
  const response = await fetch(origin + "/SKILL.md");
  const bytes = Buffer.from(await response.arrayBuffer());
  checkSkill(response, bytes);
  const manifestResponse = await fetch(origin + manifestPath);
  assert.equal(manifestResponse.status, 200);
  assert.equal(
    manifestResponse.headers.get("content-type"),
    "application/json; charset=utf-8",
  );
  assert.equal(manifestResponse.headers.get("cache-control"), cacheControl);
  assert.equal(
    manifestResponse.headers.get("x-content-type-options"),
    "nosniff",
  );
  const manifest = await manifestResponse.json();
  assert.equal(
    manifestResponse.headers.get("x-stratigraphy-issuer-kid"),
    manifest.issuer_kid,
  );
  const jwks = await (await fetch(origin + "/.well-known/jwks.json")).json();
  const jwk = jwks.keys.find((k) => k.kid === manifest.issuer_kid);
  assert.ok(jwk);
  assert.ok(lib.verifyAgentSkillsManifest(manifest, jwk, bytes));
  assert.ok(
    independentlyVerify(manifest, createPublicKey({ key: jwk, format: "jwk" })),
  );
  assert.equal(manifest.skills[0].skill_sha256, sha(bytes));
  assert.equal(manifest.skills[0].content_bytes, bytes.length);
  noCredentials(JSON.stringify(manifest));
  assert.equal(
    (await fetch(origin + "/SKILL.md", { method: "HEAD" })).headers.get(
      "content-length",
    ),
    String(raw.length),
  );
  const result = context.evaluateContextPoisoning(
    {
      source_id: "served-skill",
      items: [
        {
          id: "skill",
          source_type: "rag_chunk",
          content: bytes.toString("utf8"),
        },
      ],
    },
    key,
    at,
  );
  assert.equal(result.verdict, "CLEAN");
  assert.equal(result.allow_ingestion, true);
  assert.equal(result.finding_count, 0);
});

test("both endpoints follow refreshed bytes rather than a stale hash or mutable filename", async (t) => {
  let bytes = raw;
  const origin = await host(t, { readSkill: async () => bytes });
  const first = await (await fetch(origin + manifestPath)).json();
  bytes = Buffer.concat([raw, Buffer.from("\n")]);
  const next = await (await fetch(origin + manifestPath)).json();
  const served = Buffer.from(
    await (await fetch(origin + "/SKILL.md")).arrayBuffer(),
  );
  assert.notEqual(next.skills[0].skill_sha256, first.skills[0].skill_sha256);
  assert.equal(next.skills[0].skill_sha256, sha(served));
  assert.equal(next.skills[0].content_bytes, served.length);
  assert.ok(lib.verifyAgentSkillsManifest(next, publicKey, served));
  assert.equal(lib.verifyAgentSkillsManifest(first, publicKey, served), false);
});

test("skill discovery shares the 120/min per-client budget and never throttles other clients", async (t) => {
  let clock = at;
  let reads = 0;
  const origin = await host(t, {
    now: () => clock,
    readSkill: async () => {
      reads++;
      return raw;
    },
  });
  const headers = { "X-Forwarded-For": "203.0.113.11" };
  for (let i = 0; i < 120; i++) {
    const r = await fetch(origin + (i % 2 ? "/SKILL.md" : manifestPath), {
      headers,
    });
    assert.equal(r.status, 200);
    await r.arrayBuffer();
  }
  const refused = await fetch(origin + manifestPath, { headers });
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  assert.equal(reads, 120);
  assert.equal(
    (
      await fetch(origin + manifestPath, {
        headers: { "X-Forwarded-For": "203.0.113.12" },
      })
    ).status,
    200,
  );
  clock += 60_001;
  assert.equal((await fetch(origin + manifestPath, { headers })).status, 200);
});

test("missing files, bad keys and errors return explicit non-cacheable failures without leaking details", async (t) => {
  for (const [options, signingKey] of [
    [
      {
        readSkill: async () => {
          throw Object.assign(new Error("PRIVATE synthetic path/config"), {
            code: "ENOENT",
          });
        },
      },
      key,
    ],
    [{ readSkill: async () => Buffer.from("malformed") }, key],
    [{}, publicKey],
  ]) {
    const origin = await host(t, options, signingKey);
    const r = await fetch(origin + manifestPath);
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const body = await r.text();
    assert.doesNotMatch(
      body,
      /PRIVATE|synthetic|signature_ed25519|verdict|issuer_kid/,
    );
  }
  const origin = await host(t, {
    readSkill: async () => {
      throw Object.assign(new Error("missing"), { code: "ENOENT" });
    },
  });
  assert.equal((await fetch(origin + "/SKILL.md")).status, 404);
});

test("HEAD, writes, exact boundaries and API aliases preserve the read-only publication", async (t) => {
  const origin = await host(t);
  for (const path of ["/SKILL.md", manifestPath]) {
    const head = await fetch(origin + path + "?install=1", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    for (const method of ["POST", "PUT", "DELETE"]) {
      const write = await fetch(origin + path, { method });
      assert.equal(write.status, 405);
      assert.equal(write.headers.get("allow"), "GET, HEAD");
    }
    const alias = "/api" + path;
    assert.equal(
      rewriteApiRootAlias(alias + "?install=1"),
      path + "?install=1",
    );
    assert.equal((await fetch(origin + alias)).status, 200);
  }
  assert.equal(rewriteApiRootAlias("/api/SKILL.md-evil"), "/api/SKILL.md-evil");
  assert.equal((await fetch(origin + "/SKILL.md-evil")).status, 404);
});

for (const directory of ["public", "dist/public"]) {
  test(`${directory}: frontend publication retains exact raw Markdown headers, bytes and HEAD behavior`, async (t) => {
    const origin = await listen(
      t,
      createFrontendApp({
        publicDirectory: fileURLToPath(new URL(directory, dashboard)),
      }),
    );
    const response = await fetch(origin + "/SKILL.md?install=1");
    checkSkill(response, Buffer.from(await response.arrayBuffer()));
    const head = await fetch(origin + "/SKILL.md", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), String(raw.length));
    assert.equal(await head.text(), "");
    const write = await fetch(origin + "/SKILL.md", { method: "POST" });
    assert.equal(write.status, 405);
    assert.equal((await fetch(origin + "/missing-SKILL.md")).status, 404);
  });
  test(`${directory}: one exact llms bullet discovers the skill and manifest while preserving every prior byte`, async (t) => {
    const origin = await listen(
      t,
      createFrontendApp({
        publicDirectory: fileURLToPath(new URL(directory, dashboard)),
      }),
    );
    const response = await fetch(origin + "/llms.txt");
    assert.equal(response.status, 200);
    const text = await response.text();
    const marker = "## Daily Agent Security Grounding & Anti-Rug-Pull Guard";
    const section = text.slice(
      text.indexOf(marker),
      text.indexOf("\n## ", text.indexOf(marker) + marker.length),
    );
    assert.equal(text.split(skillBullet).length - 1, 1);
    assert.ok(section.includes(skillBullet));
    assert.match(
      section,
      /Daily Security Grounding Runbook[^\n]+\n- \[Drop-In Agent Skill/,
    );
    assert.equal(
      sha(withoutPublishedClientSection(text).replace(skillBullet + "\n", "").replace(pqcBullet + "\n", "")),
      "4a95dd4ff23b308d770a7caa98f6b2b8dfa985acd85a0196bf987f95ee953cba",
    );
    assert.match(text, /^# [^\n]+\n\n> /);
    assert.equal((text.match(/^# /gm) ?? []).length, 1);
    noCredentials(text);
  });
}

test("production and source assets share exact published bytes and no secret or workspace copy", async () => {
  assert.deepEqual(await readAgentSkillFile(), raw);
  assert.deepEqual(
    await readFile(
      new URL("../artifacts/api-server/dist/public/SKILL.md", import.meta.url),
    ),
    raw,
  );
  assert.deepEqual(
    await readFile(new URL("dist/public/SKILL.md", dashboard)),
    raw,
  );
});
