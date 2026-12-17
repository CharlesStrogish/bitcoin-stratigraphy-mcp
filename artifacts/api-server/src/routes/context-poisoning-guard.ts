// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import express, { type Express, type ErrorRequestHandler } from "express";
import type { KeyObject } from "node:crypto";
import { VerifyContextGuardBody } from "@workspace/api-zod";
import {
  ContextGuardInputError,
  evaluateContextPoisoning,
} from "../lib/context-poisoning-guard";
import { contextGuardExample } from "../lib/context-guard-discovery";
import {
  createGatewayTelemetryMiddleware,
  gatewayTelemetry,
} from "../lib/gateway-telemetry";
import {
  attachCausalAndYieldReceipts,
  createCausalYieldValidationMiddleware,
  stripCausalYieldFields,
} from "../lib/causal-yield-receipt";
import { createGuardIdempotencyMiddleware } from "../lib/guard-idempotency";
import { createContextGuardPaymentMiddleware } from "../lib/x402-guard";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

/** Isolated, stateless JSON processing. Mount before the generic JSON parser.
 * Neither input values nor validation paths are logged or returned. */
export function registerContextPoisoningGuardRoutes(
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
      "context-guard",
    ),
  );
  // Strictly read-only, zero-payment evaluation sample for PayAPI Market & agent discovery.
  // Express serves both GET and HEAD on router.get() cleanly.
  router.get(
    "/sample",
    createGatewayTelemetryMiddleware("/api/v1/guard/context/sample"),
    (_req, res, next): void => {
      try {
        gatewayTelemetry.recordSampleRouteHit("/api/v1/guard/context/sample");
        const receipt = evaluateContextPoisoning(contextGuardExample, issuerKey);
        res.set({
          "Access-Control-Allow-Origin": "*",
          "X-Content-Type-Options": "nosniff",
          "X-Stratigraphy-Context-Verdict": receipt.verdict,
        });
        res.removeHeader("Access-Control-Allow-Credentials");
        res.status(200).json({
          ok: true,
          sample: true,
          evaluation_only: true,
          verdict: receipt.verdict,
          allow_ingestion: receipt.allow_ingestion,
          poisoning_detected: receipt.poisoning_detected,
          findings: receipt.findings,
          receipt,
        });
      } catch (error) {
        next(error);
      }
    },
  );
  router.use((req, res, next) => {
    if (req.headers["content-encoding"] !== undefined) {
      res.status(415).json({
        ok: false,
        allow_ingestion: false,
        error: "Unsupported body encoding",
      });
      return;
    }
    if (Number(req.headers["content-length"]) > 512 * 1024) {
      res
        .status(413)
        .json({
          ok: false,
          allow_ingestion: false,
          error: "Payload exceeds 512 KB",
        });
      return;
    }
    next();
  });
  router.use(express.json({ limit: 512 * 1024, strict: true, inflate: false }));
  const payment = createContextGuardPaymentMiddleware(
    paymentEnvironment,
    issuerKey,
  );
  const idempotency = createGuardIdempotencyMiddleware(
    "/api/v1/guard/context/verify",
    { verdictHeaderName: "X-Stratigraphy-Context-Verdict" },
  );
  const telemetry = createGatewayTelemetryMiddleware("/api/v1/guard/context/verify");
  const validateCausalYield = createCausalYieldValidationMiddleware();
  router.post("/verify", telemetry, validateCausalYield, idempotency, payment, (req, res, next): void => {
    try {
      // Validate the original body strictly in the evaluator too: generated Zod
      // parsers can strip unknown keys and cannot express the aggregate budget.
      const coreBody = stripCausalYieldFields(req.body);
      if (
        !req.is("application/json") ||
        !VerifyContextGuardBody.safeParse(coreBody).success
      )
        throw new ContextGuardInputError("Invalid context guard request");
      const receipt = evaluateContextPoisoning(coreBody, issuerKey);
      res.set("X-Stratigraphy-Context-Verdict", receipt.verdict);
      res.status(200).json(
        attachCausalAndYieldReceipts(
          {
            ok: true,
            verdict: receipt.verdict,
            allow_ingestion: receipt.allow_ingestion,
            poisoning_detected: receipt.poisoning_detected,
            findings: receipt.findings,
            receipt,
          },
          {
            route: "/api/v1/guard/context/verify",
            causalYield: res.locals.causalYield,
            settlement: res.locals.guardSettlement,
            issuerKey,
          },
        ),
      );
    } catch (error) {
      next(error);
    }
  });
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    const status =
      error instanceof ContextGuardInputError ||
      error?.type === "entity.parse.failed"
        ? 400
        : error?.type === "entity.too.large"
          ? 413
          : error?.type === "encoding.unsupported" ||
              error?.type === "charset.unsupported"
            ? 415
            : 503;
    res.removeHeader("X-Stratigraphy-Context-Verdict");
    res.status(status).json({
      ok: false,
      allow_ingestion: false,
      error:
        status === 400
          ? "Invalid context guard request"
          : status === 413
            ? "Payload exceeds 512 KB"
            : status === 415
              ? "Unsupported body encoding"
              : "Context guard unavailable",
    });
  };
  router.use(errors);
  app.use("/api/v1/guard/context", router);
}
