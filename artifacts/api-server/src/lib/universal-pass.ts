// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
/**
 * Universal Prepaid Pass: one signed bearer token over an integer micro-USD
 * balance. The token only names the pass; PostgreSQL is the sole authority on
 * balance, expiry and revocation, so debits cannot be replayed or double-spent.
 * Tokens are derived from the pass id and never stored or logged by this module.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";

export const PASS_PREFIX = "bsup_";
export const PASS_TTL_DAYS = 365;
export const PASS_TIERS = Object.freeze({
  enterprise_500: 500_000_000,
  starter_5: 5_000_000,
  whale_50: 50_000_000,
});
export type PassTier = keyof typeof PASS_TIERS;
/** Fixed per-scan debit: the published 100-scan, $450 pack rate. */
export const SCANNER_PASS_MICRO_USD = 4_500_000;
export const PASS_HEADER = "X-BS-Pass";
export const PASS_REMAINING_HEADER = "X-BS-Pass-Remaining-Micro-USD";
export const PASS_EXPIRES_HEADER = "X-BS-Pass-Expires-At";
export const PASS_USAGE =
  "Send Authorization: Bearer <pass> or X-BS-Pass: <pass> on paid MCP tools/call, the 7 paid REST guard routes and POST /api/scanner.";

export type PassRecord = {
  passId: string;
  tier: PassTier;
  remainingMicroUsd: number;
  expiresAt: Date;
  active: boolean;
  revoked: boolean;
  recoveryHash: string | null;
};

export interface UniversalPassStore {
  /** Idempotent on sourceKey: a repeat returns the first pass, created=false. */
  issue(input: {
    sourceKey: string;
    tier: PassTier;
    pending?: boolean;
    recoveryHash?: string | null;
  }): Promise<PassRecord & { created: boolean }>;
  findBySource(sourceKey: string): Promise<PassRecord | null>;
  activate(sourceKey: string): Promise<void>;
  discardPending(sourceKey: string): Promise<void>;
  debit(passId: string, cost: number): Promise<{ remaining: number; expiresAt: Date } | null>;
  get(passId: string): Promise<PassRecord | null>;
  refund(passId: string, cost: number): Promise<void>;
  revoke(passId: string): Promise<void>;
}

type Queryable = {
  query(text: string, values?: unknown[]): Promise<{ rows: any[] }>;
};

/** Additive and idempotent: safe to run on every boot, in every environment. */
export const UNIVERSAL_PASS_DDL = `CREATE TABLE IF NOT EXISTS universal_prepaid_passes (
  pass_id text PRIMARY KEY,
  source_key text NOT NULL UNIQUE,
  tier text NOT NULL,
  initial_micro_usd bigint NOT NULL CHECK (initial_micro_usd > 0),
  remaining_micro_usd bigint NOT NULL CHECK (remaining_micro_usd >= 0),
  recovery_hash text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  activated_at timestamptz,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
)`;

const record = (row: any): PassRecord => ({
  passId: row.pass_id,
  tier: row.tier,
  remainingMicroUsd: Number(row.remaining_micro_usd),
  expiresAt: new Date(row.expires_at),
  active: row.activated_at !== null,
  revoked: row.revoked_at !== null,
  recoveryHash: row.recovery_hash,
});

export function createPostgresUniversalPassStore(
  database: () => Promise<Queryable> = async () => (await import("@workspace/db")).pool as unknown as Queryable,
): UniversalPassStore {
  let ready: Promise<Queryable> | undefined;
  const db = () =>
    (ready ??= database()
      .then(async (pool) => {
        try {
          await pool.query(UNIVERSAL_PASS_DDL);
        } catch (error) {
          // Concurrent first boots can race IF NOT EXISTS on the type catalog.
          if (!["23505", "42P07"].includes((error as { code?: string }).code ?? "")) throw error;
        }
        return pool;
      })
      .catch((error: unknown) => {
        ready = undefined;
        throw error;
      }));
  const one = async (text: string, values: unknown[]) => (await (await db()).query(text, values)).rows[0];
  const findBySource = async (sourceKey: string) => {
    const row = await one("SELECT * FROM universal_prepaid_passes WHERE source_key=$1", [sourceKey]);
    return row ? record(row) : null;
  };
  return {
    async issue({ sourceKey, tier, pending = false, recoveryHash = null }) {
      const row = await one(
        `INSERT INTO universal_prepaid_passes
           (pass_id, source_key, tier, initial_micro_usd, remaining_micro_usd, recovery_hash, activated_at, expires_at)
         VALUES ($1,$2,$3,$4,$4,$5, CASE WHEN $6 THEN NULL ELSE NOW() END, NOW() + make_interval(days => $7))
         ON CONFLICT (source_key) DO NOTHING RETURNING *`,
        [randomBytes(16).toString("hex"), sourceKey, tier, PASS_TIERS[tier], recoveryHash, pending, PASS_TTL_DAYS],
      );
      if (row) return { ...record(row), created: true };
      return { ...(await findBySource(sourceKey))!, created: false };
    },
    findBySource,
    async activate(sourceKey) {
      await one(
        "UPDATE universal_prepaid_passes SET activated_at=NOW() WHERE source_key=$1 AND activated_at IS NULL",
        [sourceKey],
      );
    },
    async discardPending(sourceKey) {
      await one("DELETE FROM universal_prepaid_passes WHERE source_key=$1 AND activated_at IS NULL", [sourceKey]);
    },
    async debit(passId, cost) {
      if (!Number.isSafeInteger(cost) || cost <= 0) throw new RangeError("Invalid pass debit");
      const row = await one(
        `UPDATE universal_prepaid_passes SET remaining_micro_usd = remaining_micro_usd - $2
         WHERE pass_id=$1 AND activated_at IS NOT NULL AND revoked_at IS NULL
           AND expires_at > NOW() AND remaining_micro_usd >= $2
         RETURNING remaining_micro_usd, expires_at`,
        [passId, cost],
      );
      return row ? { remaining: Number(row.remaining_micro_usd), expiresAt: new Date(row.expires_at) } : null;
    },
    async get(passId) {
      const row = await one("SELECT * FROM universal_prepaid_passes WHERE pass_id=$1", [passId]);
      return row ? record(row) : null;
    },
    async refund(passId, cost) {
      await one(
        `UPDATE universal_prepaid_passes
         SET remaining_micro_usd = LEAST(initial_micro_usd, remaining_micro_usd + $2) WHERE pass_id=$1`,
        [passId, cost],
      );
    },
    async revoke(passId) {
      await one("UPDATE universal_prepaid_passes SET revoked_at=NOW() WHERE pass_id=$1 AND revoked_at IS NULL", [passId]);
    },
  };
}

let activeStore: UniversalPassStore | undefined;
export function universalPassStore(): UniversalPassStore {
  return (activeStore ??= createPostgresUniversalPassStore());
}
/** Composition/test seam. */
export function setUniversalPassStore(store: UniversalPassStore | undefined): void {
  activeStore = store;
}

const mac = (passId: string, secret: string) =>
  createHmac("sha256", secret).update(`bitcoin-stratigraphy/universal-pass/v1\n${passId}`).digest("base64url");

export function universalPassToken(passId: string, secret: string): string {
  return `${PASS_PREFIX}${passId}.${mac(passId, secret)}`;
}

/** Signature check only. Balance, expiry and revocation are decided by the debit. */
export function verifyPassToken(token: string | undefined, secret: string | undefined): string | null {
  const match = /^bsup_([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(token ?? "");
  if (!match || !secret) return null;
  const expected = Buffer.from(mac(match[1]!, secret));
  const given = Buffer.from(match[2]!);
  return expected.length === given.length && timingSafeEqual(expected, given) ? match[1]! : null;
}

/** X-BS-Pass, or a Bearer value carrying the pass prefix. Other schemes are untouched. */
export function presentedPass(req: Pick<Request, "headers">): string | undefined {
  const header = req.headers["x-bs-pass"];
  if (typeof header === "string" && header.trim()) return header.trim();
  const bearer = /^Bearer\s+(bsup_\S+)$/i.exec(req.headers.authorization?.trim() ?? "");
  return bearer?.[1];
}

const refuse = (res: Response, status: number, error: string): false => {
  res.setHeader("Cache-Control", "no-store");
  res.status(status).json({ ok: false, error });
  return false;
};

/**
 * Atomically debit before the protected handler runs. A response of 400 or
 * above returns the debit, matching x402's no-settlement-on-error rule.
 * Returns false after writing the refusal.
 */
export async function chargeUniversalPass(
  req: Request,
  res: Response,
  costMicroUsd: number,
  options: { store?: UniversalPassStore; secret?: string } = {},
): Promise<false | { passId: string; tier: PassTier }> {
  const secret = options.secret ?? process.env.SESSION_SECRET;
  if (!secret) return refuse(res, 503, "universal_pass_unavailable");
  const passId = verifyPassToken(presentedPass(req), secret);
  if (!passId) return refuse(res, 402, "universal_pass_invalid");
  const store = options.store ?? universalPassStore();
  let debit: { remaining: number; expiresAt: Date } | null;
  let pass: PassRecord | null;
  try {
    debit = await store.debit(passId, costMicroUsd);
    pass = await store.get(passId);
  } catch (error) {
    req.log?.error({ errName: (error as Error).name }, "Universal pass ledger unavailable");
    return refuse(res, 503, "universal_pass_ledger_unavailable");
  }
  if (!debit || !pass) {
    return refuse(
      res,
      402,
      !pass || !pass.active
        ? "universal_pass_invalid"
        : pass.revoked
          ? "universal_pass_revoked"
          : pass.expiresAt.getTime() <= Date.now()
            ? "universal_pass_expired"
            : "universal_pass_insufficient_balance",
    );
  }
  const remaining = debit.remaining;
  res.setHeader(PASS_REMAINING_HEADER, String(remaining));
  res.setHeader(PASS_EXPIRES_HEADER, debit.expiresAt.toISOString());
  res.setHeader("Cache-Control", "no-store");
  const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => Response;
  let refunded = false;
  res.writeHead = ((...args: unknown[]) => {
    const status = typeof args[0] === "number" ? args[0] : res.statusCode;
    if (status >= 400 && !refunded) {
      refunded = true;
      res.setHeader(PASS_REMAINING_HEADER, String(remaining + costMicroUsd));
      void store.refund(passId, costMicroUsd).catch((error: unknown) =>
        req.log?.error({ errName: (error as Error).name, passId }, "Universal pass refund failed"),
      );
    }
    return writeHead(...args);
  }) as typeof res.writeHead;
  return { passId, tier: pass.tier };
}

/** Exact integer micro-USD from a "$0.015" route price. */
export function microUsdFromPrice(price: string): number {
  const match = /^\$(\d{1,12})(?:\.(\d{1,6}))?$/.exec(price);
  if (!match) throw new RangeError("Invalid USD price");
  return Number(match[1]) * 1_000_000 + Number((match[2] ?? "").padEnd(6, "0"));
}

/** Sats priced at spot, computed in whole cents and rounded up to a micro-dollar. */
export function microUsdFromSats(sats: number, btcUsd: number): number {
  const micro = Math.ceil((sats * Math.round(btcUsd * 100)) / 10_000);
  if (!Number.isSafeInteger(micro) || micro <= 0) throw new RangeError("Invalid spot conversion");
  return micro;
}

export const prepaidSessionsDiscovery = (mintUrl: string) => ({
  mint: mintUrl,
  method: "POST",
  payment: "x402 V2 exact, USDC on Base (eip155:8453)",
  tiers: { starter_5: "$5.00", whale_50: "$50.00" },
  validDays: PASS_TTL_DAYS,
  use: "Authorization: Bearer <pass> or X-BS-Pass",
});
