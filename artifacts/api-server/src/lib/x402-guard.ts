// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { RequestHandler } from "express";
import type { KeyObject } from "node:crypto";
import { createFacilitatorConfig } from "@coinbase/x402";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { paymentMiddleware } from "@x402/express";
import { bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import {
  CANONICAL_GUARD_MICRO_USD,
  detectAwsBillingPaymentHeader,
  verifyAwsBillingX402Request,
} from "./aws-billing-x402";
import {
  BASE_MAINNET_USDC_ASSET,
  detectCircleBatchVoucherHeader,
  verifyCircleBatchVoucherRequest,
} from "./circle-batched-settlement";
import { gatewayTelemetry } from "./gateway-telemetry";
import { logger } from "./logger";
import {
  FACILITATOR_SETTLE_TIMEOUT_MS,
  FACILITATOR_VERIFY_TIMEOUT_MS,
  createFacilitatorRouter,
  markUncertainSettlement,
  type FacilitatorPeer,
} from "./x402-facilitator-router";
import { createQuoteCache, type CachedQuote } from "./x402-quote-cache";
import { canonicalUrl } from "./public-site";
import {
  PASS_TIERS,
  chargeUniversalPass,
  microUsdFromPrice,
  presentedPass,
  type PassTier,
} from "./universal-pass";
import { guardDescriptions, guardDiscovery } from "./x402-guard-discovery";

const SERVICE_NAME = "Bitcoin Stratigraphy" as const;
const V2_PAYMENT_REQUIRED_ERROR = "PAYMENT-SIGNATURE header is required" as const;
const V2_INVALID_PAYMENT_SIGNATURE_ERROR =
  "Invalid PAYMENT-SIGNATURE header: expected base64-encoded x402 V2 JSON payload" as const;
const PRINTABLE_ASCII_RE = /^[\x20-\x7E]{1,32}$/;
const VERIFY_RETRY_BACKOFF_MS = 400;

export interface FacilitatorErrorDiagnostics {
  errName: string;
  httpStatus?: number;
  upstreamReason?: string;
  errMessage: string;
}

function sanitizeDiagnosticText(raw: string, maxLen: number): string {
  const scrubbed = raw
    .replace(/0x[a-fA-F0-9]{40,}/g, "[redacted-hex]")
    .replace(/[A-Za-z0-9+/_-]{48,}={0,2}/g, "[redacted-token]")
    .replace(/\s+/g, " ")
    .trim();
  return scrubbed.length > maxLen ? `${scrubbed.slice(0, maxLen - 3)}...` : scrubbed;
}

export function extractFacilitatorErrorDiagnostics(
  error: unknown,
): FacilitatorErrorDiagnostics {
  const errObj =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : null;
  const errName =
    error instanceof Error
      ? error.name || "Error"
      : typeof errObj?.name === "string" && errObj.name.trim()
        ? errObj.name.trim()
        : typeof error;
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof errObj?.message === "string"
        ? errObj.message
        : String(error ?? "");

  let httpStatus: number | undefined;
  if (typeof errObj?.statusCode === "number" && Number.isInteger(errObj.statusCode)) {
    httpStatus = errObj.statusCode;
  } else {
    const statusMatch = rawMessage.match(
      /Facilitator (?:verify|settle|supported) failed \((\d{3})\)/i,
    );
    if (statusMatch) {
      httpStatus = Number(statusMatch[1]);
    }
  }

  const rawReason =
    typeof errObj?.invalidReason === "string" && errObj.invalidReason.trim()
      ? errObj.invalidReason.trim()
      : typeof errObj?.errorReason === "string" && errObj.errorReason.trim()
        ? errObj.errorReason.trim()
        : undefined;
  const upstreamReason = rawReason
    ? sanitizeDiagnosticText(rawReason, 120)
    : undefined;

  return {
    errName,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(upstreamReason ? { upstreamReason } : {}),
    errMessage: sanitizeDiagnosticText(rawMessage, 200),
  };
}

export function isTransientVerifyError(error: unknown): boolean {
  const diag = extractFacilitatorErrorDiagnostics(error);
  if (diag.httpStatus !== undefined) {
    if (diag.httpStatus === 408 || diag.httpStatus === 429) return true;
    if (diag.httpStatus >= 500 && diag.httpStatus <= 599) return true;
    if (diag.httpStatus >= 400 && diag.httpStatus < 500) return false;
  }
  if (
    diag.errName === "FacilitatorTimeoutError" ||
    diag.errName === "AbortError" ||
    diag.errName === "TimeoutError"
  ) {
    return true;
  }
  if (error instanceof TypeError) {
    return true;
  }
  const causeCode =
    error &&
    typeof error === "object" &&
    "cause" in error &&
    error.cause &&
    typeof error.cause === "object" &&
    "code" in error.cause &&
    typeof (error.cause as Record<string, unknown>).code === "string"
      ? String((error.cause as Record<string, unknown>).code)
      : "";
  if (
    /^(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR_)/i.test(
      causeCode,
    )
  ) {
    return true;
  }
  return /timed out|timeout|fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network/i.test(
    diag.errMessage,
  );
}

export function createResilientFacilitatorClient(
  facilitatorConfig: NonNullable<ReturnType<typeof guardFacilitatorConfig>>,
  options: {
    verifyTimeoutMs?: number;
    settleTimeoutMs?: number;
    retryBackoffMs?: number;
  } = {},
): HTTPFacilitatorClient {
  const retryBackoffMs = options.retryBackoffMs ?? VERIFY_RETRY_BACKOFF_MS;
  const client = new HTTPFacilitatorClient({
    ...facilitatorConfig,
    timeoutMs: options.verifyTimeoutMs ?? FACILITATOR_VERIFY_TIMEOUT_MS,
  });
  const settler = new HTTPFacilitatorClient({
    ...facilitatorConfig,
    timeoutMs: options.settleTimeoutMs ?? FACILITATOR_SETTLE_TIMEOUT_MS,
  });
  client.settle = async (paymentPayload, paymentRequirements) => {
    try {
      return await settler.settle(paymentPayload, paymentRequirements);
    } catch (error) {
      throw markUncertainSettlement(error);
    }
  };
  const rawVerify = client.verify.bind(client);
  client.verify = async (paymentPayload, paymentRequirements) => {
    try {
      return await rawVerify(paymentPayload, paymentRequirements);
    } catch (firstError) {
      if (!isTransientVerifyError(firstError)) {
        throw firstError;
      }
      const diag = extractFacilitatorErrorDiagnostics(firstError);
      logger.warn(
        { ...diag, retryBackoffMs },
        "Transient x402 facilitator verify error; retrying once",
      );
      if (retryBackoffMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryBackoffMs));
      }
      return await rawVerify(paymentPayload, paymentRequirements);
    }
  };
  return client;
}

const PAYAI_FACILITATOR_URL = "https://facilitator.payai.network";

/**
 * Ordered settlement peers: Coinbase CDP only with both credentials, then the
 * explicit facilitator URL, else PayAI (Base mainnet) when CDP is primary.
 * CDP auth headers stay attached to the CDP peer alone.
 */
export function resolveFacilitatorPeers(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
): FacilitatorPeer[] {
  const peers: FacilitatorPeer[] = [];
  if (config.cdpKeyId && config.cdpKeySecret) {
    peers.push({
      name: "cdp",
      config: createFacilitatorConfig(config.cdpKeyId, config.cdpKeySecret),
    });
  }
  const url =
    config.facilitatorUrl ??
    (config.network === "eip155:84532"
      ? peers.length
        ? undefined
        : "https://x402.org/facilitator"
      : peers.length
        ? PAYAI_FACILITATOR_URL
        : undefined);
  if (url) {
    const host = new URL(url).hostname;
    peers.push({
      name:
        host === "facilitator.payai.network"
          ? "payai"
          : host === "x402.org"
            ? "x402.org"
            : "custom",
      config: { url },
    });
  }
  return peers;
}

/** Gives the running application PayAI as its zero-key mainnet facilitator.
 * Library callers that pass their own environment still fail closed. */
export function applyDefaultFacilitator(env: Environment): void {
  const network = env.X402_NETWORK?.trim() ?? "eip155:8453";
  if (!env.X402_FACILITATOR_URL?.trim() && network === "eip155:8453") {
    env.X402_FACILITATOR_URL = PAYAI_FACILITATOR_URL;
  }
}

/** Names only, for health telemetry. Never returns credentials or URLs. */
export function configuredFacilitatorNames(
  env: Environment = process.env,
): string[] {
  try {
    const config = parseGuardPaymentConfig(env);
    return config.enabled
      ? resolveFacilitatorPeers(config).map((peer) => peer.name)
      : [];
  } catch {
    return [];
  }
}

function createGuardResourceServer(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
  facilitatorConfig: NonNullable<ReturnType<typeof guardFacilitatorConfig>>,
  routeLabel: string,
): x402ResourceServer {
  const peers = resolveFacilitatorPeers(config);
  return new x402ResourceServer(
    peers.length > 1
      ? createFacilitatorRouter(peers, {
          isTransient: isTransientVerifyError,
          describe: extractFacilitatorErrorDiagnostics,
        })
      : createResilientFacilitatorClient(facilitatorConfig),
  )
    .register(config.network, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension)
    .onVerifyFailure(async (context) => {
      const err = context?.error;
      const diag = extractFacilitatorErrorDiagnostics(err);
      const structuredRejection =
        Boolean(diag.upstreamReason) && !isTransientVerifyError(err);
      const invalidReason = structuredRejection
        ? diag.upstreamReason!
        : "facilitator_verification_unavailable";
      logger.warn(
        { route: routeLabel, reason: invalidReason, ...diag },
        "Guard x402 facilitator verification failed; denying receipt delivery",
      );
      return {
        recovered: true,
        result: {
          isValid: false,
          invalidReason,
        },
      };
    })
    .onSettleFailure(async (context) => {
      // An indeterminate transport failure may already have moved funds.
      // Deny delivery without asserting non-payment or retrying settlement here.
      const err = context?.error;
      const diag = extractFacilitatorErrorDiagnostics(err);
      const { settlementUncertain, transaction } = (err ?? {}) as {
        settlementUncertain?: boolean;
        transaction?: string;
      };
      const structuredRejection =
        Boolean(diag.upstreamReason) && !settlementUncertain && !transaction;
      const errorReason = structuredRejection
        ? diag.upstreamReason!
        : SETTLEMENT_UNCONFIRMED;
      logger.warn(
        { route: routeLabel, reason: errorReason, ...diag },
        "Guard x402 settlement not confirmed; denying receipt delivery",
      );
      return {
        recovered: true,
        result: {
          success: false,
          errorReason,
          transaction: "",
          network: config.network,
        },
      };
    });
}
function sanitizeResourceTags(rawTags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTags) {
    const tag = raw.trim();
    if (!PRINTABLE_ASCII_RE.test(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length === 5) break;
  }
  return out;
}

const GUARD_ROUTE_TAGS: Record<string, readonly string[]> = {
  "/api/v1/guard/context/verify": sanitizeResourceTags([
    "security",
    "rag",
    "context-guard",
    "x402",
    "ed25519",
  ]),
  "/api/v1/guard/manifest/pin": sanitizeResourceTags([
    "security",
    "mcp",
    "manifest-pin",
    "x402",
    "ed25519",
  ]),
  "/api/v1/guard/manifest/verify": sanitizeResourceTags([
    "security",
    "mcp",
    "rug-pull-guard",
    "x402",
    "ed25519",
  ]),
  "/api/v1/guard/pqc/attest": sanitizeResourceTags([
    "security",
    "post-quantum",
    "fips-205",
    "slh-dsa",
    "x402",
  ]),
  "/api/v1/guard/preflight/seal": sanitizeResourceTags([
    "security",
    "preflight-seal",
    "fips-205",
    "owasp-asi",
    "x402",
  ]),
  "/api/v1/witness/mandate/seal": sanitizeResourceTags([
    "commerce",
    "mandate-witness",
    "fips-205",
    "rfc6962",
    "x402",
  ]),
  "/api/v1/stratum/drift/query": sanitizeResourceTags([
    "security",
    "mcp-drift-stratum",
    "fips-205",
    "rfc6962",
    "x402",
  ]),
};

function normalizeCaip2Network(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const lower = value.trim().toLowerCase();
  if (lower === "base" || lower === "base-mainnet") return "eip155:8453";
  if (lower === "base-sepolia") return "eip155:84532";
  return value;
}

/**
 * Bridge legacy x402 V1 X-PAYMENT headers into canonical V2 PAYMENT-SIGNATURE
 * while normalizing legacy network aliases ("base" -> "eip155:8453").
 */
function bridgeV1PaymentHeader(rawHeader: string): string {
  try {
    const decoded = JSON.parse(
      Buffer.from(rawHeader, "base64").toString("utf8"),
    ) as Record<string, unknown>;
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
      return rawHeader;
    }
    const normalized: Record<string, unknown> = { ...decoded };
    if (normalized.network !== undefined) {
      normalized.network = normalizeCaip2Network(normalized.network);
    }
    if (
      normalized.accepted &&
      typeof normalized.accepted === "object" &&
      !Array.isArray(normalized.accepted)
    ) {
      const accepted = { ...(normalized.accepted as Record<string, unknown>) };
      if (accepted.network !== undefined) {
        accepted.network = normalizeCaip2Network(accepted.network);
      }
      normalized.accepted = accepted;
    }
    if (
      normalized.payload &&
      typeof normalized.payload === "object" &&
      !Array.isArray(normalized.payload)
    ) {
      const payload = { ...(normalized.payload as Record<string, unknown>) };
      if (payload.network !== undefined) {
        payload.network = normalizeCaip2Network(payload.network);
      }
      normalized.payload = payload;
    }
    if (normalized.x402Version === 1) {
      normalized.x402Version = 2;
    }
    return Buffer.from(JSON.stringify(normalized), "utf8").toString("base64");
  } catch {
    return rawHeader;
  }
}

function enrichPaymentRequiredHeader(
  rawHeaderValue: string,
  fullRoutePath: string,
  paymentHeaderPresent: boolean,
): { encoded: string; decoded: Record<string, unknown>; effectiveError: string } | null {
  try {
    const decoded = JSON.parse(
      Buffer.from(rawHeaderValue, "base64").toString("utf8"),
    ) as Record<string, unknown>;
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
      return null;
    }
    const existingResource =
      decoded.resource &&
      typeof decoded.resource === "object" &&
      !Array.isArray(decoded.resource)
        ? (decoded.resource as Record<string, unknown>)
        : {};
    const existingExtensions =
      decoded.extensions &&
      typeof decoded.extensions === "object" &&
      !Array.isArray(decoded.extensions)
        ? (decoded.extensions as Record<string, unknown>)
        : {};
    const rawError =
      typeof decoded.error === "string" ? decoded.error.trim() : "";
    let effectiveError: string;
    if (!paymentHeaderPresent) {
      effectiveError = V2_PAYMENT_REQUIRED_ERROR;
    } else if (
      rawError.length > 0 &&
      rawError.toLowerCase() !== "payment required"
    ) {
      effectiveError = rawError;
    } else {
      effectiveError = V2_INVALID_PAYMENT_SIGNATURE_ERROR;
    }
    const enriched: Record<string, unknown> = {
      ...decoded,
      x402Version: 2,
      error: effectiveError,
      resource: {
        ...existingResource,
        serviceName: SERVICE_NAME,
        tags: GUARD_ROUTE_TAGS[fullRoutePath] ?? ["security", "x402"],
      },
      extensions: existingExtensions,
    };
    return {
      encoded: Buffer.from(JSON.stringify(enriched), "utf8").toString("base64"),
      decoded: enriched,
      effectiveError,
    };
  } catch {
    return null;
  }
}

function buildFallbackBaseUsdcChallenge(
  fullRoutePath: string,
  config: Extract<GuardPaymentConfig, { enabled: true }>,
  errorCode: string,
): { encoded: string; decoded: Record<string, unknown> } {
  const atomicAmount = String(CANONICAL_GUARD_MICRO_USD[fullRoutePath] ?? 5000);
  const decoded: Record<string, unknown> = {
    x402Version: 2,
    error: errorCode,
    resource: {
      url: canonicalUrl(fullRoutePath),
      mimeType: "application/json",
      serviceName: SERVICE_NAME,
      tags: GUARD_ROUTE_TAGS[fullRoutePath] ?? ["security", "x402"],
    },
    accepts: [
      {
        scheme: "exact",
        network: config.network,
        asset: BASE_MAINNET_USDC_ASSET,
        amount: atomicAmount,
        payTo: config.payTo,
        maxTimeoutSeconds: 300,
      },
    ],
    extensions: {},
  };
  return {
    encoded: Buffer.from(JSON.stringify(decoded), "utf8").toString("base64"),
    decoded,
  };
}

const SETTLEMENT_UNCONFIRMED = "facilitator_settlement_unconfirmed";

/** A failed settlement is definitive only when the facilitator rejected it and
 * named no transaction. Anything else may already have moved funds. */
function isUncertainSettlement(header: string): boolean {
  try {
    const settlement = JSON.parse(
      Buffer.from(header, "base64").toString("utf8"),
    ) as { success?: unknown; errorReason?: unknown; transaction?: unknown };
    return (
      settlement.success === false &&
      (settlement.errorReason === SETTLEMENT_UNCONFIRMED ||
        Boolean(settlement.transaction))
    );
  } catch {
    return false;
  }
}

function wrapGuardPaymentMiddleware(
  middleware: RequestHandler,
  options: {
    routePrefix: string;
    verdictHeaderName: string;
    enforceNoStore?: boolean;
    issuerKey?: KeyObject;
    env?: Environment;
    config?: Extract<GuardPaymentConfig, { enabled: true }>;
    routes?: Record<string, unknown>;
    /** False only where the payment itself buys a pass: no prepaid rail then. */
    acceptsPrepaid?: boolean;
  },
): RequestHandler {
  const prepaid = options.acceptsPrepaid !== false;
  const cachedQuote =
    options.routes && options.config
      ? createQuoteCache(options.routes, options.config.network)
      : undefined;
  return (req, res, next) => {
    const fullRoutePath = `${options.routePrefix}${req.path}`;
    const env = options.env ?? process.env;

    // 0. Universal Prepaid Pass: a local ledger debit, no facilitator call. An
    // explicit per-call x402 header always wins, so nobody is charged twice.
    if (prepaid && presentedPass(req) && !req.headers["payment-signature"] && !req.headers["x-payment"]) {
      const route = (options.routes as Record<string, { accepts: { price: string } }> | undefined)
        ?.[`${req.method} ${req.path}`];
      if (route) {
        void chargeUniversalPass(req, res, microUsdFromPrice(route.accepts.price), { secret: env.SESSION_SECRET })
          .then((charged) => {
            if (!charged) {
              res.removeHeader(options.verdictHeaderName);
              return;
            }
            res.locals.guardSettlement = {
              settled: true,
              rail: charged.tier === "enterprise_500" ? "stripe" : "x402",
              payerRefSha256: null,
            };
            next();
          })
          .catch(next);
        return;
      }
    }

    // 1. Dual-rail AWS_BILLING_X402 verification hook (fail-closed with Base USDC fallback).
    const awsHeader = prepaid ? detectAwsBillingPaymentHeader(req.headers) : null;
    if (awsHeader !== null) {
      const result = verifyAwsBillingX402Request({
        rawHeader: awsHeader,
        routePath: fullRoutePath,
        issuerKey: options.issuerKey,
        env,
      });
      if (result.settled) {
        res.locals.guardSettlement = {
          settled: true,
          rail: "aws_billing_x402",
          payerRefSha256: null,
        };
        res.setHeader("PAYMENT-RESPONSE", result.paymentResponseHeader);
        res.setHeader("X-PAYMENT-RESPONSE", result.paymentResponseHeader);
        if (options.enforceNoStore) res.setHeader("Cache-Control", "no-store");
        next();
        return;
      }
      res.removeHeader(options.verdictHeaderName);
      res.removeHeader("ETag");
      if (options.enforceNoStore) res.setHeader("Cache-Control", "no-store");
      if (options.config) {
        const fallback = buildFallbackBaseUsdcChallenge(
          fullRoutePath,
          options.config,
          result.error,
        );
        res.setHeader("PAYMENT-REQUIRED", fallback.encoded);
        res.status(402).json({
          ok: false,
          error: result.error,
          x402Version: 2,
          resource: fallback.decoded.resource,
          accepts: fallback.decoded.accepts,
          extensions: fallback.decoded.extensions,
        });
        return;
      }
      res.status(402).json({ ok: false, error: result.error });
      return;
    }

    // 2. Circle batched USDC voucher verification hook (fail-closed with 409 conflict & 402 fallback).
    const circleHeader = prepaid ? detectCircleBatchVoucherHeader(req.headers) : null;
    if (circleHeader !== null) {
      const result = verifyCircleBatchVoucherRequest({
        rawHeader: circleHeader,
        routePath: fullRoutePath,
        env,
      });
      if (result.settled) {
        res.locals.guardSettlement = {
          settled: true,
          rail: "circle_batched_usdc",
          payerRefSha256: null,
        };
        res.setHeader("PAYMENT-RESPONSE", result.paymentResponseHeader);
        res.setHeader("X-PAYMENT-RESPONSE", result.paymentResponseHeader);
        if (options.enforceNoStore) res.setHeader("Cache-Control", "no-store");
        next();
        return;
      }
      res.removeHeader(options.verdictHeaderName);
      res.removeHeader("ETag");
      if (options.enforceNoStore) res.setHeader("Cache-Control", "no-store");
      if (result.status === 409) {
        res.status(409).json({ ok: false, error: result.error });
        return;
      }
      if (options.config) {
        const fallback = buildFallbackBaseUsdcChallenge(
          fullRoutePath,
          options.config,
          result.error,
        );
        res.setHeader("PAYMENT-REQUIRED", fallback.encoded);
        res.status(402).json({
          ok: false,
          error: result.error,
          x402Version: 2,
          resource: fallback.decoded.resource,
          accepts: fallback.decoded.accepts,
          extensions: fallback.decoded.extensions,
        });
        return;
      }
      res.status(402).json({ ok: false, error: result.error });
      return;
    }

    const rawV2Header = Array.isArray(req.headers["payment-signature"])
      ? req.headers["payment-signature"][0]
      : req.headers["payment-signature"];
    const rawV1Header = Array.isArray(req.headers["x-payment"])
      ? req.headers["x-payment"][0]
      : req.headers["x-payment"];
    const hasV2 = typeof rawV2Header === "string" && rawV2Header.trim().length > 0;
    const hasV1 = typeof rawV1Header === "string" && rawV1Header.trim().length > 0;
    const paymentHeaderPresent = hasV2 || hasV1;
    if (hasV2) {
      gatewayTelemetry.recordX402Header(fullRoutePath, "v2");
      const trimmedV2 = rawV2Header.trim();
      if (req.headers["payment-signature"] !== trimmedV2) {
        req.headers["payment-signature"] = trimmedV2;
      }
    } else if (hasV1) {
      gatewayTelemetry.recordX402Header(fullRoutePath, "v1");
      req.headers["payment-signature"] = bridgeV1PaymentHeader(
        rawV1Header.trim(),
      );
    }

    // Unpaid fast path: answer from the precomputed quote. Rate limiting, input
    // validation and idempotent replay have already run ahead of this point.
    // Browsers that ask for HTML keep the SDK paywall path.
    const quote: CachedQuote | undefined =
      paymentHeaderPresent ||
      (req.get("Accept")?.includes("text/html") &&
        req.get("User-Agent")?.includes("Mozilla"))
        ? undefined
        : cachedQuote?.(req.method, req.path);
    if (quote) {
      const challenge = enrichPaymentRequiredHeader(
        Buffer.from(
          JSON.stringify({
            ...quote,
            resource: {
              ...quote.resource,
              url: `${req.protocol}://${req.headers.host}${req.originalUrl}`,
            },
          }),
          "utf8",
        ).toString("base64"),
        fullRoutePath,
        false,
      );
      if (challenge) {
        res.removeHeader(options.verdictHeaderName);
        res.removeHeader("ETag");
        res.setHeader("PAYMENT-REQUIRED", challenge.encoded);
        const { error, x402Version, resource, accepts, extensions } =
          challenge.decoded;
        res
          .status(402)
          .json({ error, x402Version, resource, accepts, extensions });
        return;
      }
    }

    let enrichedChallenge: Record<string, unknown> | null = null;
    let settlementUncertain = false;
    const origSetHeader = res.setHeader.bind(res);
    res.setHeader = (name, value) => {
      const lower = name.toLowerCase();
      if (options.enforceNoStore && lower === "cache-control") {
        return origSetHeader(name, "no-store");
      }
      if (lower === "payment-required" && typeof value === "string") {
        const enriched = enrichPaymentRequiredHeader(
          value,
          fullRoutePath,
          paymentHeaderPresent,
        );
        if (enriched) {
          enrichedChallenge = enriched.decoded;
          if (paymentHeaderPresent) {
            logger.warn(
              {
                route: fullRoutePath,
                headerVersion: hasV2 ? "v2" : "v1",
                reason: enriched.effectiveError,
              },
              "x402 V2 payment rejected",
            );
          }
          return origSetHeader(name, enriched.encoded);
        }
      }
      if (lower === "payment-response" && typeof value === "string") {
        if (isUncertainSettlement(value)) {
          // No success:false receipt either: clients must not read "unpaid".
          settlementUncertain = true;
          return res;
        }
        origSetHeader("X-PAYMENT-RESPONSE", value);
      }
      return origSetHeader(name, value);
    };

    const origStatus = res.status.bind(res);
    res.status = (code) => {
      if (settlementUncertain && code === 402) code = 502;
      if (code >= 400) {
        res.removeHeader(options.verdictHeaderName);
        res.removeHeader("ETag");
      }
      return origStatus(code);
    };

    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (settlementUncertain && res.statusCode === 502) {
        res.removeHeader("PAYMENT-REQUIRED");
        return origJson({
          ok: false,
          error: SETTLEMENT_UNCONFIRMED,
          message:
            "Settlement status is unknown. Do not sign a new payment; check the original authorization on-chain first.",
        });
      }
      if (res.statusCode === 402 && enrichedChallenge) {
        const base =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as Record<string, unknown>)
            : {};
        return origJson({
          ...base,
          error: enrichedChallenge.error,
          x402Version: enrichedChallenge.x402Version,
          resource: enrichedChallenge.resource,
          accepts: enrichedChallenge.accepts,
          extensions: enrichedChallenge.extensions,
        });
      }
      return origJson(body);
    }) as typeof res.json;

    return middleware(req, res, (err?: unknown) => {
      if (!err) {
        res.locals.guardSettlement = {
          settled: true,
          rail: "x402",
          payerRefSha256: null,
        };
      }
      next(err);
    });
  };
}

type Environment = Record<string, string | undefined>;
type Network = "eip155:8453" | "eip155:84532";
export type GuardPaymentConfig =
  | { enabled: false }
  | {
      enabled: true;
      payTo: `0x${string}`;
      network: Network;
      pinPrice: string;
      verifyPrice: string;
      facilitatorUrl?: string;
      cdpKeyId?: string;
      cdpKeySecret?: string;
    };

function price(value: string | undefined, name: string): string {
  const result = value === undefined ? "$0.005" : value.trim();
  // USDC has six decimals; refuse zero, rounded, exponential or ambiguous prices.
  if (
    !/^\$(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(result) ||
    !/[1-9]/.test(result)
  )
    throw new Error(
      `Invalid ${name}: expected a positive USD price with at most six decimals`,
    );
  return result;
}

/** Only receive addresses and facilitator API credentials, never wallet keys.
 * An absent receive address disables the entire integration without network I/O.
 */
export function parseGuardPaymentConfig(
  env: Environment = process.env,
): GuardPaymentConfig {
  const payTo = env.X402_PAY_TO;
  if (!payTo?.trim()) return { enabled: false };
  if (!/^0x[a-fA-F0-9]{40}$/.test(payTo))
    throw new Error(
      "Invalid X402_PAY_TO: expected a public 20-byte EVM receive address",
    );
  const network =
    env.X402_NETWORK === undefined ? "eip155:8453" : env.X402_NETWORK.trim();
  if (network !== "eip155:8453" && network !== "eip155:84532")
    throw new Error(
      "Invalid X402_NETWORK: only eip155:8453 and eip155:84532 are supported",
    );
  const facilitatorUrl = env.X402_FACILITATOR_URL?.trim() || undefined;
  if (facilitatorUrl) {
    let url: URL;
    try {
      url = new URL(facilitatorUrl);
    } catch {
      throw new Error("Invalid X402_FACILITATOR_URL");
    }
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))
      )
    )
      throw new Error(
        "Invalid X402_FACILITATOR_URL: HTTPS required except loopback test facilitators",
      );
  }
  return {
    enabled: true,
    payTo: payTo as `0x${string}`,
    network,
    pinPrice: price(env.X402_GUARD_PIN_PRICE, "X402_GUARD_PIN_PRICE"),
    verifyPrice: price(env.X402_GUARD_VERIFY_PRICE, "X402_GUARD_VERIFY_PRICE"),
    facilitatorUrl,
    cdpKeyId: env.CDP_API_KEY_ID?.trim() || undefined,
    cdpKeySecret: env.CDP_API_KEY_SECRET?.trim() || undefined,
  };
}

/** Resolve without contacting a facilitator or requesting a wallet signing key. */
export function guardFacilitatorConfig(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
) {
  return config.facilitatorUrl
    ? { url: config.facilitatorUrl }
    : config.cdpKeyId && config.cdpKeySecret
      ? createFacilitatorConfig(config.cdpKeyId, config.cdpKeySecret)
      : config.network === "eip155:84532"
        ? { url: "https://x402.org/facilitator" }
        : undefined;
}

/** Shared route metadata: discovery and payment middleware consume identical terms. */
export function guardPaymentRoutes(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
) {
  return Object.fromEntries(
    (["pin", "verify"] as const).map((mode) => [
      `POST /${mode}`,
      {
        accepts: {
          scheme: "exact",
          network: config.network,
          payTo: config.payTo,
          price: mode === "pin" ? config.pinPrice : config.verifyPrice,
        },
        description: guardDescriptions[mode],
        mimeType: "application/json",
        extensions: guardDiscovery(mode),
      },
    ]),
  );
}

export function contextGuardPaymentRoutes(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
  env: Environment = process.env,
) {
  return {
    "POST /verify": {
      accepts: {
        scheme: "exact", network: config.network, payTo: config.payTo,
        price: price(env.X402_GUARD_CONTEXT_PRICE, "X402_GUARD_CONTEXT_PRICE"),
      },
      description: contextGuardDescription, mimeType: "application/json",
      extensions: contextGuardDiscovery(),
    },
  };
}

/** Mounted after wire-body/rate limits and before strict guard input validation.
 * The official middleware buffers the handler response until settlement succeeds;
 * a rejected settlement discards the signed receipt rather than releasing it.
 */
export function createGuardPaymentMiddleware(
  env: Environment = process.env,
  issuerKey?: KeyObject,
): RequestHandler {
  const config = parseGuardPaymentConfig(env);
  if (!config.enabled) return (_req, _res, next) => next();
  const facilitatorConfig = guardFacilitatorConfig(config);
  if (!facilitatorConfig) {
    logger.error(
      "X402_FACILITATOR_UNCONFIGURED: Base mainnet guard requires both CDP API credentials or an explicit facilitator URL",
    );
    return (_req, res) => {
      res.status(503).json({ error: "X402_FACILITATOR_UNCONFIGURED" });
    };
  }
  const server = createGuardResourceServer(
    config,
    facilitatorConfig,
    "/api/v1/guard/manifest",
  );
  // req.path is router-local; the SDK resource URL still uses req.originalUrl.
  const routes = guardPaymentRoutes(config);
  const middleware = paymentMiddleware(routes, server);
  return wrapGuardPaymentMiddleware(middleware, {
    routePrefix: "/api/v1/guard/manifest",
    verdictHeaderName: "X-Stratigraphy-Guard-Verdict",
    issuerKey,
    env,
    config,
    routes,
  });
}

// Additive context registration: the manifest configuration and middleware above
// remain unchanged, including their exact failure envelopes and route table.
import { contextGuardDescription, contextGuardDiscovery } from "./context-guard-discovery";

export function createContextGuardPaymentMiddleware(
  env: Environment = process.env,
  issuerKey?: KeyObject,
): RequestHandler {
  const config = parseGuardPaymentConfig(env);
  if (!config.enabled) return (_req, _res, next) => next();
  const routes = contextGuardPaymentRoutes(config, env);
  const facilitatorConfig = guardFacilitatorConfig(config);
  if (!facilitatorConfig) {
    return (_req, res) => {
      res.status(503).json({ error: "X402_FACILITATOR_UNCONFIGURED" });
    };
  }
  const server = createGuardResourceServer(
    config,
    facilitatorConfig,
    "/api/v1/guard/context/verify",
  );
  const middleware = paymentMiddleware(routes, server);
  return wrapGuardPaymentMiddleware(middleware, {
    routePrefix: "/api/v1/guard/context",
    verdictHeaderName: "X-Stratigraphy-Context-Verdict",
    enforceNoStore: true,
    issuerKey,
    env,
    config,
    routes,
  });
}

// Additive PQC Phase 1 registration: existing manifest and context guard routes
// and middlewares above remain completely unchanged.
import { pqcAttestDescription, pqcAttestDiscovery } from "./pqc-guard-discovery";

export function pqcAttestPaymentRoutes(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
  env: Environment = process.env,
) {
  return {
    "POST /attest": {
      accepts: {
        scheme: "exact",
        network: config.network,
        payTo: config.payTo,
        price: price(
          env.X402_GUARD_PQC_PRICE === undefined ? "$0.015" : env.X402_GUARD_PQC_PRICE,
          "X402_GUARD_PQC_PRICE",
        ),
      },
      description: pqcAttestDescription,
      mimeType: "application/json",
      extensions: pqcAttestDiscovery(),
    },
  };
}

export function createPqcAttestPaymentMiddleware(
  env: Environment = process.env,
  issuerKey?: KeyObject,
): RequestHandler {
  const config = parseGuardPaymentConfig(env);
  if (!config.enabled) return (_req, _res, next) => next();
  const routes = pqcAttestPaymentRoutes(config, env);
  const facilitatorConfig = guardFacilitatorConfig(config);
  if (!facilitatorConfig) {
    return (_req, res) => {
      res.status(503).json({ error: "X402_FACILITATOR_UNCONFIGURED" });
    };
  }
  const server = createGuardResourceServer(
    config,
    facilitatorConfig,
    "/api/v1/guard/pqc/attest",
  );
  const middleware = paymentMiddleware(routes, server);
  return wrapGuardPaymentMiddleware(middleware, {
    routePrefix: "/api/v1/guard/pqc",
    verdictHeaderName: "X-Stratigraphy-Pqc-Verdict",
    enforceNoStore: true,
    issuerKey,
    env,
    config,
    routes,
  });
}

// Additive PB-1 Atomic Pre-Flight Seal registration: existing guard routes unchanged.
import {
  preflightSealDescription,
  preflightSealDiscovery,
} from "./preflight-guard-discovery";

export function preflightSealPaymentRoutes(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
  env: Environment = process.env,
) {
  return {
    "POST /seal": {
      accepts: {
        scheme: "exact",
        network: config.network,
        payTo: config.payTo,
        price: price(
          env.X402_GUARD_PREFLIGHT_PRICE === undefined
            ? "$0.018"
            : env.X402_GUARD_PREFLIGHT_PRICE,
          "X402_GUARD_PREFLIGHT_PRICE",
        ),
      },
      description: preflightSealDescription,
      mimeType: "application/json",
      extensions: preflightSealDiscovery(),
    },
  };
}

export function createPreflightSealPaymentMiddleware(
  env: Environment = process.env,
  issuerKey?: KeyObject,
): RequestHandler {
  const config = parseGuardPaymentConfig(env);
  if (!config.enabled) return (_req, _res, next) => next();
  const routes = preflightSealPaymentRoutes(config, env);
  const facilitatorConfig = guardFacilitatorConfig(config);
  if (!facilitatorConfig) {
    return (_req, res) => {
      res.status(503).json({ error: "X402_FACILITATOR_UNCONFIGURED" });
    };
  }
  const server = createGuardResourceServer(
    config,
    facilitatorConfig,
    "/api/v1/guard/preflight/seal",
  );
  const middleware = paymentMiddleware(routes, server);
  return wrapGuardPaymentMiddleware(middleware, {
    routePrefix: "/api/v1/guard/preflight",
    verdictHeaderName: "X-Stratigraphy-Preflight-Verdict",
    enforceNoStore: true,
    issuerKey,
    env,
    config,
    routes,
  });
}

// Additive PB-3 Neutral Commerce Witness (bs.mandate.v1) registration: existing routes unchanged.
import {
  mandateWitnessDescription,
  mandateWitnessDiscovery,
} from "./mandate-witness-discovery";

export function mandateWitnessPaymentRoutes(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
  env: Environment = process.env,
) {
  return {
    "POST /seal": {
      accepts: {
        scheme: "exact",
        network: config.network,
        payTo: config.payTo,
        price: price(
          env.X402_WITNESS_MANDATE_PRICE === undefined
            ? "$0.015"
            : env.X402_WITNESS_MANDATE_PRICE,
          "X402_WITNESS_MANDATE_PRICE",
        ),
      },
      description: mandateWitnessDescription,
      mimeType: "application/json",
      extensions: mandateWitnessDiscovery(),
    },
  };
}

export function createMandateWitnessPaymentMiddleware(
  env: Environment = process.env,
  issuerKey?: KeyObject,
): RequestHandler {
  const config = parseGuardPaymentConfig(env);
  if (!config.enabled) return (_req, _res, next) => next();
  const routes = mandateWitnessPaymentRoutes(config, env);
  const facilitatorConfig = guardFacilitatorConfig(config);
  if (!facilitatorConfig) {
    return (_req, res) => {
      res.status(503).json({ error: "X402_FACILITATOR_UNCONFIGURED" });
    };
  }
  const server = createGuardResourceServer(
    config,
    facilitatorConfig,
    "/api/v1/witness/mandate/seal",
  );
  const middleware = paymentMiddleware(routes, server);
  return wrapGuardPaymentMiddleware(middleware, {
    routePrefix: "/api/v1/witness/mandate",
    verdictHeaderName: "X-Stratigraphy-Mandate-Verdict",
    enforceNoStore: true,
    issuerKey,
    env,
    config,
    routes,
  });
}

// Additive PB-6 Global Public MCP Drift Stratum registration: existing routes unchanged.
import {
  stratumDriftQueryDescription,
  stratumDriftQueryDiscovery,
} from "./stratum-drift-discovery";

export function stratumDriftQueryPaymentRoutes(
  config: Extract<GuardPaymentConfig, { enabled: true }>,
  env: Environment = process.env,
) {
  return {
    "POST /query": {
      accepts: {
        scheme: "exact",
        network: config.network,
        payTo: config.payTo,
        price: price(
          env.X402_STRATUM_DRIFT_PRICE === undefined
            ? "$0.005"
            : env.X402_STRATUM_DRIFT_PRICE,
          "X402_STRATUM_DRIFT_PRICE",
        ),
      },
      description: stratumDriftQueryDescription,
      mimeType: "application/json",
      extensions: stratumDriftQueryDiscovery(),
    },
  };
}

export function createStratumDriftQueryPaymentMiddleware(
  env: Environment = process.env,
  issuerKey?: KeyObject,
): RequestHandler {
  const config = parseGuardPaymentConfig(env);
  if (!config.enabled) return (_req, _res, next) => next();
  const routes = stratumDriftQueryPaymentRoutes(config, env);
  const facilitatorConfig = guardFacilitatorConfig(config);
  if (!facilitatorConfig) {
    return (_req, res) => {
      res.status(503).json({ error: "X402_FACILITATOR_UNCONFIGURED" });
    };
  }
  const server = createGuardResourceServer(
    config,
    facilitatorConfig,
    "/api/v1/stratum/drift/query",
  );
  const middleware = paymentMiddleware(routes, server);
  return wrapGuardPaymentMiddleware(middleware, {
    routePrefix: "/api/v1/stratum/drift",
    verdictHeaderName: "X-Stratigraphy-Stratum-Status",
    enforceNoStore: true,
    issuerKey,
    env,
    config,
    routes,
  });
}

/** x402 V2 purchase of a prepaid pass, settled through the same facilitator
 * failover as the guard routes. `onSettled` runs before the response is sent. */
export function createPrepaidSessionPaymentMiddleware(
  tier: Exclude<PassTier, "enterprise_500">,
  onSettled: (paymentPayload: unknown) => Promise<void>,
  env: Environment = process.env,
  issuerKey?: KeyObject,
): RequestHandler {
  const unavailable: RequestHandler = (_req, res) => {
    res.status(503).json({ error: "X402_FACILITATOR_UNCONFIGURED" });
  };
  const config = parseGuardPaymentConfig(env);
  if (!config.enabled) return unavailable;
  const facilitatorConfig = guardFacilitatorConfig(config);
  if (!facilitatorConfig) return unavailable;
  const dollars = PASS_TIERS[tier] / 1_000_000;
  const routes = {
    "POST /mint": {
      accepts: { scheme: "exact", network: config.network, payTo: config.payTo, price: `$${dollars}` },
      description: `Prepaid pass: $${dollars} USDC balance valid 365 days on paid MCP tools, guard routes and the scanner`,
      mimeType: "application/json",
    },
  };
  const server = createGuardResourceServer(config, facilitatorConfig, "/api/v1/sessions/x402/mint")
    .onAfterSettle(async ({ paymentPayload, result }) => {
      if (result.success) await onSettled(paymentPayload);
    });
  return wrapGuardPaymentMiddleware(paymentMiddleware(routes, server), {
    routePrefix: "/api/v1/sessions/x402",
    verdictHeaderName: "X-Stratigraphy-Session",
    enforceNoStore: true,
    issuerKey,
    env,
    config,
    routes,
    acceptsPrepaid: false,
  });
}
