import { readFile } from "node:fs/promises";
import path from "node:path";

// Use the same raw Markdown response in Vite dev/preview and the production
// frontend. Serve before static MIME/cache defaults or the SPA fallback.
export function groundingDiscovery(publicDirectory) {
  return async (req, res, next) => {
    if (req.url?.split("?")[0] !== "/grounding.md") return next();
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      res.end();
      return;
    }
    try {
      const body = await readFile(path.join(publicDirectory, "grounding.md"));
      res.writeHead(200, {
        "Content-Type": "text/markdown; charset=utf-8",
        "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
        "X-Content-Type-Options": "nosniff",
        "Content-Length": body.length,
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (error) {
      // Missing publication is a real 404, never the SPA's HTML with status 200.
      if (error.code === "ENOENT") {
        res.writeHead(404);
        res.end();
      } else {
        next(error);
      }
    }
  };
}
