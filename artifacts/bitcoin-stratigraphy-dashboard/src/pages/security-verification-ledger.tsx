// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import React from "react";
import { CopyValueBox } from "../components/code-block";
import snapshot from "../lib/security-regression-artifact.json";

const SURFACES = [
  {
    title: "Ed25519 Tool Manifest",
    description: "SHA-256 hashes + Ed25519 signatures sealing all 18 active live production tools inside our 20-tool MCP surface (18 active live + 2 host-enabled clearing) against OWASP MCP03 schema poisoning.",
    paths: ["/.well-known/integrity.json"],
  },
  {
    title: "Official MCP Registry Proof",
    description: "Active domain-verified remote server record for com.bitcoinstratigraphy/mcp.",
    paths: ["/server.json", "/.well-known/mcp-registry-auth"],
  },
  {
    title: "Signed A2A Agent Card & JWKS",
    description: "Detached RFC 8785 JCS + RFC 7515 EdDSA signatures bound to our public Ed25519 issuer key.",
    paths: ["/.well-known/agent-card.json", "/.well-known/jwks.json"],
  },
  {
    title: "Signed Founder's Agent Yield Covenant",
    description: "Autonomous swarms and SDKs can independently verify the permanent 2100 bps (21%) floor at boot against a pinned Ed25519 issuer key, and fail closed locally. Programmatic Agent Yield credits on qualifying paid calls—not guaranteed fiat returns. Signatures make changes tamper-evident; hosted software cannot prevent operator redeployment. Genuine OTS receipt: confirmed Bitcoin inclusion at block 978143. Digest binding, Merkle commitment and header proof-of-work verified against matching Blockstream and mempool.space public headers; this is not full-node chain validation.",
    paths: ["/.well-known/covenant.json", "/covenant-21-floor.json", "/covenant-21-floor.json.ots"],
  },
  {
    title: "Signed CRL & Offline Verifier",
    description: "Fail-closed Ed25519 revocation snapshot plus 30-second zero-wallet receipt minting and 100% offline tamper verification.",
    paths: ["/api/v1/compliance/revocation-snapshot", "/sandbox", "/static/verify.html"],
  },
];

export function RegressionArtifactReference({
  base = "/",
  companion = false,
}: {
  base?: string;
  companion?: boolean;
}) {
  const BASE = base.endsWith("/") ? base : `${base}/`;
  return (
    <div className="sec-artifact" data-testid={companion ? "security-regression-companion" : "security-regression-artifact"}>
      <p>
        <strong>Current Regression Snapshot:</strong>{" "}
        <a href={`${BASE}${snapshot.filename}`} download={snapshot.filename}>
          {snapshot.filename}
        </a>
      </p>
      {!companion ? (
        <div>
          <p><strong>Verified Baseline Commit SHA:</strong></p>
          <CopyValueBox
            value={snapshot.baselineCommit}
            badgeLabel="COMMIT SHA"
            ariaLabel="Copy baseline commit SHA to clipboard"
            codeTestId="text-regression-baseline"
            copyTestId="button-copy-regression-baseline"
          />
        </div>
      ) : null}
      <div>
        <p><strong>Artifact SHA-256:</strong></p>
        <CopyValueBox
          value={snapshot.sha256}
          badgeLabel="SHA-256"
          ariaLabel="Copy regression artifact SHA-256 to clipboard"
          dataRegressionSha256={snapshot.sha256}
          copyTestId={companion ? "button-copy-regression-companion-sha256" : "button-copy-regression-sha256"}
        />
      </div>
    </div>
  );
}

export default function SecurityVerificationLedger({ base = "/" }: { base?: string }) {
  const BASE = base.endsWith("/") ? base : `${base}/`;
  return (
    <>
      <section id="live-verification-surfaces" className="sec-first">
        <h2>Live Verification Surfaces (Verify, Don't Trust)</h2>
        <p>Every security control below resolves to a live cryptographic artifact or offline verifier—no prose claims require trust.</p>
        <div className="sec-verification-grid" data-testid="security-verification-grid">
          {SURFACES.map((surface) => (
            <div className="sec-block sec-verification-card" key={surface.title}>
              <h3>{surface.title}</h3>
              <p>{surface.description}</p>
              <ul aria-label={`${surface.title} endpoints`}>
                {surface.paths.map((path) => (
                  <li key={path}>
                    <a href={`${BASE}${path.slice(1)}`}><code>{path}</code></a>
                    {path === "/covenant-21-floor.json.ots" ? (
                      <p className="sec-ots-hint">
                        Binary OpenTimestamps proof (application/octet-stream) — verify with ots verify covenant-21-floor.json.ots or drop both files onto opentimestamps.org.
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
      <section id="current-regression-snapshot">
        <h2>Current Automated Regression Snapshot (2026-11-29)</h2>
        <p className="sec-verdict" data-testid="text-regression-totals">
          <strong>{snapshot.totalTests.toLocaleString("en-US")} automated test executions passing</strong>
          {" — "}{snapshot.nodeTests.toLocaleString("en-US")} Node, {snapshot.pythonTests} Python, {snapshot.pipelineTests} pipeline at {snapshot.pipelineCoveragePercent}% coverage, plus typecheck, production build, and zero-finding site/responsive audit.
        </p>
        <p>
          Verified baseline audit: {snapshot.routes} routes, {snapshot.links} links, and {snapshot.responsiveChecks} mobile/desktop responsive checks with {snapshot.findings} findings.
        </p>
        <p>
          This hashed artifact records automated regression output for the stated baseline commit and is strictly separate from the historical 1,064-test audit below. Automated test logs verify artifact integrity and regression coverage; they do not guarantee the absence of all vulnerabilities.
        </p>
        <RegressionArtifactReference base={BASE} />
      </section>
    </>
  );
}
