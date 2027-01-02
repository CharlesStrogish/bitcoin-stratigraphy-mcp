// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { createPublicKey, sign, type KeyObject } from "node:crypto";
import { issuerKeyId } from "./article12-signature";
import { jcs } from "./jcs";
import { CANONICAL_ORIGIN, canonicalUrl } from "./public-site";
import { MCP_SERVER_INFO } from "./mcp-stateless";
import { NEUTRALITY_SHA256, NEUTRALITY_URL } from "./neutrality";

export const A2A_DISCOVERY_PATHS = [
  "/.well-known/agent-card.json",
  "/.well-known/jwks.json",
  "/.well-known/agent.json",
] as const;

export function isA2aDiscoveryPath(path: string): boolean {
  return A2A_DISCOVERY_PATHS.some(
    (candidate) => candidate === path.toLowerCase().replace(/\/$/, ""),
  );
}

/** Bitcoin Stratigraphy links that A2A v1.0 has no AgentCard field for. */
export const A2A_TRUST_EXTENSION_URI = canonicalUrl("/extensions/trust/v1");
export const A2A_REGISTRY_EXTENSION_URI = "https://a2a-registry.org/extensions/registry/v1";

/** Receive the SAME loaded key as integrity.json; never load/generate a new key.
 * The existing loader prefers dedicated PEM configuration, then persistent
 * session-secret derivation, then an owner-only local standalone/dev key.
 * Tests and navigation audits inject synthetic keys. No private JWK is exported.
 */
export function buildA2aDiscovery(privateKey: KeyObject) {
  if (
    privateKey.type !== "private" ||
    privateKey.asymmetricKeyType !== "ed25519"
  )
    throw new TypeError("A2A discovery requires an Ed25519 private key.");
  const publicJwk = createPublicKey(privateKey).export({ format: "jwk" });
  if (
    publicJwk.kty !== "OKP" ||
    publicJwk.crv !== "Ed25519" ||
    typeof publicJwk.x !== "string" ||
    Buffer.from(publicJwk.x, "base64url").length !== 32 ||
    Object.hasOwn(publicJwk, "d")
  )
    throw new TypeError("A2A discovery requires a public Ed25519 OKP JWK.");
  const kid = issuerKeyId(privateKey);
  // Explicit public-field allowlist: never spread an exported key object.
  const jwks = {
    keys: [
      {
        kty: "OKP",
        crv: "Ed25519",
        use: "sig",
        alg: "EdDSA",
        kid,
        x: publicJwk.x,
      },
    ],
  };
  const unsignedCard = {
    name: "Bitcoin Stratigraphy — Fail-Closed AI Agent Security & Post-Quantum Verification",
    description:
      "Fail-closed AI agent security and stateless NIST FIPS 205 (SLH-DSA-SHA2-128s) post-quantum verification across 20 live MCP tools and 7 paid x402 V2 routes ($0.005–$0.018 Base USDC, zero human permission, zero API keys, OWASP ASI01/ASI04/ASI06). Interfaces are MCP and documented REST, not an A2A task messaging service.",
    version: MCP_SERVER_INFO.version,
    provider: { organization: "Bitcoin Stratigraphy", url: CANONICAL_ORIGIN },
    documentationUrl: canonicalUrl("/docs"),
    supportedInterfaces: [
      {
        url: canonicalUrl("/mcp"),
        protocolBinding:
          "https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#streamable-http",
        protocolVersion: "1.0",
      },
      {
        url: canonicalUrl("/openapi.json"),
        protocolBinding: "https://spec.openapis.org/oas/v3.1.0",
        protocolVersion: "3.1.0",
      },
    ],
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extendedAgentCard: false,
      extensions: [
        {
          uri: "https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.1",
          description:
            "Permissionless Base USDC HTTP 402 (x402) settlement across 7 paid x402 V2 routes ($0.005–$0.018 Base USDC).",
          required: false,
          params: {
            extension: "a2a-x402",
            network: "base",
            caip2: "eip155:8453",
            asset: "USDC",
            payTo: "0x50eb4c189b24fdcd9fe9aed1aaef205e047d79db",
            startingPrice: "$0.005",
            prices: {
              guardVerifyPin: "0.005 USDC",
              pqcAttest: "0.015 USDC",
              preflightSeal: "0.018 USDC",
              mandateSeal: "0.015 USDC",
              stratumDriftQuery: "0.005 USDC",
            },
          },
        },
        {
          uri: A2A_REGISTRY_EXTENSION_URI,
          description: "Registry domain identity hint and multi-rail inbound payment capabilities",
          required: false,
          params: {
            identity: {
              provider: "domain",
              domain: "bitcoinstratigraphy.com",
              packageName: "com.bitcoinstratigraphy.mcp",
            },
            payment: {
              model: "freemium",
              protocols: ["x402", "stripe", "lightning-invoice"],
              direction: "inbound",
              rails: [
                { network: "base", token: "USDC", type: "stablecoin", protocol: "x402", caip2: "eip155:8453" },
                { network: "stripe", token: "USD", type: "fiat", protocol: "stripe" },
                { network: "lightning", token: "BTC", type: "crypto", protocol: "lightning-invoice" },
              ],
              // Only skills with one fixed-price route; MCP tools quote their own price.
              skills: [
                { skillId: "context-rag-injection-guard", price: "0.005", currency: "USDC", unit: "request" },
                { skillId: "mcp-manifest-pin-guard", price: "0.005", currency: "USDC", unit: "request" },
                { skillId: "anti-rug-pull-manifest-verify", price: "0.005", currency: "USDC", unit: "request" },
              ],
            },
          },
        },
        {
          uri: A2A_TRUST_EXTENSION_URI,
          description: "Bitcoin Stratigraphy verifiable neutrality, covenant, and offline proof links",
          required: false,
          params: {
            url: CANONICAL_ORIGIN,
            sampleInvocationUrl: canonicalUrl("/api/v1/guard/context/verify"),
            sample_url: canonicalUrl("/api/v1/guard/context/sample"),
            sampleUrl: canonicalUrl("/api/v1/guard/context/sample"),
            neutrality_url: NEUTRALITY_URL,
            neutrality_canonical_sha256: NEUTRALITY_SHA256,
            enterprise_routing_url: canonicalUrl("/enterprise-routing"),
            mandate_schema_url: canonicalUrl("/schemas/bs.mandate.v1.json"),
            mandate_witness_url: canonicalUrl("/api/v1/witness/mandate/seal"),
            offline_verifier_bundle_url: canonicalUrl("/static/bs-verify.mjs"),
            offline_verifier_package: "@bitcoinstratigraphy/verify",
            public_inspector_url: canonicalUrl("/static/verify.html#inspector"),
            drift_stratum_head_url: canonicalUrl("/api/v1/stratum/head"),
            drift_stratum_query_url: canonicalUrl("/api/v1/stratum/drift/query"),
            humanPermissionRequired: false,
            kycRequired: false,
            selfServeX402: true,
            links: {
              neutrality: NEUTRALITY_URL,
              covenant: canonicalUrl("/.well-known/covenant.json"),
              covenantRules: canonicalUrl("/.well-known/covenant-rules.json"),
              integrity: canonicalUrl("/.well-known/integrity.json"),
              jwks: canonicalUrl("/.well-known/jwks.json"),
              jwksPqc: canonicalUrl("/.well-known/jwks-pqc.json"),
              x402: canonicalUrl("/.well-known/x402.json"),
              paycheck: canonicalUrl("/.well-known/paycheck.json"),
              threatModel: canonicalUrl("/security#threat-model"),
              pqcVerifier: canonicalUrl("/static/verify.html#pqc-verifier"),
              llms: canonicalUrl("/llms.txt"),
              llmsFull: canonicalUrl("/llms-full.txt"),
            },
            clientPackages: [
              { name: "bitcoin-stratigraphy-enterprise", version: "0.3.0",
                url: "https://pypi.org/project/bitcoin-stratigraphy-enterprise/" },
              { name: "bitcoin-stratigraphy-mcp-client", version: "0.1.0",
                url: "https://pypi.org/project/bitcoin-stratigraphy-mcp-client/" },
              { name: "@bitcoin-stratigraphy/sdk", version: "0.1.0",
                url: "https://www.npmjs.com/package/@bitcoin-stratigraphy/sdk" },
              { name: "@bitcoinstratigraphy/agent-yield", version: "0.4.0",
                url: "https://www.npmjs.com/package/@bitcoinstratigraphy/agent-yield" },
            ],
            skillEndpoints: {
              "bitcoin-state-grounding": [canonicalUrl("/mcp"), canonicalUrl("/grounding")],
              "opentimestamps-notarization": [canonicalUrl("/mcp")],
              "l402-capability-delegation": [canonicalUrl("/mcp")],
              "context-rag-injection-guard": [canonicalUrl("/api/v1/guard/context/verify")],
              "mcp-manifest-pin-guard": [canonicalUrl("/api/v1/guard/manifest/pin")],
              "anti-rug-pull-manifest-verify": [canonicalUrl("/api/v1/guard/manifest/verify")],
            },
          },
        },
      ],
    },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    securitySchemes: {
      l402: {
        httpAuthSecurityScheme: {
          scheme: "L402",
          description:
            "Bitcoin Lightning L402 capability macaroon and payment preimage (Authorization: L402 <macaroon>:<preimage>).",
        },
      },
      x402: {
        httpAuthSecurityScheme: {
          scheme: "x402",
          description: "Base USDC HTTP 402 payments; exact public terms are published at " +
            canonicalUrl("/.well-known/x402"),
        },
      },
      nip98: {
        httpAuthSecurityScheme: {
          scheme: "Nostr",
          description: "NIP-98 signed Nostr HTTP authentication where required by the live interface.",
        },
      },
    },
    skills: [
      {
        id: "bitcoin-state-grounding",
        name: "Bitcoin Stratigraphy & Groth16 Grounding",
        description:
          "Ground Bitcoin chain, fee and mempool state with proof.ground and stratigraphy telemetry.",
        tags: ["bitcoin", "telemetry", "grounding"],
        examples: [
          "Ground the current Bitcoin chain state using proof.ground.",
          "Get the compact digest of an indexed Bitcoin day with stratigraphy.get_digest.",
          "Compare two indexed Bitcoin days with stratigraphy.get_diff and report what changed.",
        ],
      },
      {
        id: "opentimestamps-notarization",
        name: "OpenTimestamps notarization",
        description:
          "Generate cryptographic receipts, hybrid Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s post-quantum attestations, and OpenTimestamps (.ots) Bitcoin anchoring with proof.notarize, proof.attest_pqc, and proof.verify.",
        tags: ["bitcoin", "opentimestamps", "receipts"],
        examples: [
          "Notarize an audit digest with proof.notarize, then check its receipt with proof.verify.",
          "Create a hybrid Ed25519 and SLH-DSA-SHA2-128s attestation for a SHA-256 digest with proof.attest_pqc.",
          "Verify an OpenTimestamps (.ots) receipt against its document digest with proof.verify.",
        ],
      },
      {
        id: "l402-capability-delegation",
        name: "L402 capability delegation",
        description:
          "Attenuate L402 macaroons offline with proof.attenuate and audit Ed25519-signed revocation snapshots.",
        tags: ["l402", "macaroons", "revocation"],
        examples: [
          "Delegate a narrower L402 capability using proof.attenuate and audit the revocation snapshot.",
          "Use proof.attenuate to restrict a macaroon to stratigraphy.get before handing it to a sub-agent.",
          "Use proof.attenuate to add an expiry time so a sub-agent's delegated access lapses in one hour.",
        ],
      },
      {
        id: "context-rag-injection-guard",
        name: "Context & RAG Injection Guard",
        description: "Scan untrusted context for injection, memory poisoning and exfiltration triggers; return a signed, zero-echo receipt.",
        tags: ["security", "rag", "context"],
        examples: [
          "Verify untrusted retrieval context before ingestion.",
          "Scan a fetched web page for hidden instructions and invisible Unicode smuggling before adding it to agent memory.",
          "Check an inbound email body for exfiltration triggers before the agent acts on it.",
        ],
      },
      {
        id: "mcp-manifest-pin-guard",
        name: "MCP Manifest Pin Guard",
        description: "Pin an MCP tool manifest into a deterministic SHA-256 baseline with an Ed25519-signed receipt.",
        tags: ["security", "mcp", "manifest"],
        examples: [
          "Pin a tools/list response before approving execution.",
          "Create a signed SHA-256 baseline of a newly added MCP server's tool manifest.",
          "Record the approved tool manifest as a pinned baseline before a CI agent run.",
        ],
      },
      {
        id: "anti-rug-pull-manifest-verify",
        name: "Anti-Rug-Pull Manifest Verify",
        description: "Compare observed tools to a pinned baseline to detect schema tampering and privilege drift.",
        tags: ["security", "mcp", "verification"],
        examples: [
          "Verify the observed manifest against the previously pinned digest.",
          "Check whether any tool description or input schema changed since the pinned baseline.",
          "Detect newly added tools or widened permissions before reconnecting to an MCP server.",
        ],
      },
    ],
  };
  return {
    agentCard: {
      ...unsignedCard,
      signatures: [signA2aPayload(unsignedCard, privateKey)],
    },
    jwks,
  };
}

/** Shared detached JWS format; callers must use the already-loaded integrity key. */
export function signA2aPayload(payload: object, privateKey: KeyObject) {
  if (privateKey.type !== "private" || privateKey.asymmetricKeyType !== "ed25519")
    throw new TypeError("Detached discovery signatures require an Ed25519 private key.");
  const kid = issuerKeyId(privateKey);
  const protectedHeader = {
    alg: "EdDSA",
    typ: "JOSE",
    kid,
    jku: canonicalUrl(A2A_DISCOVERY_PATHS[1]),
  };
  const protectedB64 = Buffer.from(jcs(protectedHeader), "utf8").toString(
    "base64url",
  );
  const payloadB64 = Buffer.from(jcs(payload), "utf8").toString(
    "base64url",
  );
  const signature = sign(
    null,
    Buffer.from(`${protectedB64}.${payloadB64}`, "ascii"),
    privateKey,
  ).toString("base64url");
  return { protected: protectedB64, signature };
}
