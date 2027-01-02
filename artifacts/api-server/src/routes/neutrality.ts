// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { KeyObject } from "node:crypto";
import type { Express } from "express";
import { signA2aPayload } from "../lib/a2a-agent-card";
import { NEUTRALITY_PATH, NEUTRALITY_STATEMENT } from "../lib/neutrality";

/** Signed once at boot with the same issuer key as /.well-known/jwks.json. */
export function registerNeutralityRoute(app: Express, key: KeyObject): void {
  const body = JSON.stringify({
    ...NEUTRALITY_STATEMENT,
    signatures: [signA2aPayload(NEUTRALITY_STATEMENT, key)],
  });
  app.get(NEUTRALITY_PATH, (_req, res) => {
    res.removeHeader("Access-Control-Allow-Credentials");
    res
      .set({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      })
      .status(200)
      .send(body);
  });
}
