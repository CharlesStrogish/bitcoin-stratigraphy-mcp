// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
} from "node:crypto";
import { AGENT_YIELD_COVENANT } from "./agent-yield-invariant";
import { issuerKeyId } from "./article12-signature";
import { gatewayTelemetry } from "./gateway-telemetry";
import { jcs } from "./jcs";
import { canonicalUrl } from "./public-site";

export const AWS_BILLING_X402_RAIL = "AWS_BILLING_X402" as const;
export const AWS_BILLING_X402_QUOTE_PATH = "/api/v1/billing/aws-x402/quote" as const;
export const AWS_BILLING_X402_HEADER = "x-aws-billing-x402-token" as const;
export const AWS_BILLING_X402_QUOTE_TTL_MS = 15 * 60 * 1000;
export const AWS_BILLING_X402_MAX_QUANTITY = 100_000;

export const CANONICAL_GUARD_MICRO_USD: Readonly<Record<string, number>> = Object.freeze({
  "/api/v1/guard/context/verify": 5000,
  "/api/v1/guard/manifest/pin": 5000,
  "/api/v1/guard/manifest/verify": 5000,
  "/api/v1/guard/pqc/attest": 15000,
  "/api/v1/guard/preflight/seal": 18000,
  "/api/v1/witness/mandate/seal": 15000,
  "/api/v1/stratum/drift/query": 5000,
});

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

export class AwsBillingQuoteInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AwsBillingQuoteInputError";
  }
}

/** Format an exact integer micro-USD amount (1e-6 USD) as a decimal string with zero float drift. */
export function formatMicroUsd(microUsd: number | bigint): string {
  const n = typeof microUsd === "bigint" ? microUsd : BigInt(Math.trunc(microUsd));
  if (n < 0n) throw new RangeError("microUsd must be non-negative");
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  const padded = frac.length < 3 ? frac.padEnd(3, "0") : frac;
  return `${whole.toString()}.${padded}`;
}

export interface AwsBillingX402QuotePayload {
  quote_id: string;
  rail: typeof AWS_BILLING_X402_RAIL;
  route: string;
  quantity: number;
  unit_price_usd: string;
  total_price_usd: string;
  total_micro_usd: number;
  currency: "USD";
  yield_floor_bps: number;
  issued_at: string;
  expires_at: string;
  jwks_uri: string;
  settlement_mode: "active" | "quote_only_fail_closed";
  account_ref_sha256?: string;
}

export interface SignedAwsBillingX402Quote {
  ok: true;
  quote: AwsBillingX402QuotePayload;
  signature: {
    alg: "EdDSA";
    kid: string;
    canonicalization: "RFC8785";
    payload_sha256: string;
    sig_base64url: string;
  };
  jws_compact: string;
}

export function isAwsBillingSettlementActive(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.AWS_BILLING_X402_HMAC_SECRET?.trim());
}

export function buildSignedAwsBillingQuote(
  input: unknown,
  issuerKey: KeyObject,
  env: Record<string, string | undefined> = process.env,
  nowMs: number = Date.now(),
): SignedAwsBillingX402Quote {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new AwsBillingQuoteInputError("Request body must be a JSON object");
  }
  const body = input as Record<string, unknown>;
  const route = typeof body.route === "string" ? body.route.trim() : "";
  const unitMicroUsd = CANONICAL_GUARD_MICRO_USD[route];
  if (unitMicroUsd === undefined) {
    throw new AwsBillingQuoteInputError(
      "route must be one of the four canonical paid guard paths",
    );
  }

  let quantity = 1;
  if (body.quantity !== undefined) {
    if (
      typeof body.quantity !== "number" ||
      !Number.isInteger(body.quantity) ||
      body.quantity < 1 ||
      body.quantity > AWS_BILLING_X402_MAX_QUANTITY
    ) {
      throw new AwsBillingQuoteInputError(
        `quantity must be an integer between 1 and ${AWS_BILLING_X402_MAX_QUANTITY}`,
      );
    }
    quantity = body.quantity;
  }

  let accountRefSha256: string | undefined;
  if (body.account_ref_sha256 !== undefined) {
    if (
      typeof body.account_ref_sha256 !== "string" ||
      !SHA256_HEX_RE.test(body.account_ref_sha256)
    ) {
      throw new AwsBillingQuoteInputError(
        "account_ref_sha256 must be a 64-character hex SHA-256 hash",
      );
    }
    accountRefSha256 = body.account_ref_sha256.toLowerCase();
  }

  const totalMicroUsd = unitMicroUsd * quantity;
  const quote: AwsBillingX402QuotePayload = {
    quote_id: `awsx402_${randomBytes(16).toString("hex")}`,
    rail: AWS_BILLING_X402_RAIL,
    route,
    quantity,
    unit_price_usd: formatMicroUsd(unitMicroUsd),
    total_price_usd: formatMicroUsd(totalMicroUsd),
    total_micro_usd: totalMicroUsd,
    currency: "USD",
    yield_floor_bps: AGENT_YIELD_COVENANT.min_yield_bps,
    issued_at: new Date(nowMs).toISOString(),
    expires_at: new Date(nowMs + AWS_BILLING_X402_QUOTE_TTL_MS).toISOString(),
    jwks_uri: canonicalUrl("/.well-known/jwks.json"),
    settlement_mode: isAwsBillingSettlementActive(env)
      ? "active"
      : "quote_only_fail_closed",
    ...(accountRefSha256 ? { account_ref_sha256: accountRefSha256 } : {}),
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
    ok: true,
    quote,
    signature: {
      alg: "EdDSA",
      kid,
      canonicalization: "RFC8785",
      payload_sha256: payloadSha256,
      sig_base64url: sigBase64Url,
    },
    jws_compact: `${headerB64}.${payloadB64}.${sigBase64Url}`,
  };
}

export function computeAwsBillingEntitlementHmac(
  jwsCompact: string,
  secret: string,
): string {
  return createHmac("sha256", secret).update(jwsCompact, "utf8").digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export type AwsBillingVerificationResult =
  | {
      settled: true;
      paymentResponseHeader: string;
      quote: AwsBillingX402QuotePayload;
    }
  | {
      settled: false;
      status: 402;
      error:
        | "aws_billing_x402_invalid_quote"
        | "aws_billing_x402_not_provisioned"
        | "aws_billing_x402_invalid_entitlement";
    };

function parseAwsTokenPayload(rawHeader: string): {
  jwsCompact: string;
  entitlementHmac?: string;
} | null {
  const trimmed = rawHeader.trim();
  if (!trimmed) return null;
  if (trimmed.split(".").length === 3 && !trimmed.startsWith("{")) {
    return { jwsCompact: trimmed };
  }
  const tryParseJson = (text: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  const obj =
    tryParseJson(trimmed) ??
    tryParseJson(Buffer.from(trimmed, "base64").toString("utf8")) ??
    tryParseJson(Buffer.from(trimmed, "base64url").toString("utf8"));
  if (!obj) return null;
  const jwsCompact =
    typeof obj.jws_compact === "string"
      ? obj.jws_compact.trim()
      : typeof obj.quote_jws === "string"
        ? obj.quote_jws.trim()
        : "";
  if (!jwsCompact) return null;
  const entitlementHmac =
    typeof obj.entitlement_hmac === "string"
      ? obj.entitlement_hmac.trim().toLowerCase()
      : typeof obj.entitlement_proof === "string"
        ? obj.entitlement_proof.trim().toLowerCase()
        : undefined;
  return { jwsCompact, entitlementHmac };
}

export function detectAwsBillingPaymentHeader(
  headers: Record<string, string | string[] | undefined>,
): string | null {
  const direct = headers[AWS_BILLING_X402_HEADER];
  if (typeof direct === "string" && direct.trim().length > 0) {
    return direct.trim();
  }
  const paymentSig = headers["payment-signature"];
  if (typeof paymentSig === "string" && paymentSig.trim().length > 0) {
    try {
      const decoded = JSON.parse(
        Buffer.from(paymentSig.trim(), "base64").toString("utf8"),
      ) as Record<string, unknown>;
      if (decoded && typeof decoded === "object" && decoded.rail === AWS_BILLING_X402_RAIL) {
        return paymentSig.trim();
      }
    } catch {
      // Not a base64 JSON AWS_BILLING_X402 envelope; fall through to standard x402.
    }
  }
  return null;
}

export function verifyAwsBillingX402Request(options: {
  rawHeader: string;
  routePath: string;
  issuerKey?: KeyObject;
  env?: Record<string, string | undefined>;
  nowMs?: number;
}): AwsBillingVerificationResult {
  const { rawHeader, routePath, issuerKey, env = process.env, nowMs = Date.now() } = options;
  gatewayTelemetry.recordAwsBillingAttempt(routePath);

  if (!issuerKey || issuerKey.type !== "private" || issuerKey.asymmetricKeyType !== "ed25519") {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_quote" };
  }

  const parsed = parseAwsTokenPayload(rawHeader);
  if (!parsed) {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_quote" };
  }

  const parts = parsed.jwsCompact.split(".");
  if (parts.length !== 3) {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_quote" };
  }
  const [headerB64, payloadB64, sigB64] = parts;

  let header: Record<string, unknown>;
  let quote: AwsBillingX402QuotePayload;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    quote = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    ) as AwsBillingX402QuotePayload;
  } catch {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_quote" };
  }

  const expectedKid = issuerKeyId(issuerKey);
  if (header.alg !== "EdDSA" || header.kid !== expectedKid) {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_quote" };
  }

  const publicKey = createPublicKey(issuerKey);
  const sigValid = verify(
    null,
    Buffer.from(`${headerB64}.${payloadB64}`, "ascii"),
    publicKey,
    Buffer.from(sigB64, "base64url"),
  );
  if (!sigValid) {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_quote" };
  }

  const expectedUnit = CANONICAL_GUARD_MICRO_USD[routePath];
  const expiresMs = Date.parse(quote.expires_at);
  if (
    expectedUnit === undefined ||
    quote.rail !== AWS_BILLING_X402_RAIL ||
    quote.route !== routePath ||
    quote.currency !== "USD" ||
    quote.yield_floor_bps !== AGENT_YIELD_COVENANT.min_yield_bps ||
    !Number.isInteger(quote.quantity) ||
    quote.quantity < 1 ||
    quote.total_micro_usd !== expectedUnit * quote.quantity ||
    !Number.isFinite(expiresMs) ||
    expiresMs <= nowMs
  ) {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_quote" };
  }

  const secret = env.AWS_BILLING_X402_HMAC_SECRET?.trim();
  if (!secret) {
    return { settled: false, status: 402, error: "aws_billing_x402_not_provisioned" };
  }

  if (!parsed.entitlementHmac || !SHA256_HEX_RE.test(parsed.entitlementHmac)) {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_entitlement" };
  }

  const expectedHmac = computeAwsBillingEntitlementHmac(parsed.jwsCompact, secret);
  if (!safeEqualHex(parsed.entitlementHmac.toLowerCase(), expectedHmac)) {
    return { settled: false, status: 402, error: "aws_billing_x402_invalid_entitlement" };
  }

  const settlementEnvelope = {
    success: true,
    rail: AWS_BILLING_X402_RAIL,
    quote_id: quote.quote_id,
    route: quote.route,
    quantity: quote.quantity,
    total_micro_usd: quote.total_micro_usd,
    total_price_usd: quote.total_price_usd,
    currency: "USD",
    yield_floor_bps: quote.yield_floor_bps,
    settled_at: new Date(nowMs).toISOString(),
  };

  return {
    settled: true,
    quote,
    paymentResponseHeader: Buffer.from(
      JSON.stringify(settlementEnvelope),
      "utf8",
    ).toString("base64"),
  };
}
