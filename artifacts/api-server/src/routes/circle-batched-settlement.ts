// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import express, { type Express, type ErrorRequestHandler } from "express";
import type { KeyObject } from "node:crypto";
import {
  CIRCLE_BATCH_QUOTE_PATH,
  CIRCLE_BATCH_STATUS_PATH,
  CircleBatchQuoteInputError,
  buildCircleBatchStatus,
  buildSignedCircleBatchQuote,
} from "../lib/circle-batched-settlement";
import {
  createGatewayTelemetryMiddleware,
  gatewayTelemetry,
} from "../lib/gateway-telemetry";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

/**
 * Circle batched USDC settlement rail status & JWKS-verifiable Ed25519 quote routes.
 * Strictly zero-PII and fail-closed when settlement credentials are unprovisioned.
 */
export function registerCircleBatchedSettlementRoutes(
  app: Express,
  issuerKey: KeyObject,
  env: Record<string, string | undefined> = process.env,
): void {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    next();
  });
  router.use(
    createHttpRateLimitMiddleware(
      createSlidingWindowRateLimiter({ limit: 60, windowMs: 60_000 }),
      undefined,
      { limit: 60, windowMs: 60_000 },
      "circle-batch-settlement",
    ),
  );

  router.get(
    "/status",
    createGatewayTelemetryMiddleware(CIRCLE_BATCH_STATUS_PATH),
    (_req, res): void => {
      res.status(200).json(buildCircleBatchStatus(env));
    },
  );

  router.use(express.json({ limit: 16 * 1024, strict: true, inflate: false }));

  router.post(
    "/quote",
    createGatewayTelemetryMiddleware(CIRCLE_BATCH_QUOTE_PATH),
    (req, res, next): void => {
      try {
        if (!req.is("application/json")) {
          throw new CircleBatchQuoteInputError("Expected application/json");
        }
        const signed = buildSignedCircleBatchQuote(req.body, issuerKey, env);
        gatewayTelemetry.recordCircleBatchQuote(CIRCLE_BATCH_QUOTE_PATH);
        res.status(200).json(signed);
      } catch (error) {
        next(error);
      }
    },
  );

  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    const status =
      error instanceof CircleBatchQuoteInputError ||
      error?.type === "entity.parse.failed"
        ? 400
        : error?.type === "entity.too.large"
          ? 413
          : 503;
    res.status(status).json({
      ok: false,
      error:
        error instanceof CircleBatchQuoteInputError
          ? error.message
          : status === 400
            ? "Invalid circle_batched_usdc quote request"
            : status === 413
              ? "Payload exceeds 16 KB"
              : "Circle batched USDC quote service unavailable",
    });
  };
  router.use(errors);

  app.use("/api/v1/settlement/circle-batch", router);
}
