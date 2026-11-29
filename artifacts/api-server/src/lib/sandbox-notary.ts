// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createHash, createPublicKey, type KeyObject } from "node:crypto";
import {
  canonical,
  issuerKeyId,
  signIssuerPayload,
} from "./article12-signature";
import { canonicalUrl } from "./public-site";

export const SANDBOX_NOTICE =
  "Non-commercial evaluation only. Not a paid production attestation, authenticated agent execution, commercial license or Bitcoin/OpenTimestamps anchor.";
export const SANDBOX_UPGRADE_PATHS = {
  mcp_endpoint: canonicalUrl("/mcp"),
  docs_url: canonicalUrl("/docs"),
  enterprise_licensing_url: canonicalUrl("/#enterprise-licensing"),
};
const sha = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest();

/** Pure signing: caller supplies an already-loaded key; no storage or network. */
export function mintSandboxReceipt(
  payload: string,
  label: string | undefined,
  key: KeyObject,
  now = new Date(),
) {
  const bytes = Buffer.byteLength(payload, "utf8");
  if (!payload.trim() || bytes > 2048)
    throw new Error("Payload must be non-empty and at most 2048 UTF-8 bytes");
  if (label !== undefined && label.length > 80)
    throw new Error("Label must be at most 80 characters");
  const base = {
    receipt_type: "sandbox_evaluation_commitment",
    sandbox: true,
    evaluation_only: true,
    ots_anchored: false,
    attestation_tier: "sandbox_demo",
    bitcoin_finality: "none_sandbox_only",
    non_commercial_notice: SANDBOX_NOTICE,
    proof_scope:
      "Single-leaf in-memory demo; not a persisted or public append-only log.",
    payload_sha256: sha(Buffer.from(payload, "utf8")).toString("hex"),
    payload_utf8_bytes: bytes,
    label: (label ?? "").replace(/[<>\u0000-\u001f\u007f]/g, "").trim(),
    issued_at: now.toISOString(),
    issuer_key_id: issuerKeyId(key),
  };
  const leaf = Buffer.concat([
    Buffer.from(base.payload_sha256, "hex"),
    sha(canonical(base)),
    sha("bitcoin-stratigraphy/sandbox/demo/v1"),
  ]);
  const root = sha(Buffer.concat([Buffer.from([0]), leaf])).toString("hex");
  const receipt = signIssuerPayload(
    {
      ...base,
      leaf_preimage: leaf.toString("hex"),
      execution_leaf_hash: root,
      merkle_root: root,
      tree_size: 1,
      leaf_index: 0,
      audit_path: [],
    },
    key,
    "sandbox-ed25519-v1",
    "bitcoin-stratigraphy/sandbox-notary/v1\n",
  );
  return {
    sandbox: true as const,
    payload_sha256: base.payload_sha256,
    receipt: {
      bundle_type: "sandbox-notary-bundle-v1" as const,
      public_key_pem: createPublicKey(key)
        .export({ type: "spki", format: "pem" })
        .toString(),
      receipt,
    },
    verification: {
      verifier_url: canonicalUrl("/static/verify.html"),
      key_id: base.issuer_key_id,
      algorithm: "Ed25519" as const,
      merkle_standard: "RFC 6962" as const,
    },
    upgrade_paths: { ...SANDBOX_UPGRADE_PATHS },
  };
}
