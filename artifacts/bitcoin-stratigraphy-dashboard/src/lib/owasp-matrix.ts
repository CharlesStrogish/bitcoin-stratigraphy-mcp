// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
/**
 * Control boundary data for /security. Every cited path must exist in this
 * repository; tests/owasp-matrix.test.mjs fails the build if one does not.
 */
export const BOUNDARY = {
  enforced: "Enforced Server-Side",
  partial: "Partial — Detection / Receipt Only",
  caller: "Caller / Client Boundary",
} as const;

export const SOURCE_REPOSITORY = "https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp";

export type MatrixRow = {
  id: string;
  threat: string;
  status: (typeof BOUNDARY)[keyof typeof BOUNDARY];
  mechanism: string;
  paths: readonly string[];
};

const api = "artifacts/api-server/src/";
const template = "artifacts/crewai-enterprise-compliant-template/packages/l402-interceptor/src/l402_interceptor/interceptor.py";
const { enforced, partial, caller } = BOUNDARY;
const row = (id: string, threat: string, status: MatrixRow["status"], mechanism: string, ...paths: string[]): MatrixRow =>
  ({ id, threat, status, mechanism, paths });

export const AGENTIC_MATRIX: readonly MatrixRow[] = [
  row("ASI01", "Agent Goal Hijack", partial,
    "A guard route flags instruction-override patterns in content the caller submits, using fixed bounded rules. Content that is never submitted is not seen, and model alignment stays with the client.",
    `${api}lib/context-poisoning-guard.ts`, `${api}routes/context-poisoning-guard.ts`),
  row("ASI02", "Tool Misuse and Exploitation", partial,
    "This server's paid tools are limited by per-credential tool scope and request quotas. Tools the agent calls elsewhere are not controlled.",
    `${api}lib/delegation-caveats.ts`, `${api}middleware/l402.ts`),
  row("ASI03", "Identity and Privilege Abuse", partial,
    "L402 credentials support attenuation, NIP-98 identity binding and revocation on this server. A Universal Prepaid Pass is an unscoped bearer credential: protect it like cash.",
    `${api}lib/subscription-pass.ts`, `${api}lib/nip98-request.ts`, `${api}lib/macaroon-revocation-store.ts`, `${api}lib/universal-pass.ts`),
  row("ASI04", "Agentic Supply Chain Vulnerabilities", partial,
    "A signed tool manifest and manifest pin/verify routes expose tool-definition drift. Blocking a changed tool depends on the client checking a pinned key or hash.",
    `${api}lib/tool-integrity.ts`, `${api}lib/rug-pull-guard.ts`, "sdk/typescript/src/trust.ts"),
  row("ASI05", "Unexpected Code Execution", caller,
    "The guard routes treat submitted content as data and run fixed patterns against it. Sandboxing the agent host and any code it generates is the caller's job.",
    `${api}lib/context-poisoning-guard.ts`),
  row("ASI06", "Memory & Context Poisoning", partial,
    "Memory entries and retrieved chunks can be checked before ingestion and receive a signed verdict. The server does not control the agent's memory store.",
    `${api}lib/context-poisoning-guard.ts`, `${api}lib/preflight-seal.ts`),
  row("ASI07", "Insecure Inter-Agent Communication", partial,
    "This server's MCP responses and agent card are signed so a caller can verify them. Channels between the caller's own agents are not secured.",
    `${api}lib/mcp-response-signature.ts`, `${api}lib/payload-attestation.ts`, `${api}routes/a2a-discovery.ts`),
  row("ASI08", "Cascading Failures", partial,
    "Per-client rate limits, facilitator timeouts with failover, and idempotent replay bound load on this service. Failure isolation across the caller's swarm is theirs.",
    `${api}middleware/rateLimiter.ts`, `${api}lib/x402-facilitator-router.ts`, `${api}lib/guard-idempotency.ts`),
  row("ASI09", "Human-Agent Trust Exploitation", caller,
    "Human approval happens in the client. The template interceptor halts on 401 or 402 and asks a person; it never buys automatically.",
    template, `${api}lib/mcp-url-elicitation.ts`),
  row("ASI10", "Rogue Agents", partial,
    "Credentials and agent keys can be revoked for calls to this server. Actions the agent takes outside it cannot be stopped here.",
    `${api}lib/postgres-macaroon-revocation-store.ts`, `${api}middleware/nip98-revocation.ts`),
];

export const MCP_MATRIX: readonly MatrixRow[] = [
  row("MCP01", "Token Mismanagement & Secret Exposure", partial,
    "The request log records method, path without query, and status, not request headers. How callers store macaroons and passes is their responsibility.",
    `${api}app.ts`, `${api}lib/logger.ts`),
  row("MCP02", "Privilege Escalation via Scope Creep", enforced,
    "L402 delegation caveats use a strict grammar and can only narrow time and tool scope; unknown forms are rejected. Universal Prepaid Passes cannot be narrowed.",
    `${api}lib/delegation-caveats.ts`, `${api}lib/subscription-pass.ts`),
  row("MCP03", "Tool Poisoning", partial,
    "Tool definitions are hashed and signed, and manifests can be compared against a pinned baseline. The client must verify before trusting a tool.",
    `${api}lib/tool-integrity.ts`, `${api}routes/tool-integrity.ts`, `${api}lib/rug-pull-guard.ts`),
  row("MCP04", "Software Supply Chain Attacks & Dependency Tampering", partial,
    "Repository controls: a lockfile, a minimum package release age, version overrides and SBOM generation. These are build-time measures, not a runtime guarantee.",
    "pnpm-workspace.yaml", "pnpm-lock.yaml", "scripts/generate-sbom.mjs"),
  row("MCP05", "Command Injection & Execution", partial,
    "Tool inputs are schema-checked and submitted content is not executed; server subprocesses take argument arrays without a shell. Commands the caller's agent runs are outside this boundary.",
    `${api}routes/mcp.ts`, `${api}services/otsProvenance.ts`),
  row("MCP06", "Prompt Injection via Contextual Payloads", partial,
    "Submitted tool output, documents and web content can be screened for injection patterns. Pattern matching cannot catch every injection.",
    `${api}lib/context-poisoning-guard.ts`),
  row("MCP07", "Insufficient Authentication & Authorization", enforced,
    "Paid tools require an L402 credential, x402 payment or a valid Universal Prepaid Pass; NIP-98 grants cover a limited trial. Discovery and sandbox tools are intentionally open.",
    `${api}routes/mcp.ts`, `${api}middleware/l402.ts`, `${api}lib/universal-pass.ts`, `${api}lib/nip98-request.ts`),
  row("MCP08", "Lack of Audit and Telemetry", partial,
    "Settlement ledger entries, gateway counters and request logs record activity on this server. Callers still need their own end-to-end audit trail.",
    `${api}services/ledger.ts`, `${api}lib/gateway-telemetry.ts`, `${api}lib/request-log.ts`),
  row("MCP09", "Shadow MCP Servers", caller,
    "This server publishes registry records and signed identity that can be checked. Finding unapproved servers inside an organization is the caller's job.",
    `${api}routes/mcp-registry.ts`, `${api}routes/a2a-discovery.ts`),
  row("MCP10", "Context Injection & Over-Sharing", partial,
    "The MCP transport keeps no sessions and guard receipts do not echo submitted payloads. What the client places in its context window is not controlled.",
    `${api}lib/mcp-stateless.ts`, `${api}lib/context-poisoning-guard.ts`),
];
