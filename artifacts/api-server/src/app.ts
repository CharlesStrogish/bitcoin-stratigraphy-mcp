import express, { type Express, type Request } from "express";
import { computeRequestContext } from "./lib/compute-context";
import pinoHttp from "pino-http";
import { createClientChainCheck } from "./lib/client-address";
import { requestLogHooks } from "./lib/request-log";
import router from "./routes";
import { registerStratigraphyRoutes } from "./routes/stratigraphy";
import { registerOpenApiRoute } from "./routes/openapi";
import { registerDocsRoutes } from "./routes/docs";
import { registerMachineMatrixRoutes } from "./routes/machine-matrix";
import { registerYieldProofRoutes } from "./routes/yield-proofs";
import { registerYieldMetricsRoutes } from "./routes/yield-metrics";
import {
  mcpToolDefinitions,
  registerMcpRequestGuard,
  registerMcpRoute,
} from "./routes/mcp";
import { registerToolIntegrityRoute } from "./routes/tool-integrity";
import { registerMcpServerCardRoute } from "./routes/mcp-server-card";
import { registerSep2127DiscoveryRoutes } from "./routes/sep2127-discovery";
import { registerMcpRegistryRoutes } from "./routes/mcp-registry";
import { registerSandboxRoutes } from "./routes/sandbox";
import { loadArticle12IssuerKey } from "./lib/article12-signature";
import { registerA2aDiscoveryRoutes } from "./routes/a2a-discovery";
import { registerX402DiscoveryRoutes } from "./routes/x402-discovery";
import { registerPaycheckDiscoveryRoutes } from "./routes/paycheck-discovery";
import { applyDefaultFacilitator } from "./lib/x402-guard";
import { registerRugPullGuardRoutes } from "./routes/rug-pull-guard";
import { registerContextPoisoningGuardRoutes } from "./routes/context-poisoning-guard";
import { registerPqcAttestRoutes } from "./routes/pqc-attest";
import { registerPreflightSealRoutes } from "./routes/preflight-seal";
import { registerMandateWitnessRoutes } from "./routes/mandate-witness";
import { registerMcpDriftStratumRoutes } from "./routes/mcp-drift-stratum";
import { registerDailyGroundingBeaconRoutes } from "./routes/daily-grounding-beacon";
import { registerAgentSkillsRoutes } from "./routes/agent-skills";
import { registerYieldCovenantRoute } from "./routes/yield-covenant";
import { registerNeutralityRoute } from "./routes/neutrality";
import { registerGatewayTelemetryRoute } from "./routes/gateway-telemetry";
import { registerAwsBillingX402Routes } from "./routes/aws-billing-x402";
import { registerCircleBatchedSettlementRoutes } from "./routes/circle-batched-settlement";
import { pool as clearingPool } from "@workspace/db";
import { ClearingContracts } from "./services/clearingContracts";
import { logger } from "./lib/logger";
import { createMcpAsyncTaskRunner } from "./lib/mcp-async-tasks";
import { postgresPipelineReceiptStore } from "./lib/mcp-pipeline";
import { receiptMesh, withPipelineReceiptBroadcast } from "./services/receiptMesh";
import { loadToolIntegrityKey } from "./lib/tool-integrity";
import { createPostgresPaymentChallengeStore } from "./lib/postgres-payment-challenge-store";
import { registerNostrStatusRoute } from "./routes/nostr-status";
import { createPostgresMacaroonUsageStore } from "./lib/postgres-macaroon-usage-store";
import { createPostgresGenesisGrantStore } from "./lib/genesis-grant-store";
import { createPostgresMacaroonRevocationStore } from "./lib/postgres-macaroon-revocation-store";
import { createPostgresRevenueLedger } from "./services/postgres-ledger";
import { registerRevenueAnalyticsRoutes } from "./routes/analytics";
import { createPricingEngine } from "./services/pricing";
import { runtimePricingLoad } from "./services/orchestrator";
import {
  createSlidingWindowRateLimiter,
  createPublicRateLimiter,
  createUnpaidInvoiceLimiter,
  createPublicWebRateLimitMiddleware,
} from "./middleware/rateLimiter";
import { registerSystemHealthRoute } from "./routes/system-health";
import { registerLlmExportRoutes } from "./routes/llm-export";
import { registerProvenanceRoutes } from "./routes/provenance";
import { createMeshGossipService } from "./services/meshGossipService";
import { registerZkDriftRoute } from "./routes/zk-drift";
import { apiRootAliases } from "./middleware/apiRootAliases";
import { createSwarmRadar } from "./middleware/swarmRadar";
import { registerIndexNowRoute } from "./routes/indexnow";
import { registerClaimYieldRoute } from "./routes/claim-yield";
import { registerSwarmReferralRoute } from "./routes/swarm-referral";
import { createSwarmRoyalties } from "./lib/swarm-royalties";
import { createPrivateYieldEarnings } from "./lib/private-yield-earnings";
import { createYieldStaking } from "./lib/yield-staking";
import { registerPublicCors } from "./middleware/publicCors";
import { registerMcpDirectoryRoutes } from "./routes/mcp-directory";
import { redirectLegacyDomain } from "./middleware/canonicalDomain";
import { registerAuditRoutes } from "./routes/audit";
import { registerEscrowRoutes } from "./routes/escrow";
import { registerEnterpriseRoutes } from "./routes/enterprise";
import { createEscrowRecovery } from "./services/escrowRecovery";
import { createPostgresNip98RevocationStore } from "./lib/nip98-revocation-store";
import { registerComplianceRoutes } from "./routes/compliance";
import { registerScannerRoute, createScannerMintHandler } from "./routes/scanner";
import { registerX402SessionRoutes } from "./routes/x402-sessions";
import { registerPassStatusRoute } from "./routes/pass-status";
import { registerCoordinagentRoute } from "./routes/coordinagent";
import { registerAgplWaiverRoutes } from "./routes/agpl-waivers";
import { McpUrlElicitation } from "./lib/mcp-url-elicitation";
import { registerMcpUrlElicitationRoutes } from "./routes/mcp-url-elicitation";
import { createFinalityRuntime } from "./services/finalityRuntime";
import { registerFinalityRoutes } from "./routes/mcp-finality";
import { registerFiatMintRoutes, registerFiatWebhook } from "./routes/fiat-mint";
import { fulfillEnterpriseEvent } from "./services/enterpriseFulfillmentRuntime";
import { fiatMint } from "./services/fiatMintRuntime";
import { fiatPublicOrigin } from "./services/fiatStripe";
import { FiatWebhookHandlers } from "./services/fiatWebhook";
import { EnterpriseEconomics, configureEnterpriseEconomics } from "./lib/enterprise-economics";
import { createPostgresEnterpriseEconomicsStore } from "./lib/enterprise-economics-store";
import { createEnterpriseEconomicsMiddleware } from "./middleware/enterprise-economics";
import { registerCryptographicAuditRoutes } from "./routes/cryptographic-audit";
import { registerCertifiedOracleRoutes } from "./routes/certified-oracle";
import { registerAffiliateRoutes } from "./routes/affiliate";
import { registerOracleCrlRoutes } from "./routes/oracle-crl";
import { SwarmProtocol, registerSwarmProtocolRoutes } from "./lib/swarm-protocol";
import {
  createNip98RevocationGuard, registerNip98RevocationAdmin,
} from "./middleware/nip98-revocation";

const app: Express = express();
applyDefaultFacilitator(process.env);
registerMcpRegistryRoutes(app);
registerSandboxRoutes(app, loadArticle12IssuerKey());
app.use(redirectLegacyDomain);
// Started by the server entry once the HTTP port is bound; escrow routes wait on it.
export const escrowRecovery = createEscrowRecovery({ logger });
const meshService = createMeshGossipService();
const revenueLedger = createPostgresRevenueLedger();
const pricingEngine = createPricingEngine({
  loadProvider: runtimePricingLoad,
  maxLoadMultiplier: Number(process.env.DYNAMIC_FEE_MAX_MULTIPLIER) || 3,
});
const l402RateLimiter = createSlidingWindowRateLimiter({
  limit: Number(process.env.L402_RATE_LIMIT_PER_MINUTE) || 60,
  windowMs: 60_000,
});

app.set("trust proxy", 1);

const publicRateLimiter = createPublicRateLimiter();
app.disable("x-powered-by");
// First: /api/openapi.json, /api/mcp and /api/.well-known/* are served as
// their root routes, through the same middleware.
app.use(apiRootAliases);
app.use(createSwarmRadar());
// Public read-only configuration must not depend on caller identity or payment.
registerMachineMatrixRoutes(app);
registerYieldProofRoutes(app);
registerYieldMetricsRoutes(app);
registerIndexNowRoute(app);
// Logged ahead of CORS and the public limiter so refusals reach deployment logs.
app.use(
  pinoHttp({
    logger,
    ...requestLogHooks,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(
  createClientChainCheck((summary) => {
    const message = "client address chain check";
    if (summary.layout === "unexpected") {
      logger.warn({ clientAddressChain: summary }, message);
    } else logger.info({ clientAddressChain: summary }, message);
  }),
);
// Reuse the existing integrity/webhook identity for public A2A discovery.
const toolIntegrityKey = loadToolIntegrityKey();
// The free entry beacon has its own high-frequency budget, before the general
// public read budget. It does not pass through identity or payment middleware.
registerDailyGroundingBeaconRoutes(app, toolIntegrityKey);
registerAgentSkillsRoutes(app, toolIntegrityKey);
registerPaycheckDiscoveryRoutes(app);
registerPublicCors(app, createPublicWebRateLimitMiddleware(publicRateLimiter));
registerA2aDiscoveryRoutes(app, toolIntegrityKey);
registerX402DiscoveryRoutes(app);
registerRugPullGuardRoutes(app, toolIntegrityKey);
registerContextPoisoningGuardRoutes(app, toolIntegrityKey);
registerPqcAttestRoutes(app, toolIntegrityKey);
registerPreflightSealRoutes(app, toolIntegrityKey);
registerMandateWitnessRoutes(app, toolIntegrityKey);
registerMcpDriftStratumRoutes(app, toolIntegrityKey);
registerX402SessionRoutes(app, toolIntegrityKey);
registerPassStatusRoute(app);
registerCoordinagentRoute(app);
registerAwsBillingX402Routes(app, toolIntegrityKey);
registerCircleBatchedSettlementRoutes(app, toolIntegrityKey);
registerYieldCovenantRoute(app, toolIntegrityKey);
registerNeutralityRoute(app, toolIntegrityKey);
registerGatewayTelemetryRoute(app);
registerSep2127DiscoveryRoutes(app);
registerMcpRequestGuard(app);
// This host already mounts clearing below; metadata does not activate settlement.
registerMcpDirectoryRoutes(app, true);
const nip98Revocations = createPostgresNip98RevocationStore();
const nip98RevocationGuard = createNip98RevocationGuard(nip98Revocations);
registerAuditRoutes(app, undefined, nip98RevocationGuard);
registerFiatWebhook(app, (body, signature) => FiatWebhookHandlers.processWebhook(body, signature));
registerFiatWebhook(app, fulfillEnterpriseEvent, "/api/webhook/stripe");
app.use(
  express.json({
    limit: "1mb",
    verify(req, _res, buffer) {
      (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
    },
  }),
);
app.use(express.urlencoded({ extended: true }));
registerClaimYieldRoute(app, createPrivateYieldEarnings());
app.locals.yieldStaking = createYieldStaking();

app.use(nip98RevocationGuard);
app.use(computeRequestContext);
const swarmRoyalties = createSwarmRoyalties();
app.locals.swarmRoyalties = swarmRoyalties;
app.locals.swarmReferralRevoked = (key: string) => nip98Revocations.isRevoked(key);
registerSwarmReferralRoute(app, swarmRoyalties);
const enterpriseEconomics = new EnterpriseEconomics(createPostgresEnterpriseEconomicsStore());
const swarmProtocol = new SwarmProtocol(enterpriseEconomics, undefined, key => nip98Revocations.isRevoked(key));
configureEnterpriseEconomics(enterpriseEconomics);
app.use(createEnterpriseEconomicsMiddleware(enterpriseEconomics, swarmProtocol));
registerSwarmProtocolRoutes(app, swarmProtocol);
registerCryptographicAuditRoutes(app, enterpriseEconomics, { ledger: revenueLedger });
registerCertifiedOracleRoutes(app, enterpriseEconomics);
registerAffiliateRoutes(app, enterpriseEconomics);
registerOracleCrlRoutes(app, enterpriseEconomics);
registerNip98RevocationAdmin(app, nip98Revocations);
registerComplianceRoutes(app, nip98Revocations);

const macaroonUsageStore = createPostgresMacaroonUsageStore();
const admitScannerInvoice = createUnpaidInvoiceLimiter();
const urlElicitation = new McpUrlElicitation();
const finalityTasks=createFinalityRuntime(urlElicitation);
registerFinalityRoutes(app,finalityTasks);
app.locals.stopFinalityTracking=finalityTasks.start();
registerMcpUrlElicitationRoutes(app, urlElicitation);
registerFiatMintRoutes(app, fiatMint, fiatPublicOrigin, {
  nativeLightning: createScannerMintHandler({
    usageStore: macaroonUsageStore,
    revocationStore: createPostgresMacaroonRevocationStore(),
    ledger: revenueLedger,
    admitInvoice: admitScannerInvoice,
  }, true),
});
registerScannerRoute(app, {
  admitInvoice: admitScannerInvoice,
  usageStore: macaroonUsageStore,
  revocationStore: createPostgresMacaroonRevocationStore(),
  ledger: revenueLedger,
});
registerAgplWaiverRoutes(app);

registerOpenApiRoute(app);
registerDocsRoutes(app);
registerMcpServerCardRoute(app);
// One Ed25519 identity signs the tool-description manifest and every async
// webhook callback, so receivers verify both with the same public key.
registerMcpRoute(app, {
  finalityTasks,
  urlElicitation,
  clearing: new ClearingContracts(clearingPool),
  genesisGrantStore: createPostgresGenesisGrantStore(),
  pipelineReceiptStore: withPipelineReceiptBroadcast(postgresPipelineReceiptStore()),
  onPaidToolCompleted: (name, result, paymentHash) => receiptMesh.single(name, result, paymentHash),
  usageStore: macaroonUsageStore,
  ledger: revenueLedger,
  meshService,
  publicRateLimiter,
  asyncTaskRunner: createMcpAsyncTaskRunner({ signingKey: toolIntegrityKey }),
  pqcSigningKey: toolIntegrityKey,
});
registerToolIntegrityRoute(app, mcpToolDefinitions, toolIntegrityKey);
registerNostrStatusRoute(app);
registerRevenueAnalyticsRoutes(app, revenueLedger);
registerSystemHealthRoute(app, pricingEngine);
registerLlmExportRoutes(app);
registerEnterpriseRoutes(app);
// server.ts starts scheduled OpenTimestamps anchoring after the first escrow
// recovery attempt; the first stamp waits until the boot has settled.
export const provenanceAnchoring = registerProvenanceRoutes(app);
registerZkDriftRoute(app);
registerEscrowRoutes(app, {
  signingKey: toolIntegrityKey,
  ready: () => escrowRecovery.whenReady(),
  usageStore: macaroonUsageStore,
  revocationStore: createPostgresMacaroonRevocationStore(),
});
app.use("/api", router);
registerStratigraphyRoutes(
  app,
  undefined,
  undefined,
  createPostgresPaymentChallengeStore(),
  macaroonUsageStore,
  createPostgresMacaroonRevocationStore(),
  pricingEngine,
  undefined,
  { revenueLedger, l402RateLimiter, meshService },
);

export default app;
