// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { KeyObject } from "node:crypto";
import type { Express } from "express";
import { gatewayTelemetry } from "../lib/gateway-telemetry";
import {
  buildCovenantRulesDocument,
  buildYieldCovenant,
} from "../lib/yield-covenant";

export const COVENANT_RULES_PATH = "/.well-known/covenant-rules.json" as const;

/** Read-only and signed once at boot; no fallback identity or unsigned response. */
export function registerYieldCovenantRoute(app: Express, key: KeyObject): void {
  const body = JSON.stringify(buildYieldCovenant(key));
  const rulesBody = JSON.stringify(buildCovenantRulesDocument(key));
  app.get("/.well-known/covenant.json", (_req, res) => {
    res.once("finish", () => {
      gatewayTelemetry.recordResponseStatus("/.well-known/covenant.json", res.statusCode);
    });
    res
      .set({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      })
      .status(200)
      .send(body);
  });
  app.get(COVENANT_RULES_PATH, (_req, res) => {
    res.once("finish", () => {
      gatewayTelemetry.recordResponseStatus(COVENANT_RULES_PATH, res.statusCode);
    });
    res.removeHeader("Access-Control-Allow-Credentials");
    res
      .set({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      })
      .status(200)
      .send(rulesBody);
  });
}
