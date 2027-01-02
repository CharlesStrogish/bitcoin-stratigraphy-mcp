// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import express, {
  type Express,
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";
import type { KeyObject } from "node:crypto";
import {
  PqcAttestInputError,
  attestHybridPqc,
  validatePqcAttestRequest,
} from "../lib/pqc-attest";
import {
  PQC_JWKS_PATH,
  PqcBusyError,
  PqcKeyError,
  createLazyPqcKeyLoader,
  createPqcSigningLimiter,
  type PqcEnvironment,
} from "../lib/pqc-slh-dsa";
import {
  attachCausalAndYieldReceipts,
  createCausalYieldValidationMiddleware,
  stripCausalYieldFields,
} from "../lib/causal-yield-receipt";
import { createGatewayTelemetryMiddleware } from "../lib/gateway-telemetry";
import { createGuardIdempotencyMiddleware } from "../lib/guard-idempotency";
import { createPqcAttestPaymentMiddleware } from "../lib/x402-guard";
import { hasPaymentHeader } from "../lib/x402-paid-routes";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

export type PqcAttestRouteOptions = {
  maxConcurrentSignings?: number;
  maxQueuedSignings?: number;
  onBeforeSign?: () => void;
};

function isValidEd25519PrivateKey(key: KeyObject | null | undefined): key is KeyObject {
  return Boolean(
    key && key.type === "private" && key.asymmetricKeyType === "ed25519",
  );
}

/**
 * Additive PQC Phase 1 routes:
 * - GET /.well-known/jwks-pqc.json (RFC 9964 AKP public JWKS; fails closed 503 if unconfigured/invalid)
 * - POST /api/v1/guard/pqc/attest (x402 $0.015 Base USDC; strict pay-before-compute + fail-closed 503)
 * Mount before the application's generic JSON parser to enforce strict wire-byte caps.
 */
export function registerPqcAttestRoutes(
  app: Express,
  issuerKey: KeyObject | null | undefined,
  paymentEnvironment: Record<string, string | undefined> = process.env,
  pqcEnvironment: PqcEnvironment = process.env,
  options: PqcAttestRouteOptions = {},
): void {
  const getPqcKey = createLazyPqcKeyLoader(pqcEnvironment);
  const runSigning = createPqcSigningLimiter({
    maxConcurrent: options.maxConcurrentSignings ?? 2,
    maxQueued: options.maxQueuedSignings ?? 8,
  });

  app.get(PQC_JWKS_PATH, (_req, res): void => {
    res.set({
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    });
    res.removeHeader("Access-Control-Allow-Credentials");
    try {
      const pqcKey = getPqcKey();
      res
        .status(200)
        .set({
          "Content-Type": "application/jwk-set+json; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        })
        .send(
          JSON.stringify({
            keys: [pqcKey.jwk],
            thumbprint_sha256: pqcKey.thumbprintSha256,
          }),
        );
    } catch {
      res
        .status(503)
        .set({
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        })
        .json({
          ok: false,
          error: "PQC signing key unavailable",
        });
    }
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
      "pqc-attest-guard",
    ),
  );
  router.use((req, res, next) => {
    if (req.headers["content-encoding"] !== undefined) {
      res.status(415).json({
        ok: false,
        error: "Unsupported body encoding",
      });
      return;
    }
    if (Number(req.headers["content-length"]) > 64 * 1024) {
      res.status(413).json({
        ok: false,
        error: "Payload exceeds 64 KB",
      });
      return;
    }
    next();
  });
  router.use(express.json({ limit: 64 * 1024, strict: true, inflate: false }));

  // Fail closed with HTTP 503 BEFORE payment verification if either signing key is unavailable.
  const ensureKeysReady: RequestHandler = (req, res, next) => {
    if (!isValidEd25519PrivateKey(issuerKey)) {
      res.status(503).json({
        ok: false,
        error: "Hybrid PQC attestation unavailable",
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
        error: "Hybrid PQC attestation unavailable",
      });
    }
  };

  const payment = createPqcAttestPaymentMiddleware(
    paymentEnvironment,
    issuerKey ?? undefined,
  );
  const idempotency = createGuardIdempotencyMiddleware(
    "/api/v1/guard/pqc/attest",
    { verdictHeaderName: "X-Stratigraphy-Pqc-Verdict" },
  );
  const telemetry = createGatewayTelemetryMiddleware("/api/v1/guard/pqc/attest");
  const validateCausalYield = createCausalYieldValidationMiddleware();

  router.post("/attest", telemetry, ensureKeysReady, validateCausalYield, idempotency, payment, async (req, res, next): Promise<void> => {
    try {
      if (!req.is("application/json")) {
        throw new PqcAttestInputError("Expected application/json");
      }
      if (!isValidEd25519PrivateKey(issuerKey)) {
        throw new PqcKeyError("Classical Ed25519 issuer key unavailable");
      }
      // Strict input validation runs BEFORE any FIPS 205 signing CPU is consumed.
      const validated = validatePqcAttestRequest(
        stripCausalYieldFields(req.body),
      );
      const pqcKey = getPqcKey();
      const response = await runSigning(() => {
        options.onBeforeSign?.();
        return attestHybridPqc(validated, issuerKey, pqcKey);
      });
      res.set("X-Stratigraphy-Pqc-Verdict", response.receipt.verdict);
      res.status(200).json(
        attachCausalAndYieldReceipts(response, {
          route: "/api/v1/guard/pqc/attest",
          causalYield: res.locals.causalYield,
          settlement: res.locals.guardSettlement,
          issuerKey,
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    res.removeHeader("X-Stratigraphy-Pqc-Verdict");
    if (error instanceof PqcBusyError) {
      res.set("Retry-After", "1");
      res.status(429).json({
        ok: false,
        error: error.message,
      });
      return;
    }
    if (error instanceof PqcKeyError) {
      res.status(503).json({
        ok: false,
        error: "Hybrid PQC attestation unavailable",
      });
      return;
    }
    const status =
      error instanceof PqcAttestInputError || error?.type === "entity.parse.failed"
        ? 400
        : error?.type === "entity.too.large"
          ? 413
          : error?.type === "encoding.unsupported" ||
              error?.type === "charset.unsupported"
            ? 415
            : 503;
    res.status(status).json({
      ok: false,
      error:
        status === 400
          ? "Invalid PQC attestation request"
          : status === 413
            ? "Payload exceeds 64 KB"
            : status === 415
              ? "Unsupported body encoding"
              : "Hybrid PQC attestation unavailable",
    });
  };

  router.use(errors);
  app.use("/api/v1/guard/pqc", router);
}
