#!/usr/bin/env node
// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
//
// Standalone NIST FIPS 205 SLH-DSA-SHA2-128s keypair generator.
// Prints a fresh BS_PQC_SLH_DSA_SECRET_KEY_HEX (128 hex chars / 64 bytes),
// public key hex + base64url (32 bytes), and RFC 9964 AKP JWK preview.

import { createHash, randomBytes } from "node:crypto";
import { slh_dsa_sha2_128s } from "../artifacts/api-server/node_modules/@noble/post-quantum/slh-dsa.js";

const kid = process.argv[2]?.trim() || "bs-slh-dsa-sha2-128s-v1";
const seed = new Uint8Array(randomBytes(48));
const { secretKey, publicKey } = slh_dsa_sha2_128s.keygen(seed);

if (secretKey.length !== 64 || publicKey.length !== 32) {
  throw new Error(
    `Unexpected SLH-DSA-SHA2-128s key lengths: sk=${secretKey.length}, pk=${publicKey.length}`,
  );
}

const secretHex = Buffer.from(secretKey).toString("hex");
const publicHex = Buffer.from(publicKey).toString("hex");
const publicBase64Url = Buffer.from(publicKey).toString("base64url");

const jwk = {
  kty: "AKP",
  alg: "SLH-DSA-SHA2-128s",
  use: "sig",
  kid,
  pub: publicBase64Url,
};

const thumbprintSha256 = createHash("sha256")
  .update(JSON.stringify({ alg: jwk.alg, kty: jwk.kty, pub: jwk.pub }), "utf8")
  .digest("base64url");

console.log("# ===========================================================================");
console.log("# WARNING: NEVER commit BS_PQC_SLH_DSA_SECRET_KEY_HEX to Git, docs, or .env!");
console.log("# Store it ONLY in your deployment secret manager (e.g., Replit Secrets).");
console.log("# ===========================================================================");
console.log("");
console.log(`BS_PQC_SLH_DSA_SECRET_KEY_HEX=${secretHex}`);
console.log(`BS_PQC_SLH_DSA_KID=${kid}`);
console.log("");
console.log(`# Public Key (32 bytes hex):       ${publicHex}`);
console.log(`# Public Key (32 bytes base64url): ${publicBase64Url}`);
console.log(`# RFC 7638/9964 JWK Thumbprint:    ${thumbprintSha256}`);
console.log("# RFC 9964 AKP Public JWK Preview:");
console.log(JSON.stringify(jwk, null, 2));
