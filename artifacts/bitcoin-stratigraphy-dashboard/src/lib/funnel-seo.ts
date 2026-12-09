import { pageUrl } from "./site";

export const FUNNEL_PAGES = [
  {
    path: "developers",
    title: "Developers: AI Agent Security SDKs & APIs | Bitcoin Stratigraphy",
    description:
      "Integrate 4 live PyPI/npm SDKs, 20 MCP tools, and Base USDC x402 security guards with zero-redirect /.well-known/x402 and A2A agent-card discovery.",
    url: pageUrl("/developers"),
  },
  {
    path: "audit",
    title: "Article 12 Heuristic Prompt Risk Scan | Bitcoin Stratigraphy",
    description:
      "Run a paid keyword-based prompt risk review with a SHA-256 report hash. Results support evidence review, not legal certification, ZK proof, or Bitcoin timestamp.",
    url: pageUrl("/audit"),
  },
] as const;
