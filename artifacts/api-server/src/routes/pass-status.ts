// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
/**
 * Read-only Universal Pass check for viewers and agents. It never debits.
 * Anything other than a usable pass is refused.
 */
import type { Express } from "express";
import { presentedPass, universalPassStore, verifyPassToken, type UniversalPassStore } from "../lib/universal-pass";
import { createHttpRateLimitMiddleware, createSlidingWindowRateLimiter } from "../middleware/rateLimiter";

export const PASS_STATUS_PATH = "/api/v1/pass/status";

export function registerPassStatusRoute(
  app: Express,
  options: { store?: UniversalPassStore; secret?: string } = {},
): void {
  app.get(
    PASS_STATUS_PATH,
    createHttpRateLimitMiddleware(
      createSlidingWindowRateLimiter({ limit: 30, windowMs: 60_000 }),
      undefined,
      { limit: 30, windowMs: 60_000 },
      "pass-status",
    ),
    async (req, res): Promise<void> => {
      res.set("Cache-Control", "no-store");
      const refuse = (status: number, error: string) => { res.status(status).json({ ok: false, error }); };
      const secret = options.secret ?? process.env.SESSION_SECRET;
      if (!secret) return refuse(503, "universal_pass_unavailable");
      const passId = verifyPassToken(presentedPass(req), secret);
      if (!passId) return refuse(401, "universal_pass_invalid");
      try {
        const pass = await (options.store ?? universalPassStore()).get(passId);
        if (!pass || !pass.active) return refuse(401, "universal_pass_invalid");
        if (pass.revoked) return refuse(401, "universal_pass_revoked");
        if (pass.expiresAt.getTime() <= Date.now()) return refuse(401, "universal_pass_expired");
        if (pass.remainingMicroUsd <= 0) return refuse(401, "universal_pass_insufficient_balance");
        res.json({
          ok: true,
          tier: pass.tier,
          balance_micro_usd: pass.remainingMicroUsd,
          expires_at: pass.expiresAt.toISOString(),
        });
      } catch (error) {
        req.log?.error({ errName: (error as Error).name }, "Universal pass ledger unavailable");
        refuse(503, "universal_pass_ledger_unavailable");
      }
    },
  );
}
