// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { Express } from "express";

export const COORDINAGENT_PATH = "/.well-known/coordinagent.txt";
export const COORDINAGENT_BODY =
  "coordinagent-owner: bitcoin-stratigraphy-fail-closed-ai-agent-securi-cd5a82\n";

/** Directory ownership proof. Express answers HEAD from the GET handler. */
export function registerCoordinagentRoute(app: Express): void {
  app.get(COORDINAGENT_PATH, (_req, res): void => {
    res.set("Content-Type", "text/plain; charset=utf-8");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(COORDINAGENT_BODY);
  });
}
