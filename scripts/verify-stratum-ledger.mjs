#!/usr/bin/env node
// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
//
// Zero-dependency fail-closed RFC 6962 verifier for the PB-6 Global Public MCP Drift Stratum ledger.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_LOG_PATH = path.join(
  REPO_ROOT,
  "artifacts/api-server/src/data/public-mcp-stratum.jsonl",
);
const LOCKED_GENESIS_SERVER_ID = "com.bitcoinstratigraphy/mcp";
const LOCKED_GENESIS_LEAF_SHA256 =
  "11c8f39a61ba8c4e9d9bdd4922f7688f4e3967dc18a2e96fbd0beed065a40005";
const SHA256_HEX = /^[a-f0-9]{64}$/;

function jcs(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => jcs(v)).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${jcs(value[k])}`)
    .join(",")}}`;
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function computeRfc6962LeafHash(entrySha256Hex) {
  return sha256Hex(
    Buffer.concat([Buffer.from([0x00]), Buffer.from(entrySha256Hex, "hex")]),
  );
}

function computeRfc6962MerkleRoot(leafHexes) {
  if (leafHexes.length === 0) return sha256Hex(Buffer.alloc(0));
  const computeRange = (start, end) => {
    const count = end - start;
    if (count === 1) return Buffer.from(leafHexes[start], "hex");
    let split = 1;
    while (split * 2 < count) split *= 2;
    const left = computeRange(start, start + split);
    const right = computeRange(start + split, end);
    return createHash("sha256")
      .update(Buffer.concat([Buffer.from([0x01]), left, right]))
      .digest();
  };
  return computeRange(0, leafHexes.length).toString("hex");
}

function assertNoPrivateUrl(value, context) {
  if (typeof value !== "string") return;
  const lower = value.toLowerCase();
  if (
    lower.includes("localhost") ||
    lower.includes("127.0.0.1") ||
    lower.includes("169.254.") ||
    lower.includes("://10.") ||
    lower.includes("://192.168.") ||
    lower.startsWith("http://") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    throw new Error(`Private or non-HTTPS URL forbidden in ${context}: ${value}`);
  }
  if (lower.startsWith("https://")) {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
      host.includes(":")
    ) {
      throw new Error(`Private host forbidden in ${context}: ${value}`);
    }
  }
}

function parseLogPathArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--log-path" && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
  }
  return DEFAULT_LOG_PATH;
}

function verifyLedger(logPath) {
  if (!existsSync(logPath)) {
    throw new Error(`Stratum ledger not found: ${logPath}`);
  }
  const metaPath = logPath.endsWith(".jsonl")
    ? `${logPath.slice(0, -6)}-meta.json`
    : `${logPath}.meta.json`;
  if (!existsSync(metaPath)) {
    throw new Error(`Stratum metadata file not found: ${metaPath}`);
  }

  const rawLines = readFileSync(logPath, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (rawLines.length === 0) {
    throw new Error("Stratum ledger is empty");
  }

  const byServer = new Map();
  const leaves = [];
  let expectedPrevLeaf = "0".repeat(64);

  for (let i = 0; i < rawLines.length; i++) {
    const entry = JSON.parse(rawLines[i]);
    if (entry.observation_seq !== i) {
      throw new Error(
        `Non-monotonic observation_seq at line ${i}: expected ${i}, got ${entry.observation_seq}`,
      );
    }
    for (const field of [
      "prev_stratum_leaf_sha256",
      "server_key_sha256",
      "manifest_sha256",
      "entry_sha256",
      "rfc6962_leaf_sha256",
    ]) {
      if (typeof entry[field] !== "string" || !SHA256_HEX.test(entry[field])) {
        throw new Error(`Invalid 64-char hex ${field} at seq ${i}`);
      }
    }
    if (entry.prev_stratum_leaf_sha256 !== expectedPrevLeaf) {
      throw new Error(
        `Broken prev_stratum_leaf_sha256 chain at seq ${i}: expected ${expectedPrevLeaf}, got ${entry.prev_stratum_leaf_sha256}`,
      );
    }
    if (entry.public_identifier !== null) {
      assertNoPrivateUrl(entry.public_identifier, `jsonl[${i}].public_identifier`);
    }

    const coreParams = {
      observation_seq: entry.observation_seq,
      prev_stratum_leaf_sha256: entry.prev_stratum_leaf_sha256,
      server_key_sha256: entry.server_key_sha256,
      public_identifier: entry.public_identifier,
      manifest_sha256: entry.manifest_sha256,
      tool_count: entry.tool_count,
      verdict: entry.verdict,
      threat_codes: entry.threat_codes,
      observed_at: entry.observed_at,
    };
    const recomputedEntryHash = sha256Hex(jcs(coreParams));
    if (recomputedEntryHash !== entry.entry_sha256) {
      throw new Error(`entry_sha256 mismatch at seq ${i}`);
    }
    const recomputedLeafHash = computeRfc6962LeafHash(recomputedEntryHash);
    if (recomputedLeafHash !== entry.rfc6962_leaf_sha256) {
      throw new Error(`rfc6962_leaf_sha256 mismatch at seq ${i}`);
    }

    if (i === 0) {
      if (entry.public_identifier !== LOCKED_GENESIS_SERVER_ID) {
        throw new Error(
          `Genesis leaf 0 server mismatch: expected ${LOCKED_GENESIS_SERVER_ID}, got ${entry.public_identifier}`,
        );
      }
      if (entry.rfc6962_leaf_sha256 !== LOCKED_GENESIS_LEAF_SHA256) {
        throw new Error(
          `Genesis leaf 0 hash mismatch: expected ${LOCKED_GENESIS_LEAF_SHA256}, got ${entry.rfc6962_leaf_sha256}`,
        );
      }
    }

    leaves.push(entry.rfc6962_leaf_sha256);
    expectedPrevLeaf = entry.rfc6962_leaf_sha256;

    const list = byServer.get(entry.server_key_sha256) ?? [];
    list.push(entry);
    byServer.set(entry.server_key_sha256, list);
  }

  // Validate sidecar metadata JSON for private/localhost URLs and valid keys
  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    throw new Error("Stratum metadata must be a JSON object");
  }
  for (const [key, item] of Object.entries(meta)) {
    if (!SHA256_HEX.test(key)) {
      throw new Error(`Invalid server key in metadata: ${key}`);
    }
    if (!item || typeof item !== "object") {
      throw new Error(`Invalid metadata entry for ${key}`);
    }
    assertNoPrivateUrl(item.server_id, `meta[${key}].server_id`);
    if (typeof item.canonical_url !== "string" || !item.canonical_url.startsWith("https://")) {
      throw new Error(`Invalid canonical_url in metadata for ${key}`);
    }
    assertNoPrivateUrl(item.canonical_url, `meta[${key}].canonical_url`);
  }

  let totalDrift = 0;
  for (const list of byServer.values()) {
    for (let i = 1; i < list.length; i++) {
      if (list[i].manifest_sha256 !== list[i - 1].manifest_sha256) {
        totalDrift++;
      }
    }
  }

  return {
    tracked_public_servers: byServer.size,
    stratum_log_length: leaves.length,
    total_drift_transitions: totalDrift,
    genesis_leaf_sha256: leaves[0],
    latest_leaf_sha256: leaves[leaves.length - 1],
    stratum_merkle_root_sha256: computeRfc6962MerkleRoot(leaves),
  };
}

try {
  const summary = verifyLedger(parseLogPathArg(process.argv.slice(2)));
  process.stdout.write(`${JSON.stringify(summary)}\n`);
} catch (err) {
  process.stderr.write(
    `[verify-stratum-ledger] FAIL: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
}
