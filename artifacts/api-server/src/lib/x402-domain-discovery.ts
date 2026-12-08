// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { x402Version } from "@x402/core";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import {
  contextGuardPaymentRoutes,
  guardPaymentRoutes,
  parseGuardPaymentConfig,
  pqcAttestPaymentRoutes,
} from "./x402-guard";
import { CANONICAL_ORIGIN, canonicalUrl } from "./public-site";

export const X402_DISCOVERY_PATHS = [
  "/.well-known/x402", "/.well-known/x402.json",
] as const;

/** Resolve public terms locally with the same SDK as live challenges; no facilitator I/O. */
export async function buildX402DomainDiscovery(
  env: Record<string, string | undefined> = process.env,
) {
  const config = parseGuardPaymentConfig(env);
  const routes = config.enabled ? [
    ...Object.entries(contextGuardPaymentRoutes(config, env)).map(([route, value]) =>
      ({ route, value, prefix: "/api/v1/guard/context" })),
    ...Object.entries(guardPaymentRoutes(config)).map(([route, value]) =>
      ({ route, value, prefix: "/api/v1/guard/manifest" })),
    ...Object.entries(pqcAttestPaymentRoutes(config, env)).map(([route, value]) =>
      ({ route, value, prefix: "/api/v1/guard/pqc" })),
  ] : [];
  const scheme = new ExactEvmScheme();
  const resources = await Promise.all(routes.map(async ({ route, value, prefix }) => {
    const [method, path] = route.split(" ");
    const { asset, amount } = await scheme.parsePrice(value.accepts.price, value.accepts.network);
    const bazaar = value.extensions.bazaar as {
      info: { input: { body: unknown } };
    };
    return {
      url: canonicalUrl(prefix + path), method,
      description: value.description,
      accepts: [{
        scheme: value.accepts.scheme, payTo: value.accepts.payTo,
        network: value.accepts.network, asset, amount,
      }],
      example: bazaar.info.input.body,
    };
  }));
  return {
    x402Version,
    provider: { name: "Bitcoin Stratigraphy", url: CANONICAL_ORIGIN },
    paymentStatus: config.enabled ? "configured" : "disabled",
    resources,
    links: {
      openapi: canonicalUrl("/openapi.json"), mcp: canonicalUrl("/mcp"),
      llms: canonicalUrl("/llms.txt"), llmsFull: canonicalUrl("/llms-full.txt"),
      jwks: canonicalUrl("/.well-known/jwks.json"),
      jwksPqc: canonicalUrl("/.well-known/jwks-pqc.json"),
      agentCard: canonicalUrl("/.well-known/agent-card.json"),
      grounding: canonicalUrl("/grounding"),
    },
  };
}
