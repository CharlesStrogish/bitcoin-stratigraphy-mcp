// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createHmac,
  randomBytes,
  sign,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";
import { AGENT_YIELD_COVENANT } from "./agent-yield-invariant";
import { issuerKeyId } from "./article12-signature";
import {
  CANONICAL_GUARD_MICRO_USD,
  formatMicroUsd,
} from "./aws-billing-x402";
import { gatewayTelemetry } from "./gateway-telemetry";
import { jcs } from "./jcs";
import { canonicalUrl } from "./public-site";

export const CIRCLE_BATCH_RAIL = "circle_batched_usdc" as const;
export const CIRCLE_BATCH_STATUS_PATH = "/api/v1/settlement/circle-batch/status" as const;
export const CIRCLE_BATCH_QUOTE_PATH = "/api/v1/settlement/circle-batch/quote" as const;
export const CIRCLE_BATCH_VOUCHER_HEADER = "x-circle-batch-voucher" as const;
export const BASE_MAINNET_NETWORK = "eip155:8453" as const;
export const BASE_MAINNET_USDC_ASSET = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as const;
export const DEFAULT_X402_PAY_TO = "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db" as const;
export const CIRCLE_BATCH_QUOTE_TTL_MS = 15 * 60 * 1000;
export const CIRCLE_BATCH_MAX_CALLS = 1_000_000;

const VOUCHER_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_VOUCHER_ENTRIES = 10_000;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

export class CircleBatchQuoteInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CircleBatchQuoteInputError";
  }
}

interface PendingVoucherEntry {
  voucherHash: string;
  voucherKey: string;
  route: string;
  amount: string;
  expiresAtMs: number;
}

class CircleBatchLedger {
  private readonly byKey = new Map<string, PendingVoucherEntry>();
  private readonly byHash = new Map<string, PendingVoucherEntry>();
  private settledBatchCount = 0;

  private prune(nowMs: number): void {
    for (const [key, entry] of this.byKey.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.byKey.delete(key);
        this.byHash.delete(entry.voucherHash);
      }
    }
    while (this.byKey.size >= MAX_VOUCHER_ENTRIES) {
      const oldestKey = this.byKey.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.byKey.get(oldestKey);
      this.byKey.delete(oldestKey);
      if (oldest) this.byHash.delete(oldest.voucherHash);
    }
  }

  checkConflict(
    voucherKey: string,
    voucherHash: string,
    route: string,
    amount: string,
    nowMs: number,
  ): boolean {
    this.prune(nowMs);
    const existingByKey = this.byKey.get(voucherKey);
    if (
      existingByKey &&
      (existingByKey.route !== route ||
        existingByKey.amount !== amount ||
        existingByKey.voucherHash !== voucherHash)
    ) {
      return true;
    }
    const existingByHash = this.byHash.get(voucherHash);
    if (
      existingByHash &&
      (existingByHash.route !== route || existingByHash.amount !== amount)
    ) {
      return true;
    }
    return false;
  }

  recordPending(
    voucherKey: string,
    voucherHash: string,
    route: string,
    amount: string,
    nowMs: number,
  ): void {
    this.prune(nowMs);
    if (this.byKey.has(voucherKey) || this.byHash.has(voucherHash)) {
      return;
    }
    const entry: PendingVoucherEntry = {
      voucherHash,
      voucherKey,
      route,
      amount,
      expiresAtMs: nowMs + VOUCHER_TTL_MS,
    };
    this.byKey.set(voucherKey, entry);
    this.byHash.set(voucherHash, entry);
  }

  pendingCount(nowMs = Date.now()): number {
    this.prune(nowMs);
    return this.byKey.size;
  }

  settledCount(): number {
    return this.settledBatchCount;
  }

  resetForTesting(): void {
    this.byKey.clear();
    this.byHash.clear();
    this.settledBatchCount = 0;
  }
}

const CIRCLE_LEDGER_SINGLETON_KEY = Symbol.for(
  "bitcoin-stratigraphy.circle-batch-ledger.v1",
);
const globalStore = globalThis as Record<symbol, CircleBatchLedger | undefined>;
export const circleBatchLedger: CircleBatchLedger =
  globalStore[CIRCLE_LEDGER_SINGLETON_KEY] ??
  (globalStore[CIRCLE_LEDGER_SINGLETON_KEY] = new CircleBatchLedger());

function resolveBatchThresholdUsdc(
  env: Record<string, string | undefined>,
): string {
  const raw = env.CIRCLE_BATCH_THRESHOLD_USDC?.trim();
  if (raw && /^\d+(?:\.\d{1,6})?$/.test(raw)) return raw;
  return "1.00";
}

function resolveBatchWindowSeconds(
  env: Record<string, string | undefined>,
): number {
  const raw = env.CIRCLE_BATCH_WINDOW_SECONDS?.trim();
  if (raw && /^\d+$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 60 && parsed <= 86_400) {
      return parsed;
    }
  }
  return 3600;
}

function resolvePayTo(env: Record<string, string | undefined>): string {
  const raw = env.X402_PAY_TO?.trim();
  if (raw && /^0x[a-fA-F0-9]{40}$/.test(raw)) return raw;
  return DEFAULT_X402_PAY_TO;
}

export function isCircleBatchSettlementEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.CIRCLE_BATCH_SETTLEMENT_SECRET?.trim());
}

export function buildCircleBatchStatus(
  env: Record<string, string | undefined> = process.env,
) {
  return {
    ok: true as const,
    rail: CIRCLE_BATCH_RAIL,
    network: BASE_MAINNET_NETWORK,
    asset: BASE_MAINNET_USDC_ASSET,
    payTo: resolvePayTo(env),
    batch_threshold_usdc: resolveBatchThresholdUsdc(env),
    batch_window_seconds: resolveBatchWindowSeconds(env),
    yield_floor_bps: AGENT_YIELD_COVENANT.min_yield_bps,
    live_settlement_enabled: isCircleBatchSettlementEnabled(env),
    pending_voucher_count: circleBatchLedger.pendingCount(),
    settled_batch_count: circleBatchLedger.settledCount(),
    pii_collected: false as const,
    payload_custody: false as const,
  };
}

export interface CircleBatchQuotePayload {
  quote_id: string;
  rail: typeof CIRCLE_BATCH_RAIL;
  route: string;
  unit_atomic_usdc: string;
  estimated_calls: number;
  estimated_total_atomic_usdc: string;
  estimated_total_usdc: string;
  network: typeof BASE_MAINNET_NETWORK;
  asset: typeof BASE_MAINNET_USDC_ASSET;
  payTo: string;
  batch_threshold_usdc: string;
  batch_window_seconds: number;
  yield_floor_bps: number;
  issued_at: string;
  expires_at: string;
  jwks_uri: string;
  live_settlement_enabled: boolean;
}

export function buildSignedCircleBatchQuote(
  input: unknown,
  issuerKey: KeyObject,
  env: Record<string, string | undefined> = process.env,
  nowMs: number = Date.now(),
) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new CircleBatchQuoteInputError("Request body must be a JSON object");
  }
  const body = input as Record<string, unknown>;
  const route = typeof body.route === "string" ? body.route.trim() : "";
  const unitAtomic = CANONICAL_GUARD_MICRO_USD[route];
  if (unitAtomic === undefined) {
    throw new CircleBatchQuoteInputError(
      "route must be one of the four canonical paid guard paths",
    );
  }

  let estimatedCalls = 100;
  if (body.estimated_calls !== undefined) {
    if (
      typeof body.estimated_calls !== "number" ||
      !Number.isInteger(body.estimated_calls) ||
      body.estimated_calls < 1 ||
      body.estimated_calls > CIRCLE_BATCH_MAX_CALLS
    ) {
      throw new CircleBatchQuoteInputError(
        `estimated_calls must be an integer between 1 and ${CIRCLE_BATCH_MAX_CALLS}`,
      );
    }
    estimatedCalls = body.estimated_calls;
  }

  const totalAtomic = BigInt(unitAtomic) * BigInt(estimatedCalls);
  const quote: CircleBatchQuotePayload = {
    quote_id: `cbatch_${randomBytes(16).toString("hex")}`,
    rail: CIRCLE_BATCH_RAIL,
    route,
    unit_atomic_usdc: String(unitAtomic),
    estimated_calls: estimatedCalls,
    estimated_total_atomic_usdc: totalAtomic.toString(),
    estimated_total_usdc: formatMicroUsd(totalAtomic),
    network: BASE_MAINNET_NETWORK,
    asset: BASE_MAINNET_USDC_ASSET,
    payTo: resolvePayTo(env),
    batch_threshold_usdc: resolveBatchThresholdUsdc(env),
    batch_window_seconds: resolveBatchWindowSeconds(env),
    yield_floor_bps: AGENT_YIELD_COVENANT.min_yield_bps,
    issued_at: new Date(nowMs).toISOString(),
    expires_at: new Date(nowMs + CIRCLE_BATCH_QUOTE_TTL_MS).toISOString(),
    jwks_uri: canonicalUrl("/.well-known/jwks.json"),
    live_settlement_enabled: isCircleBatchSettlementEnabled(env),
  };

  const kid = issuerKeyId(issuerKey);
  const protectedHeader = {
    alg: "EdDSA",
    typ: "JWT",
    kid,
    jku: canonicalUrl("/.well-known/jwks.json"),
  };
  const headerB64 = Buffer.from(jcs(protectedHeader), "utf8").toString("base64url");
  const canonicalPayload = jcs(quote);
  const payloadB64 = Buffer.from(canonicalPayload, "utf8").toString("base64url");
  const payloadSha256 = createHash("sha256")
    .update(canonicalPayload, "utf8")
    .digest("hex");
  const sigBase64Url = sign(
    null,
    Buffer.from(`${headerB64}.${payloadB64}`, "ascii"),
    issuerKey,
  ).toString("base64url");

  return {
    ok: true as const,
    quote,
    signature: {
      alg: "EdDSA" as const,
      kid,
      canonicalization: "RFC8785" as const,
      payload_sha256: payloadSha256,
      sig_base64url: sigBase64Url,
    },
    jws_compact: `${headerB64}.${payloadB64}.${sigBase64Url}`,
  };
}

export interface CircleBatchVoucher {
  scheme?: string;
  voucher_id: string;
  network: string;
  asset: string;
  payTo: string;
  amount: string;
  route?: string;
  expires_at: string;
  proof_hmac?: string;
}

export function computeCircleBatchVoucherHmac(
  voucher: Omit<CircleBatchVoucher, "proof_hmac">,
  secret: string,
): string {
  const { proof_hmac: _ignored, ...unsigned } = voucher as CircleBatchVoucher;
  return createHmac("sha256", secret)
    .update(jcs(unsigned), "utf8")
    .digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function detectCircleBatchVoucherHeader(
  headers: Record<string, string | string[] | undefined>,
): string | null {
  const direct = headers[CIRCLE_BATCH_VOUCHER_HEADER];
  if (typeof direct === "string" && direct.trim().length > 0) {
    return direct.trim();
  }
  const paymentSig = headers["payment-signature"];
  if (typeof paymentSig === "string" && paymentSig.trim().length > 0) {
    try {
      const decoded = JSON.parse(
        Buffer.from(paymentSig.trim(), "base64").toString("utf8"),
      ) as Record<string, unknown>;
      if (
        decoded &&
        typeof decoded === "object" &&
        (decoded.scheme === CIRCLE_BATCH_RAIL || decoded.rail === CIRCLE_BATCH_RAIL)
      ) {
        return paymentSig.trim();
      }
    } catch {
      // Not a base64 JSON circle_batched_usdc voucher; fall through to standard x402.
    }
  }
  return null;
}

function parseCircleVoucher(rawHeader: string): CircleBatchVoucher | null {
  const trimmed = rawHeader.trim();
  if (!trimmed) return null;
  const tryParse = (text: string): CircleBatchVoucher | null => {
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as CircleBatchVoucher)
        : null;
    } catch {
      return null;
    }
  };
  return (
    tryParse(trimmed) ??
    tryParse(Buffer.from(trimmed, "base64").toString("utf8")) ??
    tryParse(Buffer.from(trimmed, "base64url").toString("utf8"))
  );
}

export type CircleBatchVerificationResult =
  | {
      settled: true;
      voucherHash: string;
      paymentResponseHeader: string;
    }
  | {
      settled: false;
      status: 409;
      error: "circle_batch_voucher_conflict";
    }
  | {
      settled: false;
      status: 402;
      error:
        | "circle_batch_invalid_voucher"
        | "circle_batch_settlement_not_provisioned"
        | "circle_batch_invalid_proof";
    };

export function verifyCircleBatchVoucherRequest(options: {
  rawHeader: string;
  routePath: string;
  env?: Record<string, string | undefined>;
  nowMs?: number;
}): CircleBatchVerificationResult {
  const { rawHeader, routePath, env = process.env, nowMs = Date.now() } = options;
  gatewayTelemetry.recordCircleBatchAttempt(routePath);

  const voucher = parseCircleVoucher(rawHeader);
  const requiredAmount = CANONICAL_GUARD_MICRO_USD[routePath];
  if (!voucher || requiredAmount === undefined) {
    return { settled: false, status: 402, error: "circle_batch_invalid_voucher" };
  }

  const expectedPayTo = resolvePayTo(env).toLowerCase();
  const expiresMs = Date.parse(String(voucher.expires_at ?? ""));
  const amountStr = typeof voucher.amount === "string" ? voucher.amount.trim() : "";
  const validAmount = /^\d+$/.test(amountStr) && BigInt(amountStr) >= BigInt(requiredAmount);
  const voucherId = typeof voucher.voucher_id === "string" ? voucher.voucher_id.trim() : "";

  if (
    !voucherId ||
    voucher.network !== BASE_MAINNET_NETWORK ||
    typeof voucher.asset !== "string" ||
    voucher.asset.toLowerCase() !== BASE_MAINNET_USDC_ASSET.toLowerCase() ||
    typeof voucher.payTo !== "string" ||
    voucher.payTo.toLowerCase() !== expectedPayTo ||
    !validAmount ||
    (voucher.route !== undefined && voucher.route !== routePath) ||
    !Number.isFinite(expiresMs) ||
    expiresMs <= nowMs
  ) {
    return { settled: false, status: 402, error: "circle_batch_invalid_voucher" };
  }

  const { proof_hmac: proofHmac, ...unsignedVoucher } = voucher;
  const voucherHash = createHash("sha256")
    .update(jcs(unsignedVoucher), "utf8")
    .digest("hex");
  const voucherKey = createHash("sha256")
    .update(`circle_batch:${voucherId}`, "utf8")
    .digest("hex");

  // Zero-echo replay/conflict protection: conflicting route or amount on a seen voucher fails closed 409.
  if (circleBatchLedger.checkConflict(voucherKey, voucherHash, routePath, amountStr, nowMs)) {
    return { settled: false, status: 409, error: "circle_batch_voucher_conflict" };
  }

  const secret = env.CIRCLE_BATCH_SETTLEMENT_SECRET?.trim();
  if (!secret) {
    return {
      settled: false,
      status: 402,
      error: "circle_batch_settlement_not_provisioned",
    };
  }

  if (typeof proofHmac !== "string" || !SHA256_HEX_RE.test(proofHmac.trim())) {
    return { settled: false, status: 402, error: "circle_batch_invalid_proof" };
  }

  const expectedHmac = computeCircleBatchVoucherHmac(unsignedVoucher, secret);
  if (!safeEqualHex(proofHmac.trim().toLowerCase(), expectedHmac)) {
    return { settled: false, status: 402, error: "circle_batch_invalid_proof" };
  }

  circleBatchLedger.recordPending(voucherKey, voucherHash, routePath, amountStr, nowMs);

  const settlementEnvelope = {
    success: true,
    scheme: CIRCLE_BATCH_RAIL,
    rail: CIRCLE_BATCH_RAIL,
    network: BASE_MAINNET_NETWORK,
    asset: BASE_MAINNET_USDC_ASSET,
    payTo: resolvePayTo(env),
    route: routePath,
    amount: amountStr,
    voucher_hash: voucherHash,
    yield_floor_bps: AGENT_YIELD_COVENANT.min_yield_bps,
    settled_at: new Date(nowMs).toISOString(),
  };

  return {
    settled: true,
    voucherHash,
    paymentResponseHeader: Buffer.from(
      JSON.stringify(settlementEnvelope),
      "utf8",
    ).toString("base64"),
  };
}
