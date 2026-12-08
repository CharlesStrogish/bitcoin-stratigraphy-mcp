// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { RequestHandler } from "express";
import { createFacilitatorConfig } from "@coinbase/x402";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { paymentMiddleware } from "@x402/express";
import { bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { logger } from "./logger";
import { guardDescriptions, guardDiscovery } from "./x402-guard-discovery";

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
  const server = new x402ResourceServer(
    new HTTPFacilitatorClient({
      ...facilitatorConfig,
      timeoutMs: 10_000,
    }),
  )
    .register(config.network, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension)
    .onVerifyFailure(async () => {
      logger.warn(
        "Guard x402 facilitator verification unavailable; denying receipt delivery",
      );
      return {
        recovered: true,
        result: {
          isValid: false,
          invalidReason: "facilitator_verification_unavailable",
        },
      };
    })
    .onSettleFailure(async () => {
      // An indeterminate transport failure may already have moved funds.
      // Deny delivery without asserting non-payment or retrying settlement here.
      logger.warn(
        "Guard x402 settlement not confirmed; denying receipt delivery",
      );
      return {
        recovered: true,
        result: {
          success: false,
          errorReason: "facilitator_settlement_unconfirmed",
          transaction: "",
          network: config.network,
        },
      };
    });
  // req.path is router-local; the SDK resource URL still uses req.originalUrl.
  const middleware = paymentMiddleware(
    guardPaymentRoutes(config),
    server,
  );
  return (req, res, next) => {
    // The SDK discards a buffered body on failed settlement, but retains custom
    // handler headers. Do not leak a VERIFIED verdict from an unpaid response.
    const status = res.status.bind(res);
    res.status = (code) => {
      if (code >= 400) {
        res.removeHeader("X-Stratigraphy-Guard-Verdict");
        res.removeHeader("ETag");
      }
      return status(code);
    };
    return middleware(req, res, next);
  };
}

// Additive context registration: the manifest configuration and middleware above
// remain unchanged, including their exact failure envelopes and route table.
import { contextGuardDescription, contextGuardDiscovery } from "./context-guard-discovery";

export function createContextGuardPaymentMiddleware(
  env: Environment = process.env,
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
  const server = new x402ResourceServer(
    new HTTPFacilitatorClient({ ...facilitatorConfig, timeoutMs: 10_000 }),
  )
    .register(config.network, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension)
    .onVerifyFailure(async () => ({
      recovered: true,
      result: { isValid: false, invalidReason: "facilitator_verification_unavailable" },
    }))
    .onSettleFailure(async () => ({
      recovered: true,
      result: { success: false, errorReason: "facilitator_settlement_unconfirmed", transaction: "", network: config.network },
    }));
  const middleware = paymentMiddleware(routes, server);
  return (req, res, next) => {
    // The SDK adds "private" after settlement. Retain this route's stricter
    // exact no-store contract for both successful and failed payment responses.
    const setHeader = res.setHeader.bind(res);
    res.setHeader = (name, value) =>
      setHeader(name, name.toLowerCase() === "cache-control" ? "no-store" : value);
    const status = res.status.bind(res);
    res.status = (code) => {
      if (code >= 400) {
        res.removeHeader("X-Stratigraphy-Context-Verdict");
        res.removeHeader("ETag");
      }
      return status(code);
    };
    return middleware(req, res, next);
  };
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
  const server = new x402ResourceServer(
    new HTTPFacilitatorClient({ ...facilitatorConfig, timeoutMs: 10_000 }),
  )
    .register(config.network, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension)
    .onVerifyFailure(async () => ({
      recovered: true,
      result: { isValid: false, invalidReason: "facilitator_verification_unavailable" },
    }))
    .onSettleFailure(async () => ({
      recovered: true,
      result: {
        success: false,
        errorReason: "facilitator_settlement_unconfirmed",
        transaction: "",
        network: config.network,
      },
    }));
  const middleware = paymentMiddleware(routes, server);
  return (req, res, next) => {
    const setHeader = res.setHeader.bind(res);
    res.setHeader = (name, value) =>
      setHeader(name, name.toLowerCase() === "cache-control" ? "no-store" : value);
    const status = res.status.bind(res);
    res.status = (code) => {
      if (code >= 400) {
        res.removeHeader("X-Stratigraphy-Pqc-Verdict");
        res.removeHeader("ETag");
      }
      return status(code);
    };
    return middleware(req, res, next);
  };
}
