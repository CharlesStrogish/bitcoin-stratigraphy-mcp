import React from "react";
import {
  SANDBOX_DISCLAIMER,
  SANDBOX_DOCS_LABEL,
  SANDBOX_H1,
  SANDBOX_LICENSING_LABEL,
  SANDBOX_SUBHEADLINE,
  SANDBOX_UPGRADE_HEADING,
  SANDBOX_VERIFIER_LABEL,
} from "../lib/sandbox-seo";
import SandboxProofSections from "./sandbox-proof-sections";

/** Shared public copy, safe to render at build time without API clients. */
export function SandboxIntro() {
  return (
    <header className="fn-hero fn-rise sbx-hero">
      <p className="fn-kicker">Evaluation / Ed25519 + RFC 6962</p>
      <h1 className="fn-title sbx-title">{SANDBOX_H1}</h1>
      <p className="fn-lede">{SANDBOX_SUBHEADLINE}</p>
    </header>
  );
}

export function SandboxUpgradeStrip({ base }: { base: string }) {
  return (
    <section
      className="sbx-upgrade"
      aria-labelledby="sbx-upgrade-heading"
      data-testid="section-sandbox-upgrade"
    >
      <h2 id="sbx-upgrade-heading">{SANDBOX_UPGRADE_HEADING}</h2>
      <div className="sbx-upgrade-links">
        <a href={`${base}docs`} data-testid="link-sandbox-docs">
          {SANDBOX_DOCS_LABEL}
        </a>
        <a
          href={`${base}#enterprise-licensing`}
          data-testid="link-sandbox-licensing"
        >
          {SANDBOX_LICENSING_LABEL}
        </a>
      </div>
    </section>
  );
}

export default function SandboxCrawlerContent() {
  return (
    <main className="fn-page sbx-page">
      <div className="fn-shell sbx-shell">
        <SandboxIntro />
        <section className="sbx-bench">
          <h2>How the sandbox works</h2>
          <p>
            Edit a JSON audit event of up to 2,048 UTF-8 bytes and mint a
            receipt. The server hashes the exact bytes with SHA-256, builds an
            RFC 6962 single-leaf Merkle inclusion proof, and signs the
            evaluation receipt with Ed25519. Nothing is stored.
          </p>
          <p>{SANDBOX_DISCLAIMER}</p>
          <p>
            Enable JavaScript to mint and verify a receipt, or open the{" "}
            <a href="/static/verify.html">{SANDBOX_VERIFIER_LABEL}</a>.
          </p>
        </section>
        <SandboxUpgradeStrip base="/" />
        <SandboxProofSections base="/" />
        <nav aria-label="Primary">
          <a href="/developers/">Developers</a>
          {" / "}
          <a href="/audit/">Enterprise Audit</a>
          {" / "}
          <a href="/sandbox" aria-current="page">
            Sandbox
          </a>
        </nav>
      </div>
    </main>
  );
}
