// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
/**
 * $5 and $50 prepaid passes bought with one x402 payment. A pass is written as
 * pending before settlement (so the ledger is known to be up before money
 * moves) and activated only after the facilitator confirms it.
 *
 * A settled authorization is public on-chain, so replaying it alone never
 * returns the pass. Recovery of a lost response also needs the buyer's private
 * Idempotency-Key from the original request.
 */
import { createHash, type KeyObject } from "node:crypto";
import express, { type Express, type Request, type RequestHandler } from "express";
import {
  PASS_TIERS,
  PASS_USAGE,
  universalPassStore,
  universalPassToken,
  type PassRecord,
  type UniversalPassStore,
} from "../lib/universal-pass";
import { createPrepaidSessionPaymentMiddleware } from "../lib/x402-guard";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

export const SESSION_MINT_PATH = "/api/v1/sessions/x402/mint";
const TIERS = ["starter_5", "whale_50"] as const;
type Tier = (typeof TIERS)[number];

/** The EIP-3009 or Permit2 payer and nonce: one settlement, one pass. */
function paymentSource(payload: unknown): string | null {
  const inner = (payload as { payload?: Record<string, any> } | null)?.payload;
  const auth = inner?.authorization ?? inner?.permit2Authorization;
  const from = auth?.from;
  const nonce = auth?.nonce;
  return typeof from === "string" && typeof nonce === "string" &&
    /^0x[0-9a-fA-F]{40}$/.test(from) && /^(?:0x[0-9a-fA-F]{1,64}|\d{1,78})$/.test(nonce)
    ? `x402:${from.toLowerCase()}:${nonce.toLowerCase()}`
    : null;
}

function headerSource(req: Request): string | null {
  const raw = req.get("PAYMENT-SIGNATURE")?.trim() || req.get("X-Payment")?.trim();
  if (!raw) return null;
  try {
    return paymentSource(JSON.parse(Buffer.from(raw, "base64").toString("utf8")));
  } catch {
    return null;
  }
}

const recoveryHash = (req: Request) => {
  const key = req.get("Idempotency-Key");
  return key && /^[\x21-\x7E]{16,128}$/.test(key) ? createHash("sha256").update(key).digest("hex") : null;
};

export function registerX402SessionRoutes(
  app: Express,
  issuerKey: KeyObject,
  env: Record<string, string | undefined> = process.env,
  options: { store?: UniversalPassStore } = {},
): void {
  const store = () => options.store ?? universalPassStore();
  const body = (pass: PassRecord, tier: string) => ({
    ok: true,
    tier,
    pass: universalPassToken(pass.passId, env.SESSION_SECRET!),
    balance_micro_usd: pass.remainingMicroUsd,
    expires_at: pass.expiresAt.toISOString(),
    usage: PASS_USAGE,
  });
  const payments = Object.fromEntries(TIERS.map((tier) => [
    tier,
    createPrepaidSessionPaymentMiddleware(tier, async (payload) => {
      const source = paymentSource(payload);
      if (source) await store().activate(source);
    }, env, issuerKey),
  ])) as Record<Tier, RequestHandler>;

  const router = express.Router();
  router.use(createHttpRateLimitMiddleware(
    createSlidingWindowRateLimiter({ limit: 30, windowMs: 60_000 }),
    undefined,
    { limit: 30, windowMs: 60_000 },
    "session-mint",
  ));
  router.use(express.json({ limit: 1024, strict: true }));
  router.post("/mint", async (req, res, next): Promise<void> => {
    res.set("Cache-Control", "no-store");
    const input = req.body as Record<string, unknown> | undefined;
    const tier = input?.tier;
    if (!input || Object.keys(input).length !== 1 || !TIERS.includes(tier as Tier)) {
      res.status(400).json({ ok: false, error: 'Send exactly { "tier": "starter_5" } or { "tier": "whale_50" }' });
      return;
    }
    if (!env.SESSION_SECRET) {
      res.status(503).json({ ok: false, error: "universal_pass_unavailable" });
      return;
    }
    res.locals.tier = tier;
    try {
      const source = headerSource(req);
      const existing = source ? await store().findBySource(source) : null;
      if (existing) {
        if (existing.active && existing.tier === tier && existing.recoveryHash &&
            existing.recoveryHash === recoveryHash(req)) {
          res.set("Idempotency-Replayed", "true").json(body(existing, existing.tier));
          return;
        }
        res.status(409).json({
          ok: false,
          error: existing.active ? "session_payment_already_used" : "session_settlement_pending",
        });
        return;
      }
    } catch (error) {
      req.log?.error({ errName: (error as Error).name }, "Universal pass ledger unavailable");
      res.status(503).json({ ok: false, error: "universal_pass_ledger_unavailable" });
      return;
    }
    payments[tier as Tier](req, res, next);
  }, async (req, res): Promise<void> => {
    const tier = res.locals.tier as Tier;
    const source = headerSource(req);
    if (!source) {
      res.status(400).json({ ok: false, error: "Unsupported payment authorization" });
      return;
    }
    try {
      const pass = await store().issue({ sourceKey: source, tier, pending: true, recoveryHash: recoveryHash(req) });
      if (!pass.created) {
        res.status(409).json({ ok: false, error: "session_payment_already_used" });
        return;
      }
      // A definitive settlement refusal (402) removes the unused row; an
      // uncertain one (502) keeps it for reconciliation.
      res.once("finish", () => {
        if (res.statusCode === 402)
          void store().discardPending(source).catch(() => undefined);
      });
      res.json({ ...body(pass, tier), balance_micro_usd: PASS_TIERS[tier] });
    } catch (error) {
      req.log?.error({ errName: (error as Error).name }, "Universal pass ledger unavailable");
      res.status(503).json({ ok: false, error: "universal_pass_ledger_unavailable" });
    }
  });
  app.use("/api/v1/sessions/x402", router);
}
