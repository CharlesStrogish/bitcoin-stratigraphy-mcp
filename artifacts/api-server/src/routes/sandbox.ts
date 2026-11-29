// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { KeyObject } from "node:crypto";
import express, { type Express, type ErrorRequestHandler } from "express";
import {
  MintSandboxNotaryReceiptBody,
  MintSandboxNotaryReceiptResponse,
} from "@workspace/api-zod";
import { clientKey } from "../lib/client-address";
import {
  mintSandboxReceipt,
  SANDBOX_UPGRADE_PATHS,
} from "../lib/sandbox-notary";

/** A separate exact-path HTTP demo, never a payment or MCP authorization hook. */
export function registerSandboxRoutes(
  app: Express,
  key: KeyObject,
  clock: () => number = Date.now,
) {
  const windows = new Map<string, { count: number; end: number }>();
  const duration = 15 * 60 * 1000;
  const route = express.Router();
  route.use((_req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Expose-Headers": "Retry-After",
      "X-Content-Type-Options": "nosniff",
    });
    res.removeHeader("Access-Control-Allow-Credentials");
    next();
  });
  route.options("/", (_req, res) => {
    res.status(204).end();
  });
  route.post(
    "/",
    (req, res, next) => {
      const now = clock();
      const ip = clientKey(req);
      let entry = windows.get(ip);
      if (!entry || entry.end <= now) {
        for (const [address, value] of windows)
          if (value.end <= now) windows.delete(address);
        if (windows.size >= 20_000) {
          res.set("Retry-After", "900");
          res
            .status(429)
            .json({
              error:
                "Sandbox capacity reached. Use L402 or the $500 Scanner Pack.",
              ...SANDBOX_UPGRADE_PATHS,
            });
          return;
        }
        entry = { count: 0, end: now + duration };
        windows.set(ip, entry);
      }
      if (entry.count >= 10) {
        res.set(
          "Retry-After",
          String(Math.max(1, Math.ceil((entry.end - now) / 1000))),
        );
        res
          .status(429)
          .json({
            error:
              "10 sandbox attempts per 15 minutes. Upgrade to L402 or the $500 Scanner Pack.",
            ...SANDBOX_UPGRADE_PATHS,
          });
        return;
      }
      entry.count++;
      next();
    },
    express.json({ limit: "16kb", strict: true }),
    (req, res) => {
      if (
        typeof req.body?.payload === "string" &&
        Buffer.byteLength(req.body.payload, "utf8") > 2048
      ) {
        res
          .status(413)
          .json({
            error: "Payload exceeds 2,048 UTF-8 bytes",
            ...SANDBOX_UPGRADE_PATHS,
          });
        return;
      }
      const parsed = MintSandboxNotaryReceiptBody.safeParse(req.body);
      if (!parsed.success || !parsed.data.payload.trim()) {
        res
          .status(400)
          .json({
            error:
              "Expected a non-empty payload of at most 2,048 UTF-8 bytes and an optional label of at most 80 characters.",
          });
        return;
      }
      res
        .status(200)
        .json(
          MintSandboxNotaryReceiptResponse.parse(
            mintSandboxReceipt(
              parsed.data.payload,
              parsed.data.label,
              key,
              new Date(clock()),
            ),
          ),
        );
    },
  );
  const malformed: ErrorRequestHandler = (error, _req, res, next) => {
    if (
      error?.type === "entity.too.large" ||
      error?.type === "entity.parse.failed"
    ) {
      res
        .status(error.type === "entity.too.large" ? 413 : 400)
        .json({ error: "Invalid or oversized sandbox JSON body." });
      return;
    }
    next(error);
  };
  route.use(malformed);
  // Early, exact-path mount avoids generic telemetry, database identity and paid
  // middleware entirely. Sibling API routes and all MCP tools are untouched.
  app.use("/api/v1/sandbox/notarize", route);
}
