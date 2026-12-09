/** Micro-Strike 3.3 below-fold proof sections. Copy is verbatim; shared by
 * the interactive page and crawler content so both render identical text. */
import React from "react";

const PROOF_CARDS = [
  {
    id: "registry",
    title: "Official MCP Registry Verified",
    body: "Published as an active domain-verified remote server under com.bitcoinstratigraphy/mcp via HTTP Ed25519 domain proof.",
    label: "Inspect /server.json",
    path: "server.json",
  },
  {
    id: "manifest",
    title: "Ed25519-Sealed Tool Manifest",
    body: "All 18 active live production tools inside our 20-tool MCP surface (18 active live + 2 host-enabled clearing) are cryptographically signed at boot so agents detect OWASP MCP03 schema tampering before execution.",
    label: "Inspect Tool Signatures",
    path: ".well-known/integrity.json",
  },
  {
    id: "agent-card",
    title: "Signed A2A v1.0 Agent Card & JWKS",
    body: "Detached RFC 8785 JCS + RFC 7515 EdDSA signatures bound to a public JWKS key identity—any single-byte modification fails verification deterministically.",
    label: "Inspect Signed Agent Card",
    path: ".well-known/agent-card.json",
  },
  {
    id: "stateless",
    title: "Stateless Sandbox & Non-Custodial Settlement",
    body: "Sandbox payloads are hashed in memory and discarded immediately. Production enterprise waivers settle directly to air-gapped BIP-84 cold storage with zero third-party custody.",
    label: "Review Security Architecture",
    path: "security",
  },
] as const;

const MATRIX_COLUMNS = [
  "Capability",
  "Zero-Wallet Sandbox (Free)",
  "Production MCP & Enterprise Waivers",
] as const;

const MATRIX_ROWS = [
  [
    "Cryptographic Proof",
    "Ed25519 Signature + RFC 6962 Merkle Proof",
    "Ed25519 + RFC 6962 + Bitcoin L1 OpenTimestamps Anchoring",
  ],
  [
    "Data Retention",
    "100% Stateless in-memory (2,048-byte cap)",
    "Zero-PII SHA-256 digest notarization & async L1 finality tracking",
  ],
  [
    "Independent Verification",
    "100% Offline via /static/verify.html",
    "100% Offline + Independent Bitcoin Full-Node Verification",
  ],
  [
    "Autonomous Access",
    "Browser demo, no wallet or signup",
    "20 MCP Tools via L402 Lightning, Scanner Packs, or BIP-84 Waivers",
  ],
] as const;

const GUIDE_STEPS = [
  {
    lead: "1. Hash & Sign In Memory:",
    body: "Your JSON audit event is hashed deterministically over exact UTF-8 bytes (SHA-256), wrapped in an RFC 6962 Merkle inclusion proof, and signed with our Ed25519 issuer key—without writing to disk or database.",
  },
  {
    lead: "2. Download the Self-Contained Bundle:",
    body: "Save the signed JSON receipt locally. Sandbox markers are cryptographically covered by the signature so evaluation receipts can never be altered or forged as Bitcoin-anchored proofs.",
  },
  {
    lead: "3. Verify Completely Offline:",
    body: "Drop the JSON bundle into /static/verify.html (even with your network disconnected) to verify the Ed25519 signature and Merkle root independently, then tamper with a single character to watch verification reject it.",
  },
] as const;

export default function SandboxProofSections({ base }: { base: string }) {
  return (
    <div className="sbx-proof" data-testid="section-sandbox-proof">
      <section
        className="sbx-proof-block"
        aria-labelledby="sbx-proof-heading"
        data-testid="section-sandbox-proof-grid"
      >
        <p className="fn-kicker">VERIFY, DON'T TRUST</p>
        <h2 id="sbx-proof-heading" className="sbx-proof-h2">
          Why Our 20 MCP Tools Are Verifiably Enterprise-Safe
        </h2>
        <p className="sbx-proof-intro">
          Every security claim behind Bitcoin Stratigraphy resolves to a live,
          machine-verifiable cryptographic artifact—zero black boxes, zero
          hidden custody.
        </p>
        <ul className="sbx-cards">
          {PROOF_CARDS.map((card, i) => (
            <li
              key={card.id}
              className="sbx-card"
              data-testid={`card-sandbox-proof-${card.id}`}
            >
              <span className="sbx-card-index" aria-hidden="true">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h3>{card.title}</h3>
              <p>{card.body}</p>
              <a
                className="sbx-card-link"
                href={`${base}${card.path}`}
                data-testid={`link-sandbox-proof-${card.id}`}
              >
                {card.label}
                <span aria-hidden="true"> -&gt;</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section
        className="sbx-proof-block"
        aria-labelledby="sbx-matrix-heading"
        data-testid="section-sandbox-matrix"
      >
        <h2 id="sbx-matrix-heading" className="sbx-proof-h2">
          Sandbox Evaluation vs. Production 20-Tool MCP Engine
        </h2>
        <div className="sbx-matrix-wrap">
          <table className="sbx-matrix">
            <thead>
              <tr>
                {MATRIX_COLUMNS.map((col) => (
                  <th key={col} scope="col">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MATRIX_ROWS.map(([cap, sandbox, prod]) => (
                <tr key={cap}>
                  <th scope="row">{cap}</th>
                  <td data-label={MATRIX_COLUMNS[1]}>{sandbox}</td>
                  <td data-label={MATRIX_COLUMNS[2]} className="is-prod">
                    {prod}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section
        className="sbx-proof-block"
        aria-labelledby="sbx-guide-heading"
        data-testid="section-sandbox-guide"
      >
        <h2 id="sbx-guide-heading" className="sbx-proof-h2">
          How Offline Cryptographic Verification Works
        </h2>
        <ol className="sbx-guide">
          {GUIDE_STEPS.map((step) => (
            <li key={step.lead}>
              <strong>{step.lead}</strong> {step.body}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
