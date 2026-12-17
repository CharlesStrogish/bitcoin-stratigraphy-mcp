#!/usr/bin/env node
// Copyright (c) 2026 Charles R. Strogish.
// Licensed under the MIT License.
// 100% offline CLI verifier (zero network calls).
import { readFileSync } from "node:fs";
import {
  verifyCausalChain,
  verifyCovenantPin,
  verifyGuardReceipt,
  verifyMandateWitness,
  type JwkSet,
} from "./core.js";

function usage(): string {
  return [
    "Usage (100% offline, zero network calls):",
    "  bs-verify receipt  <artifact.json> --jwks <jwks.json> [--pqc-jwks <jwks-pqc.json>]",
    "  bs-verify chain    <chain.json>    --jwks <jwks.json>",
    "  bs-verify mandate  <witness.json>  --jwks <jwks.json> [--pqc-jwks <jwks-pqc.json>]",
    "  bs-verify covenant <covenant.json> [--rules <covenant-rules.json>] [--jwks <jwks.json>] [--pin <sha256>]",
  ].join("\n");
}

function parseFlags(args: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith("--")) {
      const value = args[i + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for flag ${token}`);
      }
      flags.set(token, value);
      i++;
    }
  }
  return flags;
}

function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

async function main(): Promise<void> {
  const [command, targetPath, ...rest] = process.argv.slice(2);
  if (!command || !targetPath || command === "--help" || command === "-h") {
    process.stderr.write(`${usage()}\n`);
    process.exit(1);
  }
  const flags = parseFlags(rest);
  const artifact = readJson(targetPath);

  if (command === "receipt") {
    const jwksPath = flags.get("--jwks");
    if (!jwksPath) throw new Error("--jwks <file> is required");
    const jwks = readJson(jwksPath) as JwkSet;
    const pqcJwksPath = flags.get("--pqc-jwks");
    const pqcJwks = pqcJwksPath ? (readJson(pqcJwksPath) as JwkSet) : undefined;
    const result = await verifyGuardReceipt(artifact, { jwks, pqcJwks });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.valid ? 0 : 1);
  }

  if (command === "chain") {
    const jwksPath = flags.get("--jwks");
    if (!jwksPath) throw new Error("--jwks <file> is required");
    const jwks = readJson(jwksPath) as JwkSet;
    const result = await verifyCausalChain(
      Array.isArray(artifact) ? artifact : [artifact],
      { jwks },
    );
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.valid ? 0 : 1);
  }

  if (command === "mandate") {
    const jwksPath = flags.get("--jwks");
    if (!jwksPath) throw new Error("--jwks <file> is required");
    const jwks = readJson(jwksPath) as JwkSet;
    const pqcJwksPath = flags.get("--pqc-jwks");
    const pqcJwks = pqcJwksPath ? (readJson(pqcJwksPath) as JwkSet) : undefined;
    const result = await verifyMandateWitness(artifact, { jwks, pqcJwks });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.valid ? 0 : 1);
  }

  if (command === "covenant") {
    const rulesPath = flags.get("--rules");
    const jwksPath = flags.get("--jwks");
    const pin = flags.get("--pin");
    const result = await verifyCovenantPin(artifact, {
      covenantRules: rulesPath ? readJson(rulesPath) : undefined,
      jwks: jwksPath ? (readJson(jwksPath) as JwkSet) : undefined,
      expectedCanonicalSha256: pin,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.valid ? 0 : 1);
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((err) => {
  process.stderr.write(
    `${JSON.stringify({ valid: false, error: err instanceof Error ? err.message : String(err) })}\n`,
  );
  process.exit(1);
});
