// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { KeyObject } from "node:crypto";
import type { Express } from "express";
import { buildYieldCovenant } from "../lib/yield-covenant";

/** Read-only and signed once at boot; no fallback identity or unsigned response. */
export function registerYieldCovenantRoute(app: Express, key: KeyObject): void {
  const body = JSON.stringify(buildYieldCovenant(key));
  app.get("/.well-known/covenant.json", (_req, res) => {
    res
      .set({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      })
      .status(200)
      .send(body);
  });
}
