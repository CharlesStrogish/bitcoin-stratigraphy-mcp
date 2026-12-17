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
import { createGuardPaymentMiddleware } from "../lib/x402-guard";
import {
  GuardInputError,
  pinGuardManifest,
  verifyGuardManifest,
} from "../lib/rug-pull-guard";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

/** Stateless payload processing only. No supplied server URL is ever fetched.
 * Optional x402 contacts only the operator-configured settlement facilitator.
 * Mount before the application's generic JSON parser to enforce the wire-byte cap.
 */
export function registerRugPullGuardRoutes(
  app: Express,
  issuerKey: KeyObject,
  paymentEnvironment: Record<string, string | undefined> = process.env,
): void {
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
      "manifest-guard",
    ),
  );
  router.use(express.json({ limit: 512 * 1024, strict: true, inflate: false }));
  const payment = createGuardPaymentMiddleware(paymentEnvironment, issuerKey);
  const validateCausalYield = createCausalYieldValidationMiddleware();
  const handle =
    (mode: "pin" | "verify"): RequestHandler =>
    (req, res, next) => {
      try {
        if (!req.is("application/json")) {
          res
            .status(400)
            .json({ ok: false, error: "Expected application/json" });
          return;
        }
        const coreBody = stripCausalYieldFields(req.body) as Record<
          string,
          unknown
        >;
        const result =
          mode === "pin"
            ? pinGuardManifest(coreBody, issuerKey)
            : verifyGuardManifest(coreBody, issuerKey);
        if ("verdict" in result)
          res.set("X-Stratigraphy-Guard-Verdict", result.verdict);
        res.status(200).json(
          attachCausalAndYieldReceipts(result, {
            route:
              mode === "pin"
                ? "/api/v1/guard/manifest/pin"
                : "/api/v1/guard/manifest/verify",
            causalYield: res.locals.causalYield,
            settlement: res.locals.guardSettlement,
            issuerKey,
          }),
        );
      } catch (error) {
        next(error);
      }
    };
  const pinIdempotency = createGuardIdempotencyMiddleware(
    "/api/v1/guard/manifest/pin",
  );
  const verifyIdempotency = createGuardIdempotencyMiddleware(
    "/api/v1/guard/manifest/verify",
    { verdictHeaderName: "X-Stratigraphy-Guard-Verdict" },
  );
  router.post(
    "/pin",
    createGatewayTelemetryMiddleware("/api/v1/guard/manifest/pin"),
    validateCausalYield,
    pinIdempotency,
    payment,
    handle("pin"),
  );
  router.post(
    "/verify",
    createGatewayTelemetryMiddleware("/api/v1/guard/manifest/verify"),
    validateCausalYield,
    verifyIdempotency,
    payment,
    handle("verify"),
  );
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    const status =
      error instanceof GuardInputError || error?.type === "entity.parse.failed"
        ? 400
        : error?.type === "entity.too.large"
          ? 413
          : error?.type === "encoding.unsupported" ||
              error?.type === "charset.unsupported"
            ? 415
            : 503;
    res.status(status).json({
      ok: false,
      allow_execution: false,
      error:
        status === 400
          ? "Invalid manifest guard request"
          : status === 413
            ? "Payload exceeds 512 KB"
            : status === 415
              ? "Unsupported body encoding"
              : "Manifest guard unavailable",
    });
  };
  router.use(errors);
  app.use("/api/v1/guard/manifest", router);
}
