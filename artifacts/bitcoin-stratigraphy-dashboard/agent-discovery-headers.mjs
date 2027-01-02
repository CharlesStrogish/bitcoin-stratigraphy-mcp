// Keep existing text discovery documents machine-readable in dev and production.
// The sitemap retains its standard XML media type.
export const JSON_DISCOVERY_PATHS = [
  "/.well-known/x402", "/.well-known/x402.json",
  "/.well-known/agent-card.json", "/.well-known/agent.json",
];

/** The A2A card has its own media type; other JSON discovery files do not. */
export const jsonDiscoveryType = (route) =>
  `application/${route === "/.well-known/agent-card.json" ? "a2a+json" : "json"}; charset=utf-8`;

export function agentDiscoveryHeaders(req, res, next) {
  const route = req.url?.split("?")[0];
  if (JSON_DISCOVERY_PATHS.includes(route) ||
      ["/llms.txt", "/llms-full.txt", "/robots.txt", "/sitemap.xml"].includes(route)) {
    res.setHeader("Content-Type", JSON_DISCOVERY_PATHS.includes(route)
      ? jsonDiscoveryType(route) : route === "/sitemap.xml"
      ? "application/xml; charset=utf-8" : "text/plain; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.removeHeader("Access-Control-Allow-Credentials");
    res.setHeader("X-Content-Type-Options", "nosniff");
  }
  next();
}
