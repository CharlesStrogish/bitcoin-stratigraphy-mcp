import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const section = (heading) => readme.split(`## ${heading}\n`)[1]?.split("\n## ")[0];

test("enterprise README preserves value propositions and links the audit report and recovery guide", () => {
  const capabilities = section("Enterprise Architecture & Capabilities");
  assert.ok(capabilities);
  for (const label of [
    "Fail-Closed Supply-Chain & Schema Defense (OWASP ASI04 / MCP03)",
    "Zero-Trust Security & Regression Discipline",
    "Cryptographic State Grounding & Auditability",
    "Post-Quantum Cryptographic Agility",
    "Flexible Enterprise Rails (L402, x402 & Prepaid Scanner Packs)",
    "The 21% Algorithmic Handshake", "Zero-Redirect Machine Discovery (`HTTP 200`)",
  ]) assert.ok(capabilities.includes(`**${label}:**`), label);
  assert.match(capabilities, /published security audit.*reports/);
  assert.match(capabilities, /historical snapshot of 1,064 regression and penetration tests/);
  assert.match(capabilities, /0 critical, high, medium, or low vulnerabilities detected/);
  assert.match(capabilities, /not a guarantee of zero vulnerabilities/);
  assert.match(capabilities, /1,878 passing tests/);
  assert.match(capabilities, /1,481 Node, 325 main Python, 15 additional Python, 29 standalone MCP, and 28 pipeline tests at 100% pipeline statement and branch coverage/);
  assert.doesNotMatch(readme, /hallucinat|immutable, un-forkable truth|1,344|1,488|1,869|1,876|\$500 L402 API authorization/i);
  for (const path of [
    "/.well-known/x402", "/.well-known/agent-card.json",
    "/.well-known/integrity.json", "/.well-known/jwks.json",
    "/llms.txt", "/llms-full.txt", "/openapi.json",
  ]) assert.ok(capabilities.includes(`\`${path}\``), path);
  assert.ok(readme.startsWith("# Bitcoin Stratigraphy — Fail-Closed AI Agent Security & MCP Server\n"));
  const sdks = section("4 Live Fail-Closed Client SDKs (PyPI & npm)");
  for (const name of [
    "@bitcoin-stratigraphy/sdk", "bitcoin-stratigraphy-enterprise",
    "bitcoin-stratigraphy-mcp-client", "@bitcoinstratigraphy/agent-yield",
  ]) assert.ok(sdks.includes(`\`${name}\``), name);
  const guards = section("3 Settlement-Verified x402 Security Guards ($0.005 Base USDC)");
  assert.ok(guards.includes("https://payapi.market/provider/bitcoin-stratigraphy"));
  for (const path of ["context/verify", "manifest/pin", "manifest/verify"]) {
    assert.ok(guards.includes(`POST /api/v1/guard/${path}`), path);
  }
  for (const [label, route] of [
    ["Enterprise Troubleshooting & Disaster Recovery", "/developers/enterprise-troubleshooting"],
    ["Zero-Trust Security Audit (1,064 Tests)", "/security"],
  ]) assert.ok(readme.includes(`[${label}](https://bitcoinstratigraphy.com${route})`));
});

test("hosted MCP quickstart precedes the published wrapper without promising unpaid access", () => {
  const install = section("1-Line Installation");
  assert.ok(install);
  assert.ok(install.indexOf("npx add-mcp 'https://bitcoinstratigraphy.com/mcp'") <
    install.indexOf("npm install @bitcoinstratigraphy/agent-yield"));
  assert.match(install, /live now for immediate Streamable HTTP/);
  assert.match(install, /is live on npm at \*\*0\.4\.0\*\*/);
  assert.ok(install.includes("https://www.npmjs.com/package/@bitcoinstratigraphy/agent-yield"));
  assert.ok(install.includes("https://www.npmjs.com/package/@bitcoin-stratigraphy/sdk"));
  assert.match(install, /is a different package, live on npm at \*\*0\.1\.0\*\*/);
  assert.doesNotMatch(install, /workspace-built|separate\s+npm registry release/);
  assert.match(install, /npm install @bitcoin-stratigraphy\/sdk/);
  for (const name of ["bitcoin-stratigraphy-enterprise", "bitcoin-stratigraphy-mcp-client"]) {
    assert.ok(readme.includes(`pip install ${name}`));
    assert.ok(readme.includes(`https://pypi.org/project/${name}/`));
  }
  assert.ok(readme.includes("Three registry packages (bitcoin-stratigraphy-enterprise, bitcoin-stratigraphy-mcp-client, and @bitcoinstratigraphy/agent-yield) ship via GitHub Actions OIDC Trusted Publishing with cryptographic build provenance attestations; @bitcoin-stratigraphy/sdk ships under 2FA-locked npm publishing with zero long-lived registry tokens."));
  assert.match(install, /paid calls still require authorized\s+L402 settlement/);
  assert.match(install, /serverPublicKey: independentlyTrustedServerPublicKeyPem/);
});

test("yield math and tool capacity retain their settlement and opt-in boundaries", () => {
  for (const content of [
    section("Enterprise Architecture & Capabilities"),
    section("Architecture Overview"),
  ]) {
    assert.match(content, /21% Agent Yield/);
    assert.match(content, /15% upstream origin allocation \+\s*6% verifying caller allocation/);
  }
  assert.match(readme, /12 paid tools, 2 free sandbox tools and 2 free discovery tools/);
  assert.match(readme, /Add `payment\.get_escrow` and `proof\.attest_pqc` .* for 18 active live tools, then the 2 opt-in\s+`clearing\.\*` tools/s);
  assert.match(readme, /accounting\s+remains ledger-only, with no automatic disbursement/);
  assert.match(readme, /Integer-msat\s+rounding preserves the original pool exactly/);
  for (const heading of [
    "Enterprise Architecture", "Licensing, IP & Enterprise Terms",
    "Limitation of Liability & Hold Harmless", "Architecture Overview",
    "Key Capabilities", "Tool Directory", "Public Auto-Discovery",
  ]) assert.ok(section(heading), heading);
});
