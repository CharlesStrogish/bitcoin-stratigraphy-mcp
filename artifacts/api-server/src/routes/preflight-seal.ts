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
  createCausalYieldValidationMiddleware,
  stripCausalYieldFields,
} from "../lib/causal-yield-receipt";
import { createGatewayTelemetryMiddleware } from "../lib/gateway-telemetry";
import { createGuardIdempotencyMiddleware } from "../lib/guard-idempotency";
import {
  PqcBusyError,
  PqcKeyError,
  createLazyPqcKeyLoader,
  createPqcSigningLimiter,
  type PqcEnvironment,
} from "../lib/pqc-slh-dsa";
import {
  PreflightSealInputError,
  executePreflightSeal,
  validatePreflightSealInput,
  type ValidatedPreflightSealInput,
} from "../lib/preflight-seal";
import { createPreflightSealPaymentMiddleware } from "../lib/x402-guard";
import { hasPaymentHeader } from "../lib/x402-paid-routes";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

export type PreflightSealRouteOptions = {
  maxConcurrentSignings?: number;
  maxQueuedSignings?: number;
};

function isValidEd25519PrivateKey(
  key: KeyObject | null | undefined,
): key is KeyObject {
  return Boolean(
    key && key.type === "private" && key.asymmetricKeyType === "ed25519",
  );
}

/**
 * Atomic Pre-Flight Seal (PB-1):
 * POST /api/v1/guard/preflight/seal ($0.018 / 18000 atomic Base USDC & micro-USD)
 * Validates input (HTTP 400) and signing-key readiness (HTTP 503) BEFORE payment.
 * Mount before the generic JSON parser to enforce strict wire-byte caps.
 */
export function registerPreflightSealRoutes(
  app: Express,
  issuerKey: KeyObject | null | undefined,
  paymentEnvironment: Record<string, string | undefined> = process.env,
  pqcEnvironment: PqcEnvironment = process.env,
  options: PreflightSealRouteOptions = {},
): void {
  const getPqcKey = createLazyPqcKeyLoader(pqcEnvironment);
  const runSigning = createPqcSigningLimiter({
    maxConcurrent: options.maxConcurrentSignings ?? 2,
    maxQueued: options.maxQueuedSignings ?? 8,
  });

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
      "preflight-seal-guard",
    ),
  );
  router.use((req, res, next) => {
    if (req.headers["content-encoding"] !== undefined) {
      res.status(415).json({
        ok: false,
        allow_execution: false,
        error: "Unsupported body encoding",
      });
      return;
    }
    if (Number(req.headers["content-length"]) > 512 * 1024) {
      res.status(413).json({
        ok: false,
        allow_execution: false,
        error: "Payload exceeds 512 KB",
      });
      return;
    }
    next();
  });
  router.use(express.json({ limit: 512 * 1024, strict: true, inflate: false }));

  const ensureKeysReady: RequestHandler = (req, res, next) => {
    if (!isValidEd25519PrivateKey(issuerKey)) {
      res.status(503).json({
        ok: false,
        allow_execution: false,
        error: "Preflight seal unavailable",
      });
      return;
    }
    try {
      // An unpaid quote must not pay for the FIPS 205 self-check; payers do.
      if (hasPaymentHeader(req.headers)) getPqcKey();
      else getPqcKey.precheck();
      next();
    } catch {
      res.status(503).json({
        ok: false,
        allow_execution: false,
        error: "Preflight seal unavailable",
      });
    }
  };

  // Validate input strictly BEFORE payment challenge or settlement (fail-closed HTTP 400).
  const validateCausalYield = createCausalYieldValidationMiddleware();
  const validateBeforePayment: RequestHandler = (req, res, next) => {
    try {
      if (!req.is("application/json")) {
        throw new PreflightSealInputError("Expected application/json");
      }
      res.locals.validatedPreflight = validatePreflightSealInput(
        stripCausalYieldFields(req.body),
      );
      next();
    } catch (error) {
      next(error);
    }
  };

  const payment = createPreflightSealPaymentMiddleware(
    paymentEnvironment,
    issuerKey ?? undefined,
  );
  const idempotency = createGuardIdempotencyMiddleware(
    "/api/v1/guard/preflight/seal",
    { verdictHeaderName: "X-Stratigraphy-Preflight-Verdict" },
  );
  const telemetry = createGatewayTelemetryMiddleware(
    "/api/v1/guard/preflight/seal",
  );

  router.post(
    "/seal",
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
          .validatedPreflight as ValidatedPreflightSealInput;
        const pqcKey = getPqcKey();
        const result = await runSigning(() =>
          executePreflightSeal(validated, issuerKey, pqcKey),
        );
        res.set("X-Stratigraphy-Preflight-Verdict", result.verdict);
        res.status(200).json(
          attachCausalAndYieldReceipts(result, {
            route: "/api/v1/guard/preflight/seal",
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

  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    const status =
      error instanceof PreflightSealInputError ||
      error?.type === "entity.parse.failed"
        ? 400
        : error?.type === "entity.too.large"
          ? 413
          : error?.type === "encoding.unsupported" ||
              error?.type === "charset.unsupported"
            ? 415
            : error instanceof PqcBusyError
              ? 429
              : error instanceof PqcKeyError
                ? 503
                : 503;
    res.removeHeader("X-Stratigraphy-Preflight-Verdict");
    res.status(status).json({
      ok: false,
      allow_execution: false,
      error:
        status === 400
          ? error instanceof PreflightSealInputError
            ? error.message
            : "Invalid preflight seal request"
          : status === 413
            ? "Payload exceeds 512 KB"
            : status === 415
              ? "Unsupported body encoding"
              : status === 429
                ? "Preflight signing queue saturated"
                : "Preflight seal unavailable",
    });
  };
  router.use(errors);
  app.use("/api/v1/guard/preflight", router);
}
