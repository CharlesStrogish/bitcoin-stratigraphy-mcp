// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import express, {
  type Express,
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { KeyObject } from "node:crypto";
import {
  attachCausalAndYieldReceipts,
  createCausalYieldValidationMiddleware,
  stripCausalYieldFields,
} from "../lib/causal-yield-receipt";
import {
  createGatewayTelemetryMiddleware,
  gatewayTelemetry,
} from "../lib/gateway-telemetry";
import { createGuardIdempotencyMiddleware } from "../lib/guard-idempotency";
import {
  BS_MANDATE_V1_JSON_SCHEMA,
  MANDATE_SCHEMA_PATH,
  MANDATE_WITNESS_PATH,
  MandateWitnessInputError,
  executeMandateWitness,
  validateMandateWitnessInput,
  type ValidatedMandateWitnessInput,
} from "../lib/mandate-witness";
import {
  PqcBusyError,
  PqcKeyError,
  createLazyPqcKeyLoader,
  createPqcSigningLimiter,
  type PqcEnvironment,
} from "../lib/pqc-slh-dsa";
import { createMandateWitnessPaymentMiddleware } from "../lib/x402-guard";
import { hasPaymentHeader } from "../lib/x402-paid-routes";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

export type MandateWitnessRouteOptions = {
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
 * PB-3: Neutral Dual-Signature Commerce Witness (bs.mandate.v1)
 * - GET  /schemas/bs.mandate.v1.json (free MIT Draft 2020-12 JSON Schema)
 * - POST /api/v1/witness/mandate/seal ($0.015 / 15000 atomic Base USDC & micro-USD)
 */
export function registerMandateWitnessRoutes(
  app: Express,
  issuerKey: KeyObject | null | undefined,
  paymentEnvironment: Record<string, string | undefined> = process.env,
  pqcEnvironment: PqcEnvironment = process.env,
  options: MandateWitnessRouteOptions = {},
): void {
  const schemaBody = JSON.stringify(BS_MANDATE_V1_JSON_SCHEMA, null, 2);

  app.get(MANDATE_SCHEMA_PATH, (_req, res) => {
    res.removeHeader("Access-Control-Allow-Credentials");
    res
      .set({
        "Content-Type": "application/schema+json; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      })
      .status(200)
      .send(schemaBody);
  });

  // PB-4: Self-contained zero-dependency offline verifier ESM bundle (connect-src 'none' safe).
  const verifierBundleCandidates = [
    path.resolve(process.cwd(), "artifacts/api-server/dist/public/static/bs-verify.mjs"),
    path.resolve(process.cwd(), "artifacts/api-server/src/public/static/bs-verify.mjs"),
    path.resolve(process.cwd(), "dist/public/static/bs-verify.mjs"),
    path.resolve(process.cwd(), "src/public/static/bs-verify.mjs"),
    path.resolve(process.cwd(), "artifacts/bitcoin-stratigraphy-dashboard/public/static/bs-verify.mjs"),
  ];
  let cachedVerifierBundle: string | null = null;
  app.get("/static/bs-verify.mjs", (_req, res) => {
    if (cachedVerifierBundle === null) {
      for (const candidate of verifierBundleCandidates) {
        if (existsSync(candidate)) {
          cachedVerifierBundle = readFileSync(candidate, "utf8");
          break;
        }
      }
    }
    if (cachedVerifierBundle === null) {
      res.status(404).json({ ok: false, error: "verifier_bundle_not_found" });
      return;
    }
    res.removeHeader("Access-Control-Allow-Credentials");
    res
      .set({
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      })
      .status(200)
      .send(cachedVerifierBundle);
  });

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
      "mandate-witness",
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
        error: "Mandate witness unavailable",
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
        error: "Mandate witness unavailable",
      });
    }
  };

  // Validate PB-2 & bs.mandate.v1 strictly BEFORE payment challenge or settlement.
  const validateCausalYield = createCausalYieldValidationMiddleware();
  const validateBeforePayment: RequestHandler = (req, res, next) => {
    try {
      if (!req.is("application/json")) {
        throw new MandateWitnessInputError("expected_application_json");
      }
      res.locals.validatedMandate = validateMandateWitnessInput(
        stripCausalYieldFields(req.body),
      );
      next();
    } catch (error) {
      next(error);
    }
  };

  const payment = createMandateWitnessPaymentMiddleware(
    paymentEnvironment,
    issuerKey ?? undefined,
  );
  const idempotency = createGuardIdempotencyMiddleware(MANDATE_WITNESS_PATH, {
    verdictHeaderName: "X-Stratigraphy-Mandate-Verdict",
  });
  const telemetry = createGatewayTelemetryMiddleware(MANDATE_WITNESS_PATH);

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
          .validatedMandate as ValidatedMandateWitnessInput;
        const pqcKey = getPqcKey();
        const result = await runSigning(() =>
          executeMandateWitness(validated, issuerKey, pqcKey),
        );
        gatewayTelemetry.recordMandateWitnessSeal(
          validated.buyer_verified || validated.seller_verified,
        );
        res.set("X-Stratigraphy-Mandate-Verdict", result.verdict);
        res.status(200).json(
          attachCausalAndYieldReceipts(result, {
            route: MANDATE_WITNESS_PATH,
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
      error instanceof MandateWitnessInputError ||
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
    res.removeHeader("X-Stratigraphy-Mandate-Verdict");
    res.status(status).json({
      ok: false,
      allow_execution: false,
      error:
        status === 400
          ? error instanceof MandateWitnessInputError
            ? error.code
            : "invalid_mandate_request"
          : status === 413
            ? "Payload exceeds 512 KB"
            : status === 415
              ? "Unsupported body encoding"
              : status === 429
                ? "Mandate witness signing queue saturated"
                : "Mandate witness unavailable",
    });
  };
  router.use(errors);
  app.use("/api/v1/witness/mandate", router);
}
