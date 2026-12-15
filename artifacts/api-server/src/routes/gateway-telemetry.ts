// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { Express } from "express";
import { gatewayTelemetry } from "../lib/gateway-telemetry";

export const GATEWAY_TELEMETRY_PATH = "/api/v1/telemetry/gateway" as const;

/**
 * Read-only aggregate operational telemetry for the guard and discovery surface.
 * Strictly zero-PII and zero-custody: counters and process boot timestamp only.
 */
export function registerGatewayTelemetryRoute(app: Express): void {
  app.get(GATEWAY_TELEMETRY_PATH, (_req, res): void => {
    res.set({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    });
    res.removeHeader("Access-Control-Allow-Credentials");
    res.status(200).json(gatewayTelemetry.snapshot());
  });
}
