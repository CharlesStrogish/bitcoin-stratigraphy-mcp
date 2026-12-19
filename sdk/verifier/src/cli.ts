#!/usr/bin/env node
// Copyright (c) 2026 Charles R. Strogish.
// Licensed under the MIT License.
// 100% offline CLI verifier (zero network calls).
import { readFileSync } from "node:fs";
import {
  inspectA2aAgentCard,
  inspectMcpManifest,
  verifyAnyArtifact,
  verifyCausalChain,
  verifyCovenantPin,
  verifyGuardReceipt,
  verifyMandateWitness,
  verifyStratumHead,
  verifyStratumReport,
  type JwkSet,
} from "./core.js";

function usage(): string {
  return [
    "Usage (100% offline, zero network calls):",
    "  bs-verify verify       <artifact.json> --jwks <jwks.json> [--pqc-jwks <jwks-pqc.json>]",
    "  bs-verify receipt      <artifact.json> --jwks <jwks.json> [--pqc-jwks <jwks-pqc.json>]",
    "  bs-verify chain        <chain.json>    --jwks <jwks.json>",
    "  bs-verify mandate      <witness.json>  --jwks <jwks.json> [--pqc-jwks <jwks-pqc.json>]",
    "  bs-verify stratum-head <head.json>     --jwks <jwks.json>",
    "  bs-verify stratum      <report.json>   --jwks <jwks.json> [--pqc-jwks <jwks-pqc.json>]",
    "  bs-verify covenant     <covenant.json> [--rules <covenant-rules.json>] [--jwks <jwks.json>] [--pin <sha256>]",
    "  bs-verify inspect      <file.json>     [--type auto|mcp|a2a] [--expected-sha256 <64-hex>]",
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
  if (command === "--help" || command === "-h") {
    process.stdout.write(`${usage()}\n`);
    process.exit(0);
  }
  if (!command || !targetPath) {
    process.stderr.write(`${usage()}\n`);
    process.exit(1);
  }
  const flags = parseFlags(rest);
  const artifact = readJson(targetPath);

  if (command === "verify") {
    const jwksPath = flags.get("--jwks");
    if (!jwksPath) throw new Error("--jwks <file> is required");
    const jwks = readJson(jwksPath) as JwkSet;
    const pqcJwksPath = flags.get("--pqc-jwks");
    const pqcJwks = pqcJwksPath ? (readJson(pqcJwksPath) as JwkSet) : undefined;
    const result = await verifyAnyArtifact(artifact, { jwks, pqcJwks });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.valid ? 0 : 1);
  }

  if (command === "stratum-head") {
    const jwksPath = flags.get("--jwks");
    if (!jwksPath) throw new Error("--jwks <file> is required");
    const jwks = readJson(jwksPath) as JwkSet;
    const result = await verifyStratumHead(artifact, { jwks });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.valid ? 0 : 1);
  }

  if (command === "stratum") {
    const jwksPath = flags.get("--jwks");
    if (!jwksPath) throw new Error("--jwks <file> is required");
    const jwks = readJson(jwksPath) as JwkSet;
    const pqcJwksPath = flags.get("--pqc-jwks");
    const pqcJwks = pqcJwksPath ? (readJson(pqcJwksPath) as JwkSet) : undefined;
    const result = await verifyStratumReport(artifact, { jwks, pqcJwks });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.valid ? 0 : 1);
  }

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

  if (command === "inspect") {
    const typeFlag = (flags.get("--type") ?? "auto").toLowerCase();
    const expectedSha = flags.get("--expected-sha256");
    if (!["auto", "mcp", "a2a"].includes(typeFlag)) {
      throw new Error(`Invalid --type value: ${typeFlag} (expected auto|mcp|a2a)`);
    }
    const obj =
      artifact !== null && typeof artifact === "object" && !Array.isArray(artifact)
        ? (artifact as Record<string, unknown>)
        : null;
    const looksLikeMcp =
      obj !== null &&
      (Array.isArray(obj.tools) ||
        (obj.result !== null &&
          typeof obj.result === "object" &&
          Array.isArray((obj.result as Record<string, unknown>).tools)));
    const looksLikeA2a =
      obj !== null &&
      (Array.isArray(obj.skills) ||
        (obj.capabilities !== null && typeof obj.capabilities === "object"));

    const mode =
      typeFlag === "mcp"
        ? "mcp"
        : typeFlag === "a2a"
          ? "a2a"
          : looksLikeMcp
            ? "mcp"
            : looksLikeA2a
              ? "a2a"
              : "mcp";

    if (mode === "a2a") {
      const result = await inspectA2aAgentCard(artifact);
      process.stdout.write(`${JSON.stringify({ mode: "a2a", ...result }, null, 2)}\n`);
      process.exit(result.pass ? 0 : 1);
    }
    const result = await inspectMcpManifest(artifact, {
      expectedManifestSha256: expectedSha,
    });
    process.stdout.write(`${JSON.stringify({ mode: "mcp", ...result }, null, 2)}\n`);
    process.exit(result.pass ? 0 : 1);
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((err) => {
  process.stderr.write(
    `${JSON.stringify({ valid: false, error: err instanceof Error ? err.message : String(err) })}\n`,
  );
  process.exit(1);
});
