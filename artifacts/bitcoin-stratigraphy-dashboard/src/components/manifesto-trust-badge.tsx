// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import React from "react";
import { CodeBlock } from "./code-block";

const BADGE_URL =
  "https://img.shields.io/badge/Secured_by-Bitcoin_Stratigraphy-F7931A?style=for-the-badge&logo=bitcoin&logoColor=white";
const BADGE_MARKDOWN = `[![Secured by Bitcoin Stratigraphy](${BADGE_URL})](https://bitcoinstratigraphy.com)`;

export default function ManifestoTrustBadge() {
  return (
    <section id="fiduciary-trust-badge" className="mf-trust-badge">
      <h2>8. The Fiduciary Trust Badge</h2>
      <p>
        Developers utilizing our L402 circuit breakers and Ed25519 Truth Receipts
        can display the official trust badge on their repositories to guarantee
        Article 12 compliance to their users.
      </p>
      <a href="https://bitcoinstratigraphy.com" aria-label="Bitcoin Stratigraphy">
        <img
          src={BADGE_URL}
          alt="Secured by Bitcoin Stratigraphy"
          className="mf-trust-badge-preview"
        />
      </a>
      <CodeBlock
        code={BADGE_MARKDOWN}
        badgeLabel="MARKDOWN"
        ariaLabel="Trust badge Markdown"
        copyLabel="Copy Markdown"
      />
    </section>
  );
}
