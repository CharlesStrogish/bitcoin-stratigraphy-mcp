// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
/* BEGIN SANDBOX VERIFIER */
globalThis.SandboxNotaryVerifier = (() => {
  "use strict";
  const enc = new TextEncoder();
  const canonical = v => Array.isArray(v) ? "[" + v.map(canonical).join(",") + "]" :
    v !== null && typeof v === "object" ? "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}" : JSON.stringify(v);
  const hex = bytes => Array.from(bytes, x => x.toString(16).padStart(2, "0")).join("");
  const hash = async bytes => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
  const unhex = (value, length) => {
    if (typeof value !== "string" || value.length !== length * 2 || !/^[0-9a-f]+$/.test(value)) throw Error("Invalid sandbox hex evidence");
    return Uint8Array.from(value.match(/../g), x => parseInt(x, 16));
  };
  const b64 = value => {
    if (typeof value !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw Error("Invalid sandbox base64");
    const out = Uint8Array.from(atob(value), x => x.charCodeAt(0));
    if (btoa(String.fromCharCode(...out)) !== value) throw Error("Noncanonical sandbox base64");
    return out;
  };
  async function verify(input, pinnedPem) {
    const bundle = typeof input === "string" ? JSON.parse(input) : input;
    if (bundle?.bundle_type !== "sandbox-notary-bundle-v1") throw Error("Expected a sandbox evaluation bundle");
    const { issuer_attestation: att, ...payload } = bundle.receipt || {};
    if (att?.version !== "sandbox-ed25519-v1" || att.algorithm !== "Ed25519") throw Error("Unsupported sandbox signature domain");
    if (payload.receipt_type !== "sandbox_evaluation_commitment" || payload.sandbox !== true ||
        payload.evaluation_only !== true || payload.ots_anchored !== false || payload.attestation_tier !== "sandbox_demo" ||
        payload.bitcoin_finality !== "none_sandbox_only" ||
        payload.non_commercial_notice !== "Non-commercial evaluation only. Not a paid production attestation, authenticated agent execution, commercial license or Bitcoin/OpenTimestamps anchor." ||
        payload.proof_scope !== "Single-leaf in-memory demo; not a persisted or public append-only log.") throw Error("Missing mandatory signed sandbox evaluation markers");
    const pem = pinnedPem === undefined ? bundle.public_key_pem : pinnedPem;
    if (typeof pem !== "string" || !/^-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----\s*$/.test(pem.trim())) throw Error("Expected one Ed25519 public key");
    const der = b64(pem.replace(/-----[A-Z ]+-----/g, "").replace(/\s/g, ""));
    if (der.length !== 44 || hex(der.slice(0, 12)) !== "302a300506032b6570032100") throw Error("Not an Ed25519 SPKI public key");
    const keyId = hex(await hash(der));
    if (keyId !== att.key_id || keyId !== payload.issuer_key_id) throw Error("Sandbox issuer fingerprint mismatch");
    const key = await crypto.subtle.importKey("spki", der, { name: "Ed25519" }, false, ["verify"]);
    const signature = b64(att.signature);
    if (signature.length !== 64 || !await crypto.subtle.verify("Ed25519", key, signature,
      enc.encode("bitcoin-stratigraphy/sandbox-notary/v1\n" + canonical(payload)))) throw Error("Sandbox Ed25519 signature is invalid");
    const { leaf_preimage, execution_leaf_hash, merkle_root, tree_size, leaf_index, audit_path, ...base } = payload;
    if (tree_size !== 1 || leaf_index !== 0 || !Array.isArray(audit_path) || audit_path.length !== 0) throw Error("Invalid sandbox single-leaf RFC 6962 proof");
    if (!Number.isInteger(base.payload_utf8_bytes) || base.payload_utf8_bytes < 1 || base.payload_utf8_bytes > 2048 ||
        typeof base.label !== "string" || base.label.length > 80 || typeof base.issued_at !== "string" ||
        !Number.isFinite(Date.parse(base.issued_at))) throw Error("Invalid signed sandbox metadata");
    const expected = concat(unhex(base.payload_sha256, 32), await hash(enc.encode(canonical(base))),
      await hash(enc.encode("bitcoin-stratigraphy/sandbox/demo/v1")));
    const leaf = unhex(leaf_preimage, 96);
    if (hex(leaf) !== hex(expected)) throw Error("Sandbox payload/metadata leaf binding is invalid");
    const root = hex(await hash(concat(new Uint8Array([0]), leaf)));
    if (root !== execution_leaf_hash || root !== merkle_root) throw Error("Sandbox RFC 6962 Merkle proof is invalid");
    return { verified: true, signature: true, merkle: true, evaluation_only: true, issuerKeyId: keyId, root,
      notice: "Evaluation only. The bundled public key proves mathematical consistency, not independently trusted issuer identity. No Bitcoin anchoring, authenticated agent identity or commercial license." };
  }
  return Object.freeze({ verify });
})();
/* END SANDBOX VERIFIER */
