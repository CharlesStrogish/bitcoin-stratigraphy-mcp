// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import express, { type Express, type ErrorRequestHandler } from "express";
import type { KeyObject } from "node:crypto";
import {
  AWS_BILLING_X402_QUOTE_PATH,
  AwsBillingQuoteInputError,
  buildSignedAwsBillingQuote,
} from "../lib/aws-billing-x402";
import {
  createGatewayTelemetryMiddleware,
  gatewayTelemetry,
} from "../lib/gateway-telemetry";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

/**
 * Dual-rail AWS_BILLING_X402 Ed25519-signed USD quote endpoint.
 * Zero-payment, zero-PII, rate-limited safely; quotes verify offline via /.well-known/jwks.json.
 */
export function registerAwsBillingX402Routes(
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
      "aws-billing-x402-quote",
    ),
  );
  router.use(express.json({ limit: 16 * 1024, strict: true, inflate: false }));

  router.post(
    "/quote",
    createGatewayTelemetryMiddleware(AWS_BILLING_X402_QUOTE_PATH),
    (req, res, next): void => {
      try {
        if (!req.is("application/json")) {
          throw new AwsBillingQuoteInputError("Expected application/json");
        }
        const signed = buildSignedAwsBillingQuote(req.body, issuerKey, env);
        gatewayTelemetry.recordAwsBillingQuote(AWS_BILLING_X402_QUOTE_PATH);
        res.status(200).json(signed);
      } catch (error) {
        next(error);
      }
    },
  );

  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    const status =
      error instanceof AwsBillingQuoteInputError ||
      error?.type === "entity.parse.failed"
        ? 400
        : error?.type === "entity.too.large"
          ? 413
          : 503;
    res.status(status).json({
      ok: false,
      error:
        error instanceof AwsBillingQuoteInputError
          ? error.message
          : status === 400
            ? "Invalid AWS_BILLING_X402 quote request"
            : status === 413
              ? "Payload exceeds 16 KB"
              : "AWS_BILLING_X402 quote service unavailable",
    });
  };
  router.use(errors);

  app.use("/api/v1/billing/aws-x402", router);
}
