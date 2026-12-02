// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { KeyObject } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Express } from "express";
import { buildAgentSkillsManifest } from "../lib/agent-skills-manifest";
import { dailyGroundingPaymentRail } from "./daily-grounding-beacon";
import type { BeaconPaymentRail } from "../lib/daily-grounding-beacon";
import {
  createHttpRateLimitMiddleware,
  createSlidingWindowRateLimiter,
} from "../middleware/rateLimiter";

// Source execution and dev builds read the same file Vite serves. A production
// bundle publishes its own explicit copy; both public endpoints use this reader.
const skillUrl = new URL(
  new URL(import.meta.url).pathname.endsWith(".ts")
    ? "../../../bitcoin-stratigraphy-dashboard/public/SKILL.md"
    : process.env.NODE_ENV === "production"
      ? "./public/SKILL.md"
      : "../../bitcoin-stratigraphy-dashboard/public/SKILL.md",
  import.meta.url,
);
export const readAgentSkillFile = () => readFile(skillUrl);
const cacheControl = "public, max-age=300, stale-while-revalidate=600";

export function registerAgentSkillsRoutes(
  app: Express,
  issuerKey: KeyObject,
  options: {
    now?: () => number;
    readSkill?: () => Promise<Buffer>;
    paymentRail?: () => BeaconPaymentRail;
  } = {},
): void {
  const now = options.now ?? Date.now;
  const readSkill = options.readSkill ?? readAgentSkillFile;
  const paymentRail = options.paymentRail ?? dailyGroundingPaymentRail;
  const limit = { limit: 120, windowMs: 60_000 };
  const limiter = createHttpRateLimitMiddleware(
    createSlidingWindowRateLimiter({ ...limit, now }),
    undefined,
    limit,
    "agent-skills",
  );
  for (const path of ["/SKILL.md", "/.well-known/agent-skills.json"]) {
    app.get(path, limiter, async (_req, res): Promise<void> => {
      try {
        const bytes = await readSkill();
        res.set({
          "Cache-Control": cacheControl,
          "X-Content-Type-Options": "nosniff",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Expose-Headers":
            "X-Stratigraphy-Issuer-Kid, Retry-After",
        });
        if (path === "/SKILL.md") {
          res.set("Content-Type", "text/markdown; charset=utf-8");
          res.status(200).send(bytes);
          return;
        }
        const manifest = buildAgentSkillsManifest(issuerKey, {
          now: now(),
          rawSkillText: bytes,
          x402: paymentRail(),
        });
        res.set({
          "Content-Type": "application/json; charset=utf-8",
          "X-Stratigraphy-Issuer-Kid": manifest.issuer_kid,
        });
        res.status(200).json(manifest);
      } catch (error) {
        // Do not echo paths, configuration, file content or signing failures.
        const missing =
          path === "/SKILL.md" &&
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT";
        res.set("Cache-Control", "no-store");
        res
          .status(missing ? 404 : 503)
          .json({ error: "Agent skill publication unavailable" });
      }
    });
    app.all(path, (_req, res) => {
      res.set({ Allow: "GET, HEAD", "Cache-Control": "no-store" });
      res.status(405).end();
    });
  }
}
