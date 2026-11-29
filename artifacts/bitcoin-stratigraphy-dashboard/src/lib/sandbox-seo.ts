import { siteUrl } from "./site";

export const SANDBOX_PATH = "/sandbox";
export const SANDBOX_TITLE =
  "30-Second Zero-Wallet Notary Sandbox | Bitcoin Stratigraphy";
export const SANDBOX_DESCRIPTION =
  "Mint a free Ed25519-signed evaluation receipt with an RFC 6962 Merkle inclusion proof, then verify it offline. Sandbox only: not anchored to Bitcoin L1.";
/** Served directly with HTTP 200, so the canonical form has no trailing slash. */
export const SANDBOX_URL = siteUrl(SANDBOX_PATH);

export const SANDBOX_H1 = "30-Second Zero-Wallet Notary Sandbox";
export const SANDBOX_SUBHEADLINE =
  "Generate a real Ed25519-signed evaluation receipt and RFC 6962 Merkle inclusion proof in your browser\u2014no Lightning wallet, signup, or credit card required. Download the bundle and verify it completely offline.";
export const SANDBOX_DISCLAIMER =
  "SANDBOX EVALUATION RECEIPT \u2014 Cryptographically signed for offline verifier testing only. Not anchored to Bitcoin L1 via OpenTimestamps. Upgrade to L402 proof.notarize for production audit trails.";
export const SANDBOX_MINT_LABEL = "Mint Verifiable Demo Receipt";
export const SANDBOX_DOWNLOAD_LABEL = "Download Receipt JSON";
export const SANDBOX_COPY_LABEL = "Copy Receipt JSON";
export const SANDBOX_VERIFIER_LABEL =
  "Open Offline Verifier (/static/verify.html)";
export const SANDBOX_UPGRADE_HEADING =
  "Ready for Bitcoin L1 OpenTimestamps Anchoring?";
export const SANDBOX_DOCS_LABEL = "Developer Docs (/docs)";
export const SANDBOX_LICENSING_LABEL =
  "Scanner Packs & Cold-Storage AGPLv3 Waivers (/#enterprise-licensing)";
export const SANDBOX_FILENAME = "bitcoin-stratigraphy-sandbox-receipt.json";
export const SANDBOX_MAX_BYTES = 2048;
