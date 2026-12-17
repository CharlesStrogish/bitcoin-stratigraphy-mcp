import { build } from "../artifacts/api-server/node_modules/esbuild/lib/main.js";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, mkdirSync, cpSync, rmSync, symlinkSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "./site-integrity.mjs";

/** Exercise the real public GET handlers, never invoices, claims, or wallet APIs. */
export async function registerNavigationApi(app) {
  const api = path.join(root, "artifacts/api-server");
  mkdirSync(path.join(root, "generated-artifacts"), { recursive: true });
  const directory = mkdtempSync(
    path.join(root, "generated-artifacts/site-navigation-"),
  );
  try {
    symlinkSync(
      path.join(api, "node_modules"),
      path.join(directory, "node_modules"),
      "dir",
    );
    const out = path.join(directory, "bundle/navigation.mjs");
    mkdirSync(path.dirname(out), { recursive: true });
    cpSync(
      path.join(api, "data/stratigraphy.json"),
      path.join(directory, "data/stratigraphy.json"),
      { recursive: true },
    );
    await build({
      stdin: {
        contents: `
        export { registerOpenApiRoute } from "./src/routes/openapi";
        export { registerMcpServerCardRoute } from "./src/routes/mcp-server-card";
        export { registerSep2127DiscoveryRoutes } from "./src/routes/sep2127-discovery";
        export { registerA2aDiscoveryRoutes } from "./src/routes/a2a-discovery";
        export { registerAgentSkillsRoutes } from "./src/routes/agent-skills";
        export { registerDailyGroundingBeaconRoutes } from "./src/routes/daily-grounding-beacon";
        export { degradedBitcoinAnchor } from "./src/lib/daily-grounding-beacon";
        export { registerYieldCovenantRoute } from "./src/routes/yield-covenant";
        export { registerToolIntegrityRoute } from "./src/routes/tool-integrity";
        export { registerStratigraphyRoutes } from "./src/routes/stratigraphy";
        export { mcpToolDefinitions } from "./src/routes/mcp";
        export { registerMcpDirectoryRoutes } from "./src/routes/mcp-directory";
        export { registerMcpRegistryRoutes } from "./src/routes/mcp-registry";
        export { registerEnterpriseRoutes } from "./src/routes/enterprise";
        export { registerComplianceRoutes } from "./src/routes/compliance";
        export { registerFinalityRoutes } from "./src/routes/mcp-finality";
        export { FinalityError } from "./src/lib/mcp-finality-tasks";
        export { registerPqcAttestRoutes } from "./src/routes/pqc-attest";
        export { registerMandateWitnessRoutes } from "./src/routes/mandate-witness";
        export { registerX402DiscoveryRoutes } from "./src/routes/x402-discovery";
        export { evaluateContextPoisoning } from "./src/lib/context-poisoning-guard";
        export { contextGuardExample } from "./src/lib/context-guard-discovery";
        export { registerGatewayTelemetryRoute } from "./src/routes/gateway-telemetry";
        export { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
      `,
        resolveDir: api,
        loader: "ts",
      },
      outfile: out,
      bundle: true,
      platform: "node",
      format: "esm",
      loader: { ".yaml": "text" },
      external: [
        "zod",
        "express",
        "@getalby/sdk",
        "nostr-tools",
        "yaml",
        "snarkjs",
        "poseidon-lite",
        "pino",
        "pino-pretty",
      ],
      banner: {
        js: `import {createRequire} from "node:module"; const require=createRequire(${JSON.stringify(path.join(api, "package.json"))});`,
      },
      logLevel: "silent",
    });
    const routes = await import(pathToFileURL(out).href);
    // Mount only captured, explicitly allowlisted GETs, even if a registration
    // function also owns paid handlers. No backend process or external requests.
    const allowed = new Set([
      "/openapi.json",
      "/.well-known/mcp.json",
      "/.well-known/mcp/server-card.json",
      "/.well-known/ai-catalog.json",
      "/mcp/server-card",
      "/server-card",
      "/.well-known/agent-card.json",
      "/.well-known/agent-skills.json",
      "/.well-known/x402.json",
      "/api/v1/guard/context/sample",
      "/api/v1/telemetry/gateway",
      "/api/v1/grounding/daily",
      "/.well-known/covenant.json",
      "/.well-known/covenant-rules.json",
      "/schemas/bs.mandate.v1.json",
      "/static/bs-verify.mjs",
      "/.well-known/jwks.json",
      "/.well-known/jwks-pqc.json",
      "/.well-known/integrity.json",
      "/server.json",
      "/.well-known/mcp-registry-auth",
      "/api/v1/cost",
      "/mcp",
      "/api/v1/enterprise/due-diligence-brief",
      "/api/v1/compliance/revocation-snapshot",
      "/api/v1/finality/tasks/:taskId",
    ]);
    const capture = {
      locals: {},
      get(paths, ...handlers) {
        for (const route of Array.isArray(paths) ? paths : [paths])
          if (allowed.has(route)) app.get(route, ...handlers);
      },
      head() {},
      all() {},
      options() {},
      post() {},
      use() {},
      delete() {},
      put() {},
      patch() {},
    };
    routes.registerOpenApiRoute(capture);
    routes.registerMcpServerCardRoute(capture);
    routes.registerSep2127DiscoveryRoutes(capture);
    const key = generateKeyPairSync("ed25519").privateKey;
    routes.registerA2aDiscoveryRoutes(capture, key);
    routes.registerAgentSkillsRoutes(capture, key, {
      readSkill: async () => readFileSync(path.join(root, "artifacts/bitcoin-stratigraphy-dashboard/public/SKILL.md")),
      paymentRail: () => ({ enabled: false, network: "eip155:8453" }),
    });
    routes.registerDailyGroundingBeaconRoutes(capture, key, {
      readAnchor: async () => routes.degradedBitcoinAnchor(),
      paymentRail: () => ({ enabled: false, network: "eip155:8453" }),
    });
    routes.registerYieldCovenantRoute(capture, key);
    routes.registerX402DiscoveryRoutes(capture, {});
    app.get("/api/v1/guard/context/sample", (_req, res) => {
      const receipt = routes.evaluateContextPoisoning(routes.contextGuardExample, key);
      res.status(200).json({ ok: true, sample: true, evaluation_only: true, verdict: receipt.verdict, receipt });
    });
    routes.registerGatewayTelemetryRoute(capture);
    routes.registerToolIntegrityRoute(capture, routes.mcpToolDefinitions, key);
    const pqcFixtureKeys = routes.slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(0x11));
    routes.registerPqcAttestRoutes(
      capture,
      key,
      {},
      {
        BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(pqcFixtureKeys.secretKey).toString("hex"),
        BS_PQC_SLH_DSA_KID: "bs-slh-dsa-sha2-128s-v1",
      },
    );
    routes.registerMandateWitnessRoutes(
      capture,
      key,
      {},
      {
        BS_PQC_SLH_DSA_SECRET_KEY_HEX: Buffer.from(pqcFixtureKeys.secretKey).toString("hex"),
        BS_PQC_SLH_DSA_KID: "bs-slh-dsa-sha2-128s-v1",
      },
    );
    routes.registerMcpDirectoryRoutes(capture);
    // Public navigation fixture only; never read the deployment's registry key.
    const registryPublicKey = createPublicKey(key)
      .export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
    routes.registerMcpRegistryRoutes(capture, () => registryPublicKey);
    routes.registerEnterpriseRoutes(capture);
    routes.registerComplianceRoutes(
      capture,
      {
        snapshot: async () => ({
          as_of: new Date().toISOString(),
          revoked_keys: [],
        }),
      },
      () => key,
    );
    routes.registerFinalityRoutes(capture, {
      dependencies: { ownership: { ownerHash() { throw new routes.FinalityError(403, "Owner proof required"); } } },
    });
    routes.registerStratigraphyRoutes(capture, () => {
      throw new Error("Wallet use forbidden in navigation audit");
    });
    return () => rmSync(directory, { recursive: true, force: true });
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
