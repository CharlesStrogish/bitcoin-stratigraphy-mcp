// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { Express } from "express";
import { parseGuardPaymentConfig } from "../lib/x402-guard";

export const PAYCHECK_DISCOVERY_PATH = "/.well-known/paycheck.json" as const;

const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

/**
 * Resolve Lumiere PayCheck wallet list dynamically from the exact x402
 * single source of truth used by HTTP 402 quotes. Fails closed (returns null)
 * when no valid 20-byte 0x EVM address is configured.
 */
export function resolvePaycheckDocument(
  env: Record<string, string | undefined> = process.env,
): { payTo: string[] } | null {
  try {
    const trimmed = env.X402_PAY_TO?.trim();
    if (!trimmed) return null;
    const config = parseGuardPaymentConfig({ ...env, X402_PAY_TO: trimmed });
    if (!config.enabled || !EVM_ADDRESS_RE.test(config.payTo)) return null;
    const seen = new Set<string>();
    const payTo: string[] = [];
    for (const candidate of [config.payTo.trim()]) {
      const normalized = candidate.toLowerCase();
      if (EVM_ADDRESS_RE.test(candidate) && !seen.has(normalized)) {
        seen.add(normalized);
        payTo.push(candidate);
      }
    }
    return payTo.length > 0 ? { payTo } : null;
  } catch {
    return null;
  }
}

export function registerPaycheckDiscoveryRoutes(
  app: Express,
  env: Record<string, string | undefined> = process.env,
): void {
  app.get(PAYCHECK_DISCOVERY_PATH, (_req, res) => {
    res.set({
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    });
    res.removeHeader("Access-Control-Allow-Credentials");
    const doc = resolvePaycheckDocument(env);
    if (!doc) {
      res.set("Cache-Control", "no-store");
      res.status(503).json({ error: "PAYCHECK_UNAVAILABLE" });
      return;
    }
    res.set("Cache-Control", "public, max-age=300");
    res.status(200).send(JSON.stringify(doc));
  });
}
