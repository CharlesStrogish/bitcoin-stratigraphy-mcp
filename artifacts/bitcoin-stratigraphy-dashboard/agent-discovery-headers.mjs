// Keep existing text discovery documents machine-readable in dev and production.
// The sitemap retains its standard XML media type.
export function agentDiscoveryHeaders(req, res, next) {
  const route = req.url?.split("?")[0];
  if (["/llms.txt", "/llms-full.txt", "/robots.txt", "/sitemap.xml"].includes(route)) {
    res.setHeader("Content-Type", route === "/sitemap.xml"
      ? "application/xml; charset=utf-8" : "text/plain; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.removeHeader("Access-Control-Allow-Credentials");
    res.setHeader("X-Content-Type-Options", "nosniff");
  }
  next();
}
