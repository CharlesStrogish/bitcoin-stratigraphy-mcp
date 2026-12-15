// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { Express } from "express";
import { contextGuardExample } from "../lib/context-guard-discovery";
import { gatewayTelemetry } from "../lib/gateway-telemetry";
import { pqcAttestDiscoveryInput } from "../lib/pqc-guard-discovery";
import { canonicalUrl } from "../lib/public-site";
import {
  contextGuardPaymentRoutes,
  guardPaymentRoutes,
  parseGuardPaymentConfig,
  pqcAttestPaymentRoutes,
} from "../lib/x402-guard";
import { guardDiscoveryInputs } from "../lib/x402-guard-discovery";

export const PAYCHECK_DISCOVERY_PATH = "/.well-known/paycheck.json" as const;

const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export interface PaycheckTestRequest {
  method: "POST";
  headers: { "Content-Type": "application/json" };
  body: Record<string, unknown>;
}

export interface PaycheckEndpointEntry {
  url: string;
  method: "POST";
  price: string;
  network: "eip155:8453" | "eip155:84532";
  asset: "USDC";
  payTo: string;
  testRequest: PaycheckTestRequest;
}

export interface PaycheckDocument {
  payTo: string[];
  endpoints: PaycheckEndpointEntry[];
  requests: Record<string, PaycheckTestRequest>;
}

/**
 * Resolve Lumiere PayCheck wallet list and verified Base x402 testRequest
 * payloads dynamically from the exact x402 single source of truth used by
 * HTTP 402 quotes. Fails closed (returns null) when no valid 20-byte 0x EVM
 * address is configured.
 */
export function resolvePaycheckDocument(
  env: Record<string, string | undefined> = process.env,
): PaycheckDocument | null {
  try {
    const trimmed = env.X402_PAY_TO?.trim();
    if (!trimmed) return null;
    const normalizedEnv = { ...env, X402_PAY_TO: trimmed };
    const config = parseGuardPaymentConfig(normalizedEnv);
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
    if (payTo.length === 0) return null;

    const contextRoute = contextGuardPaymentRoutes(config, normalizedEnv)["POST /verify"];
    const manifestRoutes = guardPaymentRoutes(config);
    const pqcRoute = pqcAttestPaymentRoutes(config, normalizedEnv)["POST /attest"];

    const endpoints: PaycheckEndpointEntry[] = [
      {
        url: canonicalUrl("/api/v1/guard/context/verify"),
        method: "POST",
        price: contextRoute.accepts.price,
        network: config.network,
        asset: "USDC",
        payTo: payTo[0]!,
        testRequest: {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: contextGuardExample,
        },
      },
      {
        url: canonicalUrl("/api/v1/guard/manifest/pin"),
        method: "POST",
        price: manifestRoutes["POST /pin"]!.accepts.price,
        network: config.network,
        asset: "USDC",
        payTo: payTo[0]!,
        testRequest: {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: guardDiscoveryInputs.pin,
        },
      },
      {
        url: canonicalUrl("/api/v1/guard/manifest/verify"),
        method: "POST",
        price: manifestRoutes["POST /verify"]!.accepts.price,
        network: config.network,
        asset: "USDC",
        payTo: payTo[0]!,
        testRequest: {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: guardDiscoveryInputs.verify,
        },
      },
      {
        url: canonicalUrl("/api/v1/guard/pqc/attest"),
        method: "POST",
        price: pqcRoute.accepts.price,
        network: config.network,
        asset: "USDC",
        payTo: payTo[0]!,
        testRequest: {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: pqcAttestDiscoveryInput,
        },
      },
    ];

    const requests: Record<string, PaycheckTestRequest> = {
      "/api/v1/guard/context/verify": {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: contextGuardExample,
      },
      "/api/v1/guard/manifest/pin": {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: guardDiscoveryInputs.pin,
      },
      "/api/v1/guard/manifest/verify": {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: guardDiscoveryInputs.verify,
      },
      "/api/v1/guard/pqc/attest": {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: pqcAttestDiscoveryInput,
      },
    };

    return { payTo, endpoints, requests };
  } catch {
    return null;
  }
}

export function registerPaycheckDiscoveryRoutes(
  app: Express,
  env: Record<string, string | undefined> = process.env,
): void {
  app.get(PAYCHECK_DISCOVERY_PATH, (_req, res) => {
    res.once("finish", () => {
      gatewayTelemetry.recordResponseStatus(PAYCHECK_DISCOVERY_PATH, res.statusCode);
    });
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
