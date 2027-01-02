// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import express, {
  type Express,
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";
import type { KeyObject } from "node:crypto";
import {
  attachCausalAndYieldReceipts,
  CausalYieldInputError,
  createCausalYieldValidationMiddleware,
  stripCausalYieldFields,
} from "../lib/causal-yield-receipt";
import { createGatewayTelemetryMiddleware } from "../lib/gateway-telemetry";
import { createGuardIdempotencyMiddleware } from "../lib/guard-idempotency";
import {
  buildSignedStratumHead,
  executeStratumDriftQuery,
  McpDriftStratumStore,
  STRATUM_HEAD_PATH,
  STRATUM_QUERY_PATH,
  STRATUM_SERVERS_PATH,
  StratumInputError,
  validateStratumQueryInput,
  type ValidatedStratumQueryInput,
} from "../lib/mcp-drift-stratum";
import {
  createLazyPqcKeyLoader,
  createPqcSigningLimiter,
  PqcKeyError,
  type PqcEnvironment,
} from "../lib/pqc-slh-dsa";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";
import { createStratumDriftQueryPaymentMiddleware } from "../lib/x402-guard";
import { hasPaymentHeader } from "../lib/x402-paid-routes";

export interface StratumRouteOptions {
  logPath?: string;
  maxConcurrentSignings?: number;
  maxQueuedSignings?: number;
}

function isValidEd25519PrivateKey(
  key: KeyObject | null | undefined,
): key is KeyObject {
  return Boolean(
    key && key.type === "private" && key.asymmetricKeyType === "ed25519",
  );
}

/**
 * PB-6: Global Public MCP Drift Stratum (Collective Rug-Pull Memory)
 * - GET  /api/v1/stratum/head (free Ed25519-signed RFC 6962 Signed Tree Head)
 * - POST /api/v1/stratum/drift/query ($0.005 / 5000 atomic Base USDC & micro-USD)
 */
export function registerMcpDriftStratumRoutes(
  app: Express,
  issuerKey: KeyObject | null | undefined,
  paymentEnvironment: Record<string, string | undefined> = process.env,
  pqcEnvironment: PqcEnvironment = process.env,
  options: StratumRouteOptions = {},
): void {
  const store = new McpDriftStratumStore(
    options.logPath ?? paymentEnvironment.STRATUM_LOG_PATH,
  );

  const getPqcKey = createLazyPqcKeyLoader(pqcEnvironment);

  const runSigning = createPqcSigningLimiter({
    maxConcurrent: options.maxConcurrentSignings ?? 2,
    maxQueued: options.maxQueuedSignings ?? 8,
  });

  // Free Public Signed Tree Head: GET /api/v1/stratum/head
  app.get(STRATUM_HEAD_PATH, (_req, res) => {
    if (!isValidEd25519PrivateKey(issuerKey)) {
      res.status(503).json({ ok: false, error: "stratum_head_unavailable" });
      return;
    }
    res.removeHeader("Access-Control-Allow-Credentials");
    res
      .set({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=30",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      })
      .status(200)
      .json(buildSignedStratumHead(store, issuerKey));
  });

  // Free Read-Only Public Directory: GET /api/v1/stratum/servers (zero SSRF, zero raw payloads, zero PII)
  app.get(STRATUM_SERVERS_PATH, (_req, res) => {
    res.removeHeader("Access-Control-Allow-Credentials");
    res
      .set({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      })
      .status(200)
      .json(store.getDirectoryListing());
  });

  // Paid Call-0 Drift Query & Optional Zero-Echo Contribution
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(
    createHttpRateLimitMiddleware(
      createSlidingWindowRateLimiter({ limit: 60, windowMs: 60_000 }),
      undefined,
      { limit: 60, windowMs: 60_000 },
      "mcp-drift-stratum",
    ),
  );
  router.use((req, res, next) => {
    if (req.headers["content-encoding"] !== undefined) {
      res.status(415).json({ ok: false, error: "Unsupported body encoding" });
      return;
    }
    if (Number(req.headers["content-length"]) > 512 * 1024) {
      res.status(413).json({ ok: false, error: "Payload exceeds 512 KB" });
      return;
    }
    next();
  });
  router.use(express.json({ limit: 512 * 1024, strict: true, inflate: false }));

  const ensureKeysReady: RequestHandler = (req, res, next) => {
    if (!isValidEd25519PrivateKey(issuerKey)) {
      res.status(503).json({ ok: false, error: "Drift stratum unavailable" });
      return;
    }
    try {
      // An unpaid quote must not pay for the FIPS 205 self-check; payers do.
      if (hasPaymentHeader(req.headers)) getPqcKey();
      else getPqcKey.precheck();
      next();
    } catch {
      res.status(503).json({ ok: false, error: "Drift stratum unavailable" });
    }
  };

  // Validate PB-2 & Private Endpoint Firewall strictly BEFORE payment challenge/settlement.
  const validateCausalYield = createCausalYieldValidationMiddleware();
  const validateBeforePayment: RequestHandler = (req, res, next) => {
    try {
      if (!req.is("application/json")) {
        throw new StratumInputError("expected_application_json");
      }
      res.locals.validatedStratumQuery = validateStratumQueryInput(
        stripCausalYieldFields(req.body),
      );
      next();
    } catch (error) {
      next(error);
    }
  };

  const payment = createStratumDriftQueryPaymentMiddleware(
    paymentEnvironment,
    issuerKey ?? undefined,
  );
  const idempotency = createGuardIdempotencyMiddleware(STRATUM_QUERY_PATH, {
    verdictHeaderName: "X-Stratigraphy-Stratum-Status",
  });
  const telemetry = createGatewayTelemetryMiddleware(STRATUM_QUERY_PATH);

  router.post(
    "/query",
    telemetry,
    ensureKeysReady,
    validateCausalYield,
    validateBeforePayment,
    idempotency,
    payment,
    async (_req, res, next): Promise<void> => {
      try {
        if (!isValidEd25519PrivateKey(issuerKey)) {
          throw new PqcKeyError("Classical signing key unavailable");
        }
        const validated = res.locals
          .validatedStratumQuery as ValidatedStratumQueryInput;
        const pqcKey = getPqcKey();
        const result = await runSigning(() =>
          executeStratumDriftQuery(validated, store, issuerKey, pqcKey),
        );
        res.set("X-Stratigraphy-Stratum-Status", result.status);
        res.status(200).json(
          attachCausalAndYieldReceipts(result, {
            route: STRATUM_QUERY_PATH,
            causalYield: res.locals.causalYield,
            settlement: res.locals.guardSettlement,
            issuerKey,
          }),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  const handleErrors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof StratumInputError) {
      res.status(400).json({ ok: false, error: error.code });
      return;
    }
    if (error instanceof CausalYieldInputError) {
      res.status(400).json({ ok: false, error: error.code });
      return;
    }
    const status = Number((error as { status?: number })?.status);
    if (status === 400 || status === 413 || status === 415) {
      res.status(status).json({
        ok: false,
        error:
          status === 413
            ? "Payload exceeds 512 KB"
            : status === 415
              ? "Unsupported media type"
              : "Invalid JSON payload",
      });
      return;
    }
    res.status(503).json({ ok: false, error: "Drift stratum unavailable" });
  };
  router.use(handleErrors);

  app.use("/api/v1/stratum/drift", router);
}
