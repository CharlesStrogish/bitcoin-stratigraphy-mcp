import { JSON_DISCOVERY_PATHS, jsonDiscoveryType } from "./agent-discovery-headers.mjs";

const FORWARDED_API_REQUEST_HEADERS = [
  "accept",
  "authorization",
  "content-type",
  "idempotency-key",
  "if-none-match",
  "mcp-method",
  "mcp-name",
  "mcp-protocol-version",
  "origin",
  "payment-signature",
  "user-agent",
  "x-agent-id",
  "x-aws-billing-x402-token",
  "x-circle-batch-voucher",
  "x-nostr-authorization",
  "x-payment",
];

const FORWARDED_API_RESPONSE_HEADERS = [
  "access-control-allow-headers",
  "access-control-allow-methods",
  "access-control-allow-origin",
  "access-control-expose-headers",
  "cache-control",
  "content-type",
  "etag",
  "idempotency-key",
  "idempotency-replayed",
  "payment-required",
  "payment-response",
  "vary",
  "www-authenticate",
  "x-content-type-options",
  "x-limitation-of-liability",
  "x-payment-response",
];

// A narrow, server-only proxy; no caller-supplied destinations or credentials.
// Shared artifact routing normally reaches the API directly. This also protects
// standalone frontend/dev/preview servers from falling through to SPA HTML.
export function agentDiscoveryProxy({ upstream = "http://127.0.0.1:5000" } = {}) {
  return async (req, res, next) => {
    const pathname = req.url?.split("?")[0];
    if (!JSON_DISCOVERY_PATHS.includes(pathname)) return next();
    res.setHeader("Content-Type", jsonDiscoveryType(pathname));
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.removeHeader("Access-Control-Allow-Credentials");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      res.statusCode = 200;
      return res.end();
    }
    if (!["GET", "HEAD"].includes(req.method)) {
      res.statusCode = 405;
      res.setHeader("Allow", "GET, HEAD, OPTIONS");
      return res.end(JSON.stringify({ error: "METHOD_NOT_ALLOWED" }));
    }
    try {
      const headers = { Accept: "application/json" };
      if (req.headers["if-none-match"]) headers["If-None-Match"] = req.headers["if-none-match"];
      const response = await fetch(new URL(req.url, upstream), {
        headers, redirect: "manual", signal: AbortSignal.timeout(5_000),
      });
      if (response.status !== 200 && response.status !== 304)
        throw new Error("Discovery upstream did not return a direct document");
      const body = response.status === 304 ? "" : await response.text();
      if (response.status === 200) {
        if (!/^application\/(?:a2a\+)?json\b/i.test(response.headers.get("content-type") ?? "") ||
            Buffer.byteLength(body) > 64 * 1024)
          throw new Error("Invalid discovery document");
        JSON.parse(body);
      }
      res.setHeader("Cache-Control", response.headers.get("cache-control") ?? "public, max-age=3600");
      if (response.headers.has("etag")) res.setHeader("ETag", response.headers.get("etag"));
      if (response.headers.has("access-control-expose-headers")) {
        res.setHeader("Access-Control-Expose-Headers", response.headers.get("access-control-expose-headers"));
      }
      res.statusCode = response.status;
      res.end(req.method === "HEAD" ? "" : body);
    } catch {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ error: "DISCOVERY_UNAVAILABLE" }));
    }
  };
}

/**
 * Payment-aware API/MCP reverse proxy used when the frontend server explicitly
 * fronts api-server via `apiOrigin`. Preserves x402 V2/V1 payment headers,
 * Idempotency-Key, Authorization, and CORS headers untouched in both directions.
 */
export function apiPaymentProxy({ upstream } = {}) {
  return async (req, res, next) => {
    if (!upstream) return next();
    const pathname = req.url?.split("?")[0] ?? "";
    if (!/^\/(?:api|mcp)(?:\/|$)/.test(pathname)) return next();

    const headers = {};
    for (const name of FORWARDED_API_REQUEST_HEADERS) {
      const value = req.headers[name];
      if (typeof value === "string" && value.length > 0) {
        headers[name] = value;
      } else if (Array.isArray(value) && value.length > 0) {
        headers[name] = value.join(", ");
      }
    }

    let body;
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      }
      if (chunks.length > 0) body = Buffer.concat(chunks);
    }

    try {
      const response = await fetch(new URL(req.url, upstream), {
        method: req.method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
      for (const name of FORWARDED_API_RESPONSE_HEADERS) {
        const value = response.headers.get(name);
        if (value !== null) res.setHeader(name, value);
      }
      for (const [name, value] of response.headers.entries()) {
        if (name.toLowerCase().startsWith("x-stratigraphy-")) {
          res.setHeader(name, value);
        }
      }
      const responseBuffer = Buffer.from(await response.arrayBuffer());
      res.statusCode = response.status;
      res.end(req.method === "HEAD" ? "" : responseBuffer);
    } catch {
      res.statusCode = 502;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ error: "API_UPSTREAM_UNAVAILABLE" }));
    }
  };
}
