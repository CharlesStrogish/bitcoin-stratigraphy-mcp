// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createHash } from "node:crypto";
import type { Express, RequestHandler } from "express";
import {
  buildOfficialRegistryServerJson,
  parseMcpRegistryAuthPublicKey,
} from "../lib/mcp-registry-manifest";

const publicCors: RequestHandler = (_req, res, next) => {
  res.set({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Expose-Headers": "ETag",
  });
  res.removeHeader("Access-Control-Allow-Credentials");
  next();
};

/**
 * Only these new registry paths terminate before legacy-host redirects.
 * Explicit /api aliases mirror apiRootAliases without changing old routing.
 * No signing identity, wallet, database or secret dependency is loaded here.
 */
export function registerMcpRegistryRoutes(
  app: Express,
  readPublicKey: () => string | undefined = () =>
    process.env.MCP_REGISTRY_AUTH_PUBLIC_KEY,
): void {
  const manifestPaths = ["/server.json", "/api/server.json"];
  const authPaths = [
    "/.well-known/mcp-registry-auth",
    "/api/.well-known/mcp-registry-auth",
  ];
  app.options([...manifestPaths, ...authPaths], publicCors, (_req, res) => {
    res.status(200).end();
  });
  const body = `${JSON.stringify(buildOfficialRegistryServerJson(), null, 2)}\n`;
  const etag = `"${createHash("sha256").update(body).digest("hex")}"`;
  // Express GET also handles HEAD, including conditional HEAD requests.
  app.get(manifestPaths, publicCors, (req, res) => {
    res.set({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      ETag: etag,
    });
    if (
      req
        .get("If-None-Match")
        ?.split(",")
        .some((entry) => [etag, `W/${etag}`, "*"].includes(entry.trim()))
    ) {
      res.status(304).end();
      return;
    }
    res.status(200).send(body);
  });
  app.get(authPaths, publicCors, (_req, res) => {
    const proof = parseMcpRegistryAuthPublicKey(readPublicKey());
    res.set({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
    // end() avoids automatic ETags or conditional 304s on a no-store proof.
    res
      .status(proof ? 200 : 404)
      .end(proof ?? "MCP registry HTTP auth not configured\n");
  });
}
