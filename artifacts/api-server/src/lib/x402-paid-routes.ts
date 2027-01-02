// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.

import type { IncomingHttpHeaders } from "node:http";
import { presentedPass } from "./universal-pass";

/** The seven paid x402 V2 routes. Wire-layer behaviour is scoped to this list. */
export const PAID_X402_ROUTES: readonly string[] = [
  "/api/v1/guard/context/verify",
  "/api/v1/guard/manifest/pin",
  "/api/v1/guard/manifest/verify",
  "/api/v1/guard/pqc/attest",
  "/api/v1/guard/preflight/seal",
  "/api/v1/witness/mandate/seal",
  "/api/v1/stratum/drift/query",
];

const paid = new Set(PAID_X402_ROUTES);

/** Request headers that carry a payment on any of the three rails. */
const PAYMENT_HEADERS = [
  "payment-signature",
  "x-payment",
  "x-aws-billing-x402-token",
  "x-circle-batch-voucher",
];

export function hasPaymentHeader(
  headers: Record<string, unknown>,
): boolean {
  return PAYMENT_HEADERS.some((name) => Boolean(headers[name])) ||
    Boolean(presentedPass({ headers: headers as IncomingHttpHeaders }));
}

/** Mirrors Express matching: case-insensitive, optional trailing slash. */
export function isPaidX402Path(pathOrUrl: string): boolean {
  const pathname = pathOrUrl.split("?", 1)[0]!.toLowerCase();
  return paid.has(pathname.replace(/\/$/, ""));
}
