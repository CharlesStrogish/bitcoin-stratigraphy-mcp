// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import React from "react";
import { CodeBlock } from "./code-block";

export const OFFLINE_VERIFY_COMMAND = `B=https://bitcoinstratigraphy.com/.well-known
for f in covenant covenant-rules jwks; do curl -sO $B/$f.json; done
npx -y -p @bitcoinstratigraphy/verify@0.1.0 bs-verify covenant covenant.json --rules covenant-rules.json --jwks jwks.json`;

export const OTS_VERIFY_COMMAND = `S=https://bitcoinstratigraphy.com
curl -sO $S/covenant-21-floor.json
curl -sO $S/covenant-21-floor.json.ots
ots verify covenant-21-floor.json.ots`;

/** Server-renderable: used by the prerendered /security and /audit pages. */
export function OfflineVerify() {
  return (
    <section id="offline-verify" aria-labelledby="offline-verify-title" data-testid="section-offline-verify">
      <h2 id="offline-verify-title">Verify Offline in 10 Seconds</h2>
      <CodeBlock code={OFFLINE_VERIFY_COMMAND} language="bash" testId="code-offline-verify" />
      <p>
        The first two lines download the files; <code>bs-verify</code> then checks the Ed25519 signatures and
        canonical hashes offline against <code>jwks.json</code>. A downloaded <code>jwks.json</code> shows which
        key the site publishes; pin that key separately if you need independent issuer trust.
      </p>
      <p>
        <code>bs-verify</code> does not check Bitcoin. Inclusion of the timestamp in Bitcoin block 978143 is
        verified separately with OpenTimestamps against your own Bitcoin node. The timestamped file,{" "}
        <code>covenant-21-floor.json</code>, has the same SHA-256 as the canonical hash <code>bs-verify</code> prints.
      </p>
      <CodeBlock code={OTS_VERIFY_COMMAND} language="bash" testId="code-ots-verify" />
    </section>
  );
}

export function PaycheckLink() {
  return (
    <a href="https://lumierepaycheck.org" target="_blank" rel="noopener noreferrer" data-testid="link-lumiere-paycheck">
      Lumière PayCheck · independent x402 endpoint scoring
    </a>
  );
}
