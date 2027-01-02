// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { pool } from "@workspace/db";
import { FiatMint } from "./fiatMint";
import { getFiatStripe, fiatPublicOrigin } from "./fiatStripe";
import { logger } from "../lib/logger";

export const fiatMint = new FiatMint({
  pool,
  stripe: async () => {
    const { stripe, livemode } = await getFiatStripe();
    return { stripe, livemode };
  },
  priceId: () => process.env.FIAT_MINT_STRIPE_PRICE_ID,
  origin: fiatPublicOrigin,
  secret: () => process.env.SESSION_SECRET,
  // A test card must never buy live service unless the operator opts in.
  allowIssue: (livemode) => livemode || process.env.FIAT_MINT_ALLOW_TEST_TREASURY === "true",
});

export function startFiatMintWorker() {
  if (!process.env.STRIPE_SECRET_KEY) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await fiatMint.drain();
    } catch {
      logger.warn("Fiat fulfillment needs reconciliation; no duplicate pass is issued on retry");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 30_000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
