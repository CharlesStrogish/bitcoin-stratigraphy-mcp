// Shared public onboarding text; no browser APIs or unverified live claims.
import React from "react";
export const SNIP_INSTALL = `mkdir -p skills/bitcoin-stratigraphy
curl -fsS -o skills/bitcoin-stratigraphy/SKILL.md https://bitcoinstratigraphy.com/SKILL.md
curl -fsS -o skills/bitcoin-stratigraphy/agent-skills.json https://bitcoinstratigraphy.com/.well-known/agent-skills.json
sha256sum skills/bitcoin-stratigraphy/SKILL.md
# Compare with skills[0].skill_sha256 in agent-skills.json, then verify the manifest signature on /grounding.`;
export const SNIP_BEACON = "curl -s https://bitcoinstratigraphy.com/api/v1/grounding/daily";
export const DISCOVERY = [
  { path: "SKILL.md", label: "/SKILL.md" },
  { path: "grounding.md", label: "/grounding.md" },
  { path: "llms.txt", label: "/llms.txt" },
  { path: ".well-known/agent-skills.json", label: "/.well-known/agent-skills.json" },
  { path: ".well-known/jwks.json", label: "/.well-known/jwks.json" },
] as const;
export const SNIP_DISCOVERY = DISCOVERY.map(d => `https://bitcoinstratigraphy.com${d.label}`).join("\n");

/** Honest static HTML for crawlers, replaced by the interactive React page.
 * No build-time signatures, cached anchors or fabricated browser verification.
 */
export default function GroundingCrawlerContent() {
  return <main className="app-shell"><div className="shell-inner">
    <header className="topbar"><h1>Daily AI Agent Security Grounding</h1>
      <p>A free Bitcoin-anchored daily beacon, signed SKILL.md distribution, and fail-closed $0.005 Base USDC x402 MCP manifest and context-poisoning guards.</p>
    </header>
    <section><h2>Live Auto-Verified Grounding Status</h2>
      <p>Live signatures and SKILL.md bytes are verified in your browser against explicit canonical JWKS. JavaScript with WebCrypto Ed25519 is required; no live verification has run in this static document.</p>
    </section>
    <section><h2>5-Step Pre-Flight Protocol &amp; Active Defense Matrix</h2>
      <p>The verified beacon supplies the ordered protocol and finding codes: verify the beacon, pin external MCP manifests, verify before tool execution, screen untrusted context, and anchor high-stakes audit trails.</p>
    </section>
    <section><h2>One-Click Agent Onboarding</h2>
      <h3>Install &amp; Verify SKILL.md</h3><pre data-copy-text={SNIP_INSTALL}>{SNIP_INSTALL}</pre>
      <h3>Fetch Daily Beacon</h3><pre data-copy-text={SNIP_BEACON}>{SNIP_BEACON}</pre>
      <h3>Agent Discovery Endpoints</h3>
      <ul>{DISCOVERY.map(d => <li key={d.path}><a href={`/${d.path}`}>{d.label}</a></li>)}</ul>
    </section>
    <section><h2>Universal Zero-Server Browser Ed25519 Receipt Verifier</h2>
      <p>Verify daily beacons, MCP manifest pin and verify receipts, context-poisoning guard receipts, and agent-skills manifests locally with native WebCrypto. Zero receipt data is transmitted to a server.</p>
      <p>Signature integrity does not establish freshness, Bitcoin consensus, or safe execution. Custom offline JWKS is explicit caller-supplied trust.</p>
    </section>
    <nav aria-label="Grounding navigation"><a href="/developers/">Developers</a> · <a href="/sandbox/">Sandbox</a> · <a href="/">Home</a></nav>
  </div></main>;
}
