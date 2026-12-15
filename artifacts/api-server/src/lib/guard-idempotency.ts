// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import { gatewayTelemetry } from "./gateway-telemetry";
import { canonicalGuardJson } from "./rug-pull-guard";

const IDEMPOTENCY_KEY_RE = /^[\x21-\x7E]{8,128}$/;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 2048;

export interface IdempotencyCacheEntry {
  fingerprint: string;
  status: 200;
  body: string;
  contentType: string;
  verdictHeaderName?: string;
  verdictHeaderValue?: string;
  createdAt: number;
}

export interface IdempotencyOptions {
  ttlMs?: number;
  maxEntries?: number;
  verdictHeaderName?: string;
}

/**
 * Zero-echo deterministic fingerprint: SHA-256(METHOD:routePath:canonicalBody).
 * Never stores raw request bodies in memory.
 */
export function computeIdempotencyFingerprint(
  method: string,
  routePath: string,
  body: unknown,
): string {
  let serialized: string;
  try {
    serialized = canonicalGuardJson(body ?? null);
  } catch {
    serialized = JSON.stringify(body ?? null) ?? "null";
  }
  return createHash("sha256")
    .update(`${method.toUpperCase()}:${routePath}:${serialized}`, "utf8")
    .digest("hex");
}

export class BoundedIdempotencyStore {
  private readonly entries = new Map<string, IdempotencyCacheEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = DEFAULT_TTL_MS, maxEntries = DEFAULT_MAX_ENTRIES) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  get(cacheKey: string, now = Date.now()): IdempotencyCacheEntry | undefined {
    const entry = this.entries.get(cacheKey);
    if (!entry) return undefined;
    if (now - entry.createdAt >= this.ttlMs) {
      this.entries.delete(cacheKey);
      return undefined;
    }
    // Refresh recency for LRU eviction
    this.entries.delete(cacheKey);
    this.entries.set(cacheKey, entry);
    return entry;
  }

  set(cacheKey: string, entry: IdempotencyCacheEntry, now = Date.now()): void {
    if (this.entries.has(cacheKey)) {
      this.entries.delete(cacheKey);
    } else if (this.entries.size >= this.maxEntries) {
      // Evict expired entries first, then oldest (LRU) entry
      for (const [k, existing] of this.entries.entries()) {
        if (now - existing.createdAt >= this.ttlMs) {
          this.entries.delete(k);
        }
      }
      while (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey === undefined) break;
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(cacheKey, entry);
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * Enterprise Idempotency-Key middleware for paid guard POST routes.
 * Mount AFTER express.json() and BEFORE x402 payment middleware so:
 * - Malformed keys fail closed with HTTP 400 before settlement.
 * - Exact replays short-circuit with HTTP 200 + Idempotency-Replayed: true before settlement.
 * - Payload mismatches on an existing key fail closed with HTTP 409 before settlement.
 * - Only settled HTTP 200 responses are cached (never unpaid 402s, 4xx, or 5xx).
 */
export function createGuardIdempotencyMiddleware(
  routePath: string,
  options: IdempotencyOptions = {},
): RequestHandler {
  const store = new BoundedIdempotencyStore(
    options.ttlMs ?? DEFAULT_TTL_MS,
    options.maxEntries ?? DEFAULT_MAX_ENTRIES,
  );
  const verdictHeaderName = options.verdictHeaderName;

  return (req, res, next) => {
    const rawKey = req.get("Idempotency-Key");
    if (rawKey === undefined) {
      next();
      return;
    }
    const key = rawKey.trim();
    if (!IDEMPOTENCY_KEY_RE.test(key) || key !== rawKey) {
      res.status(400).json({
        ok: false,
        error: "invalid_idempotency_key",
        message: "Idempotency-Key must be 8-128 printable ASCII characters without whitespace.",
      });
      return;
    }

    const fingerprint = computeIdempotencyFingerprint(req.method, routePath, req.body);
    const cacheKey = `${routePath}:${key}`;
    const existing = store.get(cacheKey);

    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        gatewayTelemetry.recordIdempotencyConflict(routePath);
        res.status(409).json({
          ok: false,
          error: "idempotency_key_conflict",
          message: "Idempotency-Key was already used with a different request payload.",
        });
        return;
      }
      gatewayTelemetry.recordIdempotencyReplay(routePath);
      res.set("Idempotency-Key", key);
      res.set("Idempotency-Replayed", "true");
      if (existing.verdictHeaderName && existing.verdictHeaderValue) {
        res.set(existing.verdictHeaderName, existing.verdictHeaderValue);
      }
      res.status(200).type(existing.contentType).send(existing.body);
      return;
    }

    // Intercept the final response stream outside x402 paymentMiddleware so
    // buffered-and-rejected settlements (which flush as 402) are never cached.
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, encodingOrCb?: unknown, cb?: unknown) => {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(
          Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(
                String(chunk),
                typeof encodingOrCb === "string"
                  ? (encodingOrCb as BufferEncoding)
                  : "utf8",
              ),
        );
      }
      return (origWrite as (...args: unknown[]) => boolean)(
        chunk,
        encodingOrCb,
        cb,
      );
    }) as typeof res.write;

    res.end = ((chunk?: unknown, encodingOrCb?: unknown, cb?: unknown) => {
      if (
        chunk !== undefined &&
        chunk !== null &&
        typeof chunk !== "function"
      ) {
        chunks.push(
          Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(
                String(chunk),
                typeof encodingOrCb === "string"
                  ? (encodingOrCb as BufferEncoding)
                  : "utf8",
              ),
        );
      }
      if (res.statusCode === 200) {
        if (!res.headersSent) {
          res.setHeader("Idempotency-Key", key);
        }
        const body = Buffer.concat(chunks).toString("utf8");
        if (body.length > 0) {
          const contentType = String(
            res.getHeader("content-type") ?? "application/json; charset=utf-8",
          );
          const verdictVal = verdictHeaderName
            ? res.getHeader(verdictHeaderName)
            : undefined;
          store.set(cacheKey, {
            fingerprint,
            status: 200,
            body,
            contentType,
            ...(verdictHeaderName && typeof verdictVal === "string"
              ? {
                  verdictHeaderName,
                  verdictHeaderValue: verdictVal,
                }
              : {}),
            createdAt: Date.now(),
          });
        }
      }
      return (origEnd as (...args: unknown[]) => typeof res)(
        chunk,
        encodingOrCb,
        cb,
      );
    }) as typeof res.end;

    next();
  };
}
