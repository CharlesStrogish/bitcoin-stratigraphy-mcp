// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { Express } from "express";
import { gatewayTelemetry } from "../lib/gateway-telemetry";
import { buildX402DomainDiscovery, X402_DISCOVERY_PATHS } from "../lib/x402-domain-discovery";

export function registerX402DiscoveryRoutes(
  app: Express, env: Record<string, string | undefined> = process.env,
): void {
  // Snapshot at boot, just like the payment middleware. Never publish credentials.
  const document = buildX402DomainDiscovery(env).then((value) => {
    const body = JSON.stringify(value);
    if (Buffer.byteLength(body) >= 16 * 1024)
      throw new Error("x402 discovery exceeds the public size limit");
    return body;
  });
  // A misconfiguration must never become an unhandled rejection or an HTML fallback.
  void document.catch(() => {});
  app.get([...X402_DISCOVERY_PATHS], async (_req, res) => {
    res.once("finish", () => {
      gatewayTelemetry.recordResponseStatus("/.well-known/x402.json", res.statusCode);
    });
    res.set({
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    });
    res.removeHeader("Access-Control-Allow-Credentials");
    try {
      res.status(200).send(await document);
    } catch {
      res.set("Cache-Control", "no-store");
      res.status(503).json({ error: "DISCOVERY_UNAVAILABLE" });
    }
  });
}
