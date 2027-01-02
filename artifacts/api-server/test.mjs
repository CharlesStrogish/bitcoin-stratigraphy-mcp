import { build } from "esbuild";
import { cp, rm } from "node:fs/promises";

process.env.NOSTR_PRIVATE_KEY ??= "01".padStart(64, "0");
process.env.NODE_ENV = "test";

const outputs = [
  "./dist/sandbox-notary.test.js",
  "./dist/pqc-mcp-tool.test.js",
  "./dist/mcp-registry.test.js",
  "./dist/mcp-finality-tasks.test.js",
  "./dist/mcp-url-elicitation.test.js",
  "./dist/http402-next-action.test.js",
  "./dist/jcs.test.js",
  "./dist/a2a-discovery.test.js",
  "./dist/yield-covenant.test.js",
  "./dist/sep2127-discovery.test.js",
  "./dist/dynamic-pricing.test.js",
  "./dist/waiver-settlement.test.js",
  "./dist/fiat-continuity.test.js",
  "./dist/stripe-enterprise.test.js",
  "./dist/fiat-mint.test.js",
  "./dist/scanner.test.js",
  "./dist/universal-pass.test.js",
  "./dist/mcp-directory.test.js",
  "./dist/clearing.test.js",
  "./dist/yield-staking.test.js",
  "./dist/genesis-grant.test.js",
  "./dist/enterprise-webhook.test.js",
  "./dist/swarm-referral.test.js",
  "./dist/high-velocity.test.js",
  "./dist/yield-metrics.test.js",
  "./dist/claim-yield.test.js",
  "./dist/yield-oracle.test.js",
  "./dist/thermodynamic-pricing.test.js",
  "./dist/indexnow.test.js",
  "./dist/swarm-radar.test.js",
  "./dist/yield-proofs.test.js",
  "./dist/canonical-domain.test.js",
  "./dist/enterprise-treasury-firewall.test.js",
  "./dist/enterprise-credit-recovery.test.js",
  "./dist/enterprise-credit-yield.test.js",
  "./dist/enterprise-fleet.test.js",
  "./dist/enterprise-credit.test.js",
  "./dist/invoice-pow-postgres.test.js",
  "./dist/invoice-pow.test.js",
  "./dist/mcp-configuration.test.js",
  "./dist/liability-notice.test.js",
  "./dist/enterpriseEconomics.test.js",
  "./dist/certified-oracle.test.js",
  "./dist/affiliate-security.test.js",
  "./dist/swarm-protocol.test.js",
  "./dist/primaryStratigraphy.test.js",
  "./dist/escrow.test.js",
  "./dist/escrowLedger.test.js",
  "./dist/escrowRecovery.test.js",
  "./dist/startup-server.test.js",
  "./dist/provenancePersistence.unit.test.js",
  "./dist/stratigraphy.contract.test.js",
  "./dist/pricing.test.js",
  "./dist/settlement_redundancy.test.js",
  "./dist/coinos-uuid-settlement.test.js",
  "./dist/stream.test.js",
  "./dist/nostrAttestation.test.js",
  "./dist/agentReputation.test.js",
  "./dist/multiSettlement.test.js",
  "./dist/zkProof.test.js",
  "./dist/zkDrift.test.js",
  "./dist/zkDriftRoute.test.js",
  "./dist/meshGossip.test.js",
  "./dist/zkVerifierWorker.test.js",
  "./dist/dvm.test.js",
  "./dist/l402.test.js",
  "./dist/l402-caveats.test.js",
  "./dist/agent-id-binding.test.js",
  "./dist/nip98-agent-auth.test.js",
  "./dist/nip98-revocation.test.js",
  "./dist/article12-verifier.test.js",
  "./dist/mcp-stateless-transport.test.js",
  "./dist/mcp-response-signature.test.js",
  "./dist/payload-attestation.test.js",
  "./dist/mcp-async-webhooks.test.js",
  "./dist/mcp-pipeline.test.js",
  "./dist/receiptMesh.test.js",
  "./dist/announcer.test.js",
  "./dist/ledger.test.js",
  "./dist/orchestrator.test.js",
  "./dist/epistemicGrounding.test.js",
  "./dist/otsProvenance.test.js",
  "./dist/otsNotarization.test.js",
  "./dist/audit.test.js",
  "./dist/public-rate-limit.test.js",
  "./dist/postgres-ssl-mode.test.js",
  "./dist/api-root-aliases.test.js",
  "./dist/tool-integrity.test.js",
  "./dist/provenanceChain.test.js",
  "./dist/provenanceRoutes.test.js",
];

const provenancePersistenceTest = `
import test from "node:test";
import assert from "node:assert/strict";
import { persistProvenancePrefix } from "./src/services/provenancePersistence.ts";

const genesis = "0".repeat(64);
function stratum(day, hash, prevHash) {
  return { day, stratumHash: hash.repeat(64).slice(0, 64), prevHash };
}
function makePool(initial = []) {
  const state = { rows: [...initial], inserts: 0, locks: 0, failSelect: false };
  return {
    state,
    async connect() {
      let transactionRows = [...state.rows];
      return {
        async query(sql, values = []) {
          if (sql === "BEGIN") transactionRows = [...state.rows];
          else if (sql.startsWith("SELECT pg_advisory_xact_lock")) state.locks += 1;
          else if (sql.startsWith("SELECT day,")) {
            if (state.failSelect) throw new Error("database unavailable");
            return { rows: [...transactionRows] };
          } else if (sql.startsWith("INSERT INTO stratigraphy_provenance_strata")) {
            state.inserts += 1;
            transactionRows.push({
              day: values[0],
              stratum_hash: values[1],
              prev_hash: values[2],
            });
          } else if (sql === "COMMIT") state.rows = transactionRows;
          else if (sql === "ROLLBACK") transactionRows = [...state.rows];
          return { rows: [] };
        },
        release() {},
      };
    },
  };
}
const first = stratum(1, "a", genesis);
const second = stratum(2, "b", first.stratumHash);
const third = stratum(3, "c", second.stratumHash);

test("bootstraps an empty ledger then appends only the new suffix", async () => {
  const pool = makePool();
  await persistProvenancePrefix([first], pool);
  await persistProvenancePrefix([first, second, third], pool);
  assert.deepEqual(pool.state.rows.map((row) => row.day), [1, 2, 3]);
  assert.equal(pool.state.inserts, 3);
  assert.equal(pool.state.locks, 2);
});

test("rejects historical rewrites, truncation, and candidate gaps", async () => {
  const pool = makePool([
    { day: 1, stratum_hash: first.stratumHash, prev_hash: genesis },
    { day: 2, stratum_hash: second.stratumHash, prev_hash: first.stratumHash },
  ]);
  await assert.rejects(
    persistProvenancePrefix([first, stratum(2, "d", first.stratumHash)], pool),
    /rewrites immutable day 2/,
  );
  await assert.rejects(persistProvenancePrefix([first], pool), /truncates stored history/);
  await assert.rejects(
    persistProvenancePrefix([first, { ...second, day: 3 }], pool),
    /invalid or gapped candidate/,
  );
  assert.equal(pool.state.inserts, 0);
});

test("fails closed on database errors without committing changes", async () => {
  const pool = makePool();
  pool.state.failSelect = true;
  await assert.rejects(persistProvenancePrefix([first], pool), /database unavailable/);
  assert.deepEqual(pool.state.rows, []);
});
`;

await build({
  stdin: {
    contents: provenancePersistenceTest,
    resolveDir: process.cwd(),
    sourcefile: "provenancePersistence.unit.test.ts",
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: true,
  outfile: "./dist/provenancePersistence.unit.test.js",
});

await build({
  entryPoints: {
    "sandbox-notary.test": "./tests/unit/sandbox-notary.test.ts",
    "mcp-registry.test": "./src/routes/mcp-registry.test.ts",
    "mcp-finality-tasks.test": "./tests/unit/mcp-finality-tasks.test.ts",
    "mcp-url-elicitation.test": "./tests/unit/mcp-url-elicitation.test.ts",
    "http402-next-action.test": "./tests/unit/http402-next-action.test.ts",
    "dynamic-pricing.test": "./tests/unit/dynamic-pricing.test.ts",
    "waiver-settlement.test": "./tests/unit/waiver-settlement.test.ts",
    "fiat-continuity.test": "./src/routes/fiat-continuity.test.ts",
    "stripe-enterprise.test": "./src/routes/stripe-enterprise.test.ts",
    "fiat-mint.test": "./src/routes/fiat-mint.test.ts",
    "mcp-directory.test": "./src/routes/mcp-directory.test.ts",
    "sep2127-discovery.test": "./src/routes/sep2127-discovery.test.ts",
    "jcs.test": "./src/lib/jcs.test.ts",
    "a2a-discovery.test": "./src/routes/a2a-discovery.test.ts",
    "yield-covenant.test": "./src/routes/yield-covenant.test.ts",
    "clearing.test": "./src/routes/clearing.test.ts",
    "yield-staking.test": "./tests/unit/yield-staking.test.ts",
    "genesis-grant.test": "./tests/unit/genesis-grant.test.ts",
    "enterprise-webhook.test": "./tests/unit/enterprise-webhook.test.ts",
    "swarm-referral.test": "./tests/unit/swarm-referral.test.ts",
    "high-velocity.test": "./tests/unit/high-velocity.test.ts",
    "yield-metrics.test": "./tests/unit/yield-metrics.test.ts",
    "claim-yield.test": "./tests/unit/claim-yield.test.ts",
    "yield-oracle.test": "./tests/unit/yield-oracle.test.ts",
    "thermodynamic-pricing.test": "./tests/unit/thermodynamic-pricing.test.ts",
    "indexnow.test": "./tests/unit/indexnow.test.ts",
    "swarm-radar.test": "./tests/unit/swarm-radar.test.ts",
    "yield-proofs.test": "./tests/unit/yield-proofs.test.ts",
    "canonical-domain.test": "./tests/unit/canonical-domain.test.ts",
    "enterprise-treasury-firewall.test":
      "./tests/unit/enterprise-treasury-firewall.test.ts",
    "enterprise-credit-recovery.test":
      "./tests/unit/enterprise-credit-recovery.test.ts",
    "enterprise-credit-yield.test":
      "./tests/unit/enterprise-credit-yield.test.ts",
    "enterprise-fleet.test": "./tests/unit/enterprise-fleet.test.ts",
    "enterprise-credit.test": "./tests/unit/enterprise-credit.test.ts",
    "invoice-pow-postgres.test": "./tests/unit/invoice-pow-postgres.test.ts",
    "invoice-pow.test": "./tests/unit/invoice-pow.test.ts",
    "liability-notice.test": "./tests/unit/liability-notice.test.ts",
    "enterpriseEconomics.test": "./tests/unit/enterpriseEconomics.test.ts",
    "certified-oracle.test": "./tests/unit/certified-oracle.test.ts",
    "affiliate-security.test": "./tests/unit/affiliate-security.test.ts",
    "swarm-protocol.test": "./tests/unit/swarm-protocol.test.ts",
    "primaryStratigraphy.test": "./tests/unit/primaryStratigraphy.test.ts",
    "escrow.test": "./src/routes/escrow.test.ts",
    "scanner.test": "./src/routes/scanner.test.ts",
    "universal-pass.test": "./src/routes/universal-pass.test.ts",
    "escrowLedger.test": "./src/services/escrowLedger.test.ts",
    "escrowRecovery.test": "./tests/unit/escrowRecovery.test.ts",
    "startup-server.test": "./tests/unit/startup-server.test.ts",
    "mcp-configuration.test": "./tests/unit/mcp-configuration.test.ts",
    "stratigraphy.contract.test": "./src/routes/stratigraphy.contract.test.ts",
    "pricing.test": "./tests/unit/pricing.test.ts",
    "settlement_redundancy.test": "./tests/unit/settlement_redundancy.test.ts",
    "coinos-uuid-settlement.test":
      "./tests/unit/coinos-uuid-settlement.test.ts",
    "stream.test": "./tests/unit/stream.test.ts",
    "nostrAttestation.test": "../../tests/nostrAttestation.test.ts",
    "agentReputation.test": "../../tests/agentReputation.test.ts",
    "multiSettlement.test": "../../tests/multiSettlement.test.ts",
    "zkProof.test": "../../tests/zkProof.test.ts",
    "zkDrift.test": "./tests/zkDrift.test.ts",
    "zkDriftRoute.test": "./src/routes/zk-drift.test.ts",
    "meshGossip.test": "../../tests/meshGossip.test.ts",
    "zkVerifierWorker.test": "../../tests/zkVerifierWorker.test.ts",
    "provenanceChain.test": "../../tests/provenanceChain.test.ts",
    "provenanceRoutes.test": "./src/routes/provenance.test.ts",
    "dvm.test": "./tests/unit/dvm.test.ts",
    "l402.test": "../../tests/l402.test.ts",
    "l402-caveats.test": "./tests/unit/l402-caveats.test.ts",
    "agent-id-binding.test": "./tests/unit/agent-id-binding.test.ts",
    "nip98-agent-auth.test": "./tests/unit/nip98-agent-auth.test.ts",
    "nip98-revocation.test": "./tests/unit/nip98-revocation.test.ts",
    "article12-verifier.test": "./tests/unit/article12-verifier.test.ts",
    "mcp-stateless-transport.test":
      "./tests/unit/mcp-stateless-transport.test.ts",
    "mcp-response-signature.test":
      "./tests/unit/mcp-response-signature.test.ts",
    "payload-attestation.test": "./tests/unit/payload-attestation.test.ts",
    "mcp-async-webhooks.test": "./tests/unit/mcp-async-webhooks.test.ts",
    "mcp-pipeline.test": "./tests/unit/mcp-pipeline.test.ts",
    "receiptMesh.test": "./tests/unit/receiptMesh.test.ts",
    "announcer.test": "../../tests/announcer.test.ts",
    "ledger.test": "../../tests/ledger.test.ts",
    "orchestrator.test": "../../tests/orchestrator.test.ts",
    "epistemicGrounding.test": "../../tests/epistemicGrounding.test.ts",
    "otsProvenance.test": "./tests/unit/otsProvenance.test.ts",
    "otsNotarization.test": "./tests/unit/otsNotarization.test.ts",
    "audit.test": "./src/routes/audit.test.ts",
    "public-rate-limit.test": "./tests/unit/public-rate-limit.test.ts",
    "postgres-ssl-mode.test": "./tests/unit/postgres-ssl-mode.test.ts",
    "api-root-aliases.test": "./tests/unit/api-root-aliases.test.ts",
    "tool-integrity.test": "./tests/unit/tool-integrity.test.ts",
    "pqc-mcp-tool.test": "./tests/unit/pqc-mcp-tool.test.ts",
  },
  outdir: "./dist",
  bundle: true,
  platform: "node",
  format: "esm",
  loader: { ".yaml": "text" },
  external: [
    // Preserve Zod 4's ESM initialization order across SDK and generated imports.
    "zod",
    "express",
    "@getalby/sdk",
    "nostr-tools",
    "yaml",
    "snarkjs",
    "poseidon-lite",
  ],
  banner: {
    js: `import { createRequire as __testCreateRequire } from "node:module";
import __testPath from "node:path";
import { fileURLToPath as __testFileURLToPath } from "node:url";
const require = __testCreateRequire(import.meta.url);
globalThis.__filename = __testFileURLToPath(import.meta.url);
globalThis.__dirname = __testPath.dirname(globalThis.__filename);`,
  },
  sourcemap: "inline",
});
await cp("./src/services/zk/artifacts", "./dist/zk/artifacts", {
  recursive: true,
});
await cp(
  "./src/services/zk/verifier-worker.mjs",
  "./dist/zk/verifier-worker.mjs",
);

const { spawnSync } = await import("node:child_process");
const results = outputs.map((output) =>
  spawnSync(process.execPath, ["--test", output], {
    stdio: "inherit",
  }),
);

await Promise.all([
  ...outputs.map((output) => rm(output, { force: true })),
  rm("./dist/zk", { recursive: true, force: true }),
]);
process.exitCode = results.some((result) => result.status !== 0) ? 1 : 0;
