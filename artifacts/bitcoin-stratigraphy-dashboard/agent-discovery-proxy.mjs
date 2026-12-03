import { JSON_DISCOVERY_PATHS } from "./agent-discovery-headers.mjs";

// A narrow, server-only proxy; no caller-supplied destinations or credentials.
// Shared artifact routing normally reaches the API directly. This also protects
// standalone frontend/dev/preview servers from falling through to SPA HTML.
export function agentDiscoveryProxy({ upstream = "http://127.0.0.1:5000" } = {}) {
  return async (req, res, next) => {
    const pathname = req.url?.split("?")[0];
    if (!JSON_DISCOVERY_PATHS.includes(pathname)) return next();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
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
        if (!/^application\/json\b/i.test(response.headers.get("content-type") ?? "") ||
            Buffer.byteLength(body) > 64 * 1024)
          throw new Error("Invalid discovery document");
        JSON.parse(body);
      }
      res.setHeader("Cache-Control", response.headers.get("cache-control") ?? "public, max-age=3600");
      if (response.headers.has("etag")) res.setHeader("ETag", response.headers.get("etag"));
      res.statusCode = response.status;
      res.end(req.method === "HEAD" ? "" : body);
    } catch {
      res.statusCode = 503;
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ error: "DISCOVERY_UNAVAILABLE" }));
    }
  };
}
