import type { Express, RequestHandler } from "express";
import { LIMITATION_OF_LIABILITY } from "./liability-notice";
import { CANONICAL_ORIGIN } from "../lib/public-site";
import { isSep2127DiscoveryPath } from "../lib/sep2127-discovery";
import { isA2aDiscoveryPath } from "../lib/a2a-agent-card";
import { isPaidX402Path } from "../lib/x402-paid-routes";

export const PUBLIC_ALLOWED_ORIGINS: readonly string[] = [
  CANONICAL_ORIGIN,
  "https://www.bitcoinstratigraphy.com",
];

export const EXPLICIT_GATEWAY_ALLOW_HEADERS = [
  "Content-Type",
  "PAYMENT-SIGNATURE",
  "X-PAYMENT",
  "Idempotency-Key",
  "X-AWS-Billing-X402-Token",
  "X-Circle-Batch-Voucher",
  "Authorization",
].join(", ");

// The gateway list plus the offline-receipt header; paid x402 routes only.
export const PAID_ROUTE_ALLOW_HEADERS = `${EXPLICIT_GATEWAY_ALLOW_HEADERS}, X-BS-Receipt, X-BS-Pass`;

function usesExplicitGatewayAllowHeaders(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  if (lower === "/.well-known/mcp/server-card.json") return false;
  return (
    lower.startsWith("/api/v1/guard/") ||
    lower.startsWith("/api/v1/witness/") ||
    lower.startsWith("/api/v1/stratum/") ||
    lower.startsWith("/api/v1/billing/") ||
    lower.startsWith("/api/v1/settlement/") ||
    lower.startsWith("/schemas/") ||
    lower.startsWith("/.well-known/")
  );
}

/**
 * Public API CORS is token-based, not cross-origin cookie authentication.
 * Baseline security headers ride along; routes may tighten them further.
 */
export function registerPublicCors(
  app: Express,
  publicRateLimit?: RequestHandler,
): void {
  app.use((req, res, next) => {
    const origin = req.get("Origin");
    res.vary("Origin");
    res.set({
      "X-Limitation-Of-Liability": LIMITATION_OF_LIABILITY,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Access-Control-Allow-Origin":
        origin && PUBLIC_ALLOWED_ORIGINS.includes(origin) ? origin : "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": usesExplicitGatewayAllowHeaders(req.path)
        ? EXPLICIT_GATEWAY_ALLOW_HEADERS
        : "*",
      "Access-Control-Expose-Headers": [
        "*",
        "WWW-Authenticate",
        "X-Genesis-Grant",
        "X-Limitation-Of-Liability",
        "X-L402-Receipt",
        "X-L402-Licensing-Compliance",
        "X-Commercial-Exemption-Status",
        "X-Commercial-Exemption-Token",
        "X-Commercial-Exemption-Expires",
        "X-Stratigraphy-Records",
        "X-Stratigraphy-First-Day",
        "X-Stratigraphy-Last-Day",
        "X-L402-Cost-Sats",
        "X-L402-Minimum-Cost-Sats",
        "X-L402-Subscription-Tiers",
        "PAYMENT-REQUIRED",
        "PAYMENT-RESPONSE",
        "X-PAYMENT-RESPONSE",
        "Idempotency-Key",
        "Idempotency-Replayed",
      ].join(", "),
    });
    // Apply only to the new static discovery documents, including preflights.
    // Legacy discovery headers and non-discovery CORS remain byte-for-byte.
    if (isSep2127DiscoveryPath(req.path) || isA2aDiscoveryPath(req.path)) {
      res.set({
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Expose-Headers": `${res.getHeader("Access-Control-Expose-Headers")}, ETag`,
      });
    }
    // Paid x402 routes are header-authorized, so any browser agent may call.
    if (isPaidX402Path(req.path)) {
      res.set({
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
        "Access-Control-Allow-Headers": PAID_ROUTE_ALLOW_HEADERS,
        "Access-Control-Expose-Headers": `${res.getHeader("Access-Control-Expose-Headers")}, RateLimit-Policy, RateLimit, X-BS-Pass-Remaining-Micro-USD, X-BS-Pass-Expires-At`,
      });
    }
    if (req.path === "/api/v1/sessions/x402/mint") {
      res.set({
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, PAYMENT-SIGNATURE, X-PAYMENT, Idempotency-Key",
      });
    }
    // A wildcard origin cannot be combined with credentialed browser CORS.
    res.removeHeader("Access-Control-Allow-Credentials");
    next();
  });

  // Set CORS on 429s too, and count public preflights before terminating them.
  if (publicRateLimit) app.use(publicRateLimit);

  const preflight: RequestHandler = (req, res) => {
    res.vary("Access-Control-Request-Headers");
    if (isPaidX402Path(req.path)) {
      res.status(204).end();
      return;
    }
    if (usesExplicitGatewayAllowHeaders(req.path)) {
      res.set("Access-Control-Allow-Headers", EXPLICIT_GATEWAY_ALLOW_HEADERS);
      res.status(200).end();
      return;
    }
    const headers = req.get("Access-Control-Request-Headers") ?? "";
    if (
      headers
        .split(",")
        .some((header) => header.trim().toLowerCase() === "authorization")
    ) {
      // Authorization is a Fetch non-wildcard request-header name, even when
      // credentials are omitted. Other requested headers remain covered by *.
      res.set("Access-Control-Allow-Headers", "*, Authorization");
    }
    res.status(200).end();
  };

  // Terminate these probes before JSON parsing, RPC or payment middleware.
  app.options(["/mcp", "/.well-known/mcp/server-card.json"], preflight);
  // Express 5 requires a regex rather than "*" for the catch-all path.
  app.options(/.*/, preflight);
}
