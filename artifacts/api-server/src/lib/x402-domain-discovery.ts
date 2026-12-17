// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { x402Version } from "@x402/core";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import {
  contextGuardPaymentRoutes,
  guardPaymentRoutes,
  mandateWitnessPaymentRoutes,
  parseGuardPaymentConfig,
  pqcAttestPaymentRoutes,
  preflightSealPaymentRoutes,
  stratumDriftQueryPaymentRoutes,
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
    ...Object.entries(preflightSealPaymentRoutes(config, env)).map(([route, value]) =>
      ({ route, value, prefix: "/api/v1/guard/preflight" })),
    ...Object.entries(mandateWitnessPaymentRoutes(config, env)).map(([route, value]) =>
      ({ route, value, prefix: "/api/v1/witness/mandate" })),
    ...Object.entries(stratumDriftQueryPaymentRoutes(config, env)).map(([route, value]) =>
      ({ route, value, prefix: "/api/v1/stratum/drift" })),
  ] : [];
  const scheme = new ExactEvmScheme();
  const resources = await Promise.all(routes.map(async ({ route, value, prefix }) => {
    const [method, path] = route.split(" ");
    const { asset, amount } = await scheme.parsePrice(value.accepts.price, value.accepts.network);
    const bazaar = value.extensions.bazaar as {
      info: {
        input: { type?: string; method?: string; bodyType?: string; body: unknown };
        output?: { type?: string; example?: Record<string, unknown> };
      };
      schema?: {
        $schema?: string;
        properties?: {
          input?: { properties?: { body?: { required?: string[]; properties?: Record<string, unknown> } } };
        };
      };
    };
    const bodySchema = bazaar.schema?.properties?.input?.properties?.body;
    const compactBodyProps = Object.fromEntries(
      Object.entries(bodySchema?.properties ?? {}).map(([key, prop]) => {
        const p = prop as Record<string, unknown>;
        return [key, { type: p.type ?? "object" }];
      }),
    );
    return {
      url: canonicalUrl(prefix + path), method,
      description: value.description,
      accepts: [{
        scheme: value.accepts.scheme, payTo: value.accepts.payTo,
        network: value.accepts.network, asset, amount,
      }],
      example: bazaar.info.input.body,
      extensions: {
        bazaar: {
          info: {
            input: {
              type: bazaar.info.input.type ?? "http",
              method: bazaar.info.input.method ?? method,
              bodyType: bazaar.info.input.bodyType ?? "json",
              body: bazaar.info.input.body,
            },
            output: {
              type: bazaar.info.output?.type ?? "json",
              example: { ok: true },
            },
          },
          schema: {
            $schema: "https://json-schema.org/draft/2020-12/schema",
            type: "object",
            properties: {
              input: {
                type: "object",
                properties: {
                  type: { type: "string", const: "http" },
                  method: { type: "string", enum: ["POST"] },
                  bodyType: { type: "string", enum: ["json"] },
                  body: {
                    type: "object",
                    required: bodySchema?.required ?? [],
                    properties: compactBodyProps,
                  },
                },
                required: ["type", "method", "bodyType", "body"],
              },
              output: {
                type: "object",
                properties: {
                  type: { type: "string", const: "json" },
                  example: { type: "object" },
                },
                required: ["type"],
              },
            },
            required: ["input"],
          },
        },
      },
    };
  }));
  return {
    x402Version,
    provider: { name: "Bitcoin Stratigraphy", url: CANONICAL_ORIGIN },
    paymentStatus: config.enabled ? "configured" : "disabled",
    resources,
    enterprise_settlement_rails: {
      aws_billing_x402: {
        quote_url: canonicalUrl("/api/v1/billing/aws-x402/quote"),
        jwks_uri: canonicalUrl("/.well-known/jwks.json"),
        currency: "USD",
      },
      circle_batched_usdc: {
        quote_url: canonicalUrl("/api/v1/settlement/circle-batch/quote"),
        status_url: canonicalUrl("/api/v1/settlement/circle-batch/status"),
        network: "eip155:8453",
      },
    },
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
