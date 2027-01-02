// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  x402HTTPResourceServer,
  x402ResourceServer,
  type RoutesConfig,
} from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { logger } from "./logger";

type Network = `${string}:${string}`;

export type CachedQuote = Record<string, unknown> & {
  resource: Record<string, unknown>;
};

/**
 * Builds each route's unpaid challenge once, at middleware creation, with the
 * same SDK that serves live traffic and a local supported-kinds answer, so no
 * facilitator is contacted. Route terms come from the environment read at
 * creation: a configuration change means a new middleware and a new cache.
 * Returns undefined until ready (or on failure); callers then use the SDK path.
 */
export function createQuoteCache(
  routes: Record<string, unknown>,
  network: Network,
): (method: string, path: string) => CachedQuote | undefined {
  const quotes = new Map<string, CachedQuote>();
  const server = new x402ResourceServer({
    getSupported: async () => ({
      kinds: [{ x402Version: 2, scheme: "exact", network }],
      extensions: [],
      signers: {},
    }),
    verify: async () => {
      throw new Error("The quote builder cannot verify payments");
    },
    settle: async () => {
      throw new Error("The quote builder cannot settle payments");
    },
  })
    .register(network, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension);
  const http = new x402HTTPResourceServer(server, routes as RoutesConfig);

  void (async () => {
    await http.initialize();
    for (const key of Object.keys(routes)) {
      const [method, path] = key.split(" ") as [string, string];
      const result = await http.processHTTPRequest({
        method,
        path,
        adapter: {
          getHeader: () => undefined,
          getMethod: () => method,
          getPath: () => path,
          getUrl: () => path,
          getAcceptHeader: () => "application/json",
          getUserAgent: () => "",
        },
      });
      if (result.type !== "payment-error") continue;
      const header = result.response.headers["PAYMENT-REQUIRED"];
      if (!header) continue;
      quotes.set(
        key,
        JSON.parse(Buffer.from(header, "base64").toString("utf8")) as CachedQuote,
      );
    }
  })().catch((error: unknown) => {
    logger.warn(
      { errName: error instanceof Error ? error.name : typeof error },
      "x402 quote precompute failed; serving quotes through the SDK",
    );
  });

  return (method, path) => quotes.get(`${method} ${path}`);
}
