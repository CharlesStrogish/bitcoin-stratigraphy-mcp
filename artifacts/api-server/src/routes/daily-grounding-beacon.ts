// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { KeyObject } from "node:crypto";
import type { Express } from "express";
import {
  buildDailyGroundingBeacon,
  degradedBitcoinAnchor,
  type BitcoinTimeAnchor,
  type BeaconPaymentRail,
} from "../lib/daily-grounding-beacon";
import {
  guardFacilitatorConfig,
  parseGuardPaymentConfig,
} from "../lib/x402-guard";
import { createDailyGroundingAnchorReader } from "../services/dailyGroundingAnchor";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

/** Public capabilities only: never serialize configuration objects or errors. */
export function dailyGroundingPaymentRail(
  env: Record<string, string | undefined> = process.env,
): BeaconPaymentRail {
  try {
    const config = parseGuardPaymentConfig(env);
    return config.enabled
      ? {
          enabled: Boolean(guardFacilitatorConfig(config)),
          network: config.network,
        }
      : { enabled: false, network: "eip155:8453" };
  } catch {
    return { enabled: false, network: "eip155:8453" };
  }
}

export function registerDailyGroundingBeaconRoutes(
  app: Express,
  issuerKey: KeyObject,
  options: {
    now?: () => number;
    readAnchor?: () => Promise<BitcoinTimeAnchor>;
    paymentRail?: () => BeaconPaymentRail;
  } = {},
): void {
  const now = options.now ?? Date.now;
  const readAnchor =
    options.readAnchor ?? createDailyGroundingAnchorReader({ now });
  const paymentRail = options.paymentRail ?? dailyGroundingPaymentRail;
  const limit = { limit: 120, windowMs: 60_000 };
  app.get(
    "/api/v1/grounding/daily",
    createHttpRateLimitMiddleware(
      createSlidingWindowRateLimiter({ ...limit, now }),
      undefined,
      limit,
      "daily-grounding",
    ),
    async (_req, res): Promise<void> => {
      try {
        const anchor = await readAnchor().catch(() => degradedBitcoinAnchor());
        const beacon = buildDailyGroundingBeacon(issuerKey, {
          now: now(),
          bitcoinTimeAnchor: anchor,
          x402: paymentRail(),
        });
        res.set({
          "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
          "X-Stratigraphy-Beacon-Date": beacon.beacon_date_utc,
          "X-Stratigraphy-Issuer-Kid": beacon.trust_root.issuer_kid,
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Expose-Headers":
            "X-Stratigraphy-Beacon-Date, X-Stratigraphy-Issuer-Kid, Retry-After",
        });
        res.status(200).json(beacon);
      } catch {
        res.set("Cache-Control", "no-store");
        res.status(503).json({ error: "Daily grounding beacon unavailable" });
      }
    },
  );
}
