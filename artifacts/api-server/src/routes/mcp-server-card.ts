// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { Express } from "express";
import { licensingCompliance } from "../lib/licensing-compliance";
import {
  PQC_ATTEST_TOOL_PRICE_SATS,
  mcpToolPrices,
} from "../lib/mcp-pricing";
import { ENGINE_DESCRIPTION, MCP_TOOL_GROUPS } from "../lib/engine-metadata";
import { mcpDiscoveryManifest } from "../lib/mcp-discovery-manifest";
import { CANONICAL_ORIGIN, RELEASE_VERSION, canonicalUrl } from "../lib/public-site";
import { STRATIGRAPHY_TOOL_DESCRIPTIONS } from "../lib/stratigraphy-tool-descriptions";
import { AUDIT_TRAJECTORY_DESCRIPTION } from "../lib/workflow-audit";
import { MCP_NATIVE_PROMPTS, MCP_NATIVE_RESOURCES } from "../lib/mcp-native-discovery";
import { paymentEscrowToolDefinition } from "../lib/payment-escrow-tool";
import { clearingToolDefinitions } from "./clearing";

export const MCP_RELEASE_VERSION = RELEASE_VERSION;
export const MCP_RELEASE_DESCRIPTION =
  "OpenTimestamps AI Notary Hub: 19 Fiduciary-grade MCP Tools at full capacity across six namespaces, including payment.get_escrow and the host-enabled clearing.create_contract / clearing.settle_contract extension. Production clearing settlement and payouts remain disabled. Use tools/list for the host's enabled catalog. The original core has 12 paid L402 tools, 2 free sandbox tools and 2 free discovery tools. " +
  "LangChain/LlamaIndex Native integrations, 100-call Macro-Macaroons plus 1/1000/10000-call tiers, and " +
  "Free Sandbox available through stratigraphy.list and proof.list; payment.get_info and mesh.get_status are free.";

const baseServerCard = {
  name: "bitcoin-stratigraphy",
  homepage: CANONICAL_ORIGIN,
  origin: CANONICAL_ORIGIN,
  publisher: CANONICAL_ORIGIN,
  description: ENGINE_DESCRIPTION,
  transport: {
    type: "streamable-http",
    url: canonicalUrl("/mcp"),
  },
  capabilities: {
    resources: MCP_NATIVE_RESOURCES,
    prompts: MCP_NATIVE_PROMPTS,
    toolGroups: MCP_TOOL_GROUPS,
    tags: [
      "zero-knowledge-data-integrity",
      "zk-snarks",
      "groth16",
      "poseidon",
      "l402",
      "multi-asset-payments",
      "nostr",
      "nip-78",
    ],
    tools: [
      {
        name: "stratigraphy.get",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnly: true,
          audience: ["assistant"],
          priority: 1,
        },
      },
      {
        name: "stratigraphy.get_digest",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          l402: { amountSats: 250 },
        },
      },
      {
        name: "stratigraphy.get_diff",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          l402: { amountSats: 250 },
        },
      },
      {
        name: "stratigraphy.get_range",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          l402: { amountSats: 250 },
        },
      },
      {
        name: "stratigraphy.list",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        name: "proof.attenuate",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        name: "proof.verify",
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      {
        name: "proof.get_by_hash",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          l402: { amountSats: 250 },
        },
      },
      {
        name: "proof.list",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        name: "proof.submit",
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      {
        name: "proof.ground",
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
          l402: {
            endpoint: "POST /mcp",
            amountSats: 250,
          },
          attestationType: "Signed-Bitcoin-Tip-Anchor",
          verificationEndpoint: "POST /api/v1/zk/verify",
          verificationInput:
            "Send { attestation: receipt } for an agent-context receipt. For a dataset receipt, parse receipt.attestation.proofPayload and send { attestation: parsedReceipt }. This verifies the signed receipt, not a Groth16 proof or Bitcoin proof-of-work.",
        },
      },
      {
        name: "payment.get_info",
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      {
        name: "mesh.get_status",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      {
        name: "mesh.broadcast",
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
          l402: {
            amountSats: 250,
          },
        },
      },
      {
        name: "proof.notarize",
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
          l402: { amountSats: 250 },
        },
      },
      {
        name: "workflow.audit_trajectory",
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          l402: { amountSats: 250 },
        },
      },
    ],
  },
} as const;

export const mcpServerCard = {
  ...baseServerCard,
  capabilities: {
    ...baseServerCard.capabilities,
    tools: [...baseServerCard.capabilities.tools.map((tool) => ({
      ...tool,
      ...(tool.name === "workflow.audit_trajectory" ? { description: AUDIT_TRAJECTORY_DESCRIPTION } : {}),
      ...(STRATIGRAPHY_TOOL_DESCRIPTIONS[tool.name]
        ? { description: STRATIGRAPHY_TOOL_DESCRIPTIONS[tool.name] }
        : {}),
      annotations: {
        ...tool.annotations,
        // The free pricing and health checks carry no payment annotation.
        ...(tool.name === "payment.get_info" || tool.name === "mesh.get_status"
          ? {}
          : {
              l402: {
                amountSats: mcpToolPrices[tool.name as keyof typeof mcpToolPrices],
                ...(mcpToolPrices[tool.name as keyof typeof mcpToolPrices] > 0
                  ? { batchSize: 100, batchHeader: "X-L402-Batch-Size" }
                  : {}),
              },
            }),
      },
    })), paymentEscrowToolDefinition, {
      name: "proof.attest_pqc",
      title: "Attest Digest with Hybrid Post-Quantum Signatures",
      description:
        "Issue a dual-signed Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s hybrid post-quantum receipt over a caller-supplied 64-character lowercase hex SHA-256 digest. Costs 750 sats via L402.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
        l402: {
          amountSats: PQC_ATTEST_TOOL_PRICE_SATS,
          batchSize: 100,
          batchHeader: "X-L402-Batch-Size",
        },
      },
    }],
  },
};

/** Static registry discovery never opens an MCP session or executes tools. */
export const registryServerCard = {
  licensing_compliance: licensingCompliance,
  name: "bitcoin-stratigraphy-mcp",
  homepage: CANONICAL_ORIGIN,
  origin: CANONICAL_ORIGIN,
  publisher: CANONICAL_ORIGIN,
  displayName: "Bitcoin Stratigraphy Data Engine",
  description: MCP_RELEASE_DESCRIPTION,
  version: MCP_RELEASE_VERSION,
  serverInfo: {
    name: "bitcoin-stratigraphy-mcp",
    version: MCP_RELEASE_VERSION,
    websiteUrl: CANONICAL_ORIGIN,
  },
  url: canonicalUrl("/mcp"),
  toolCount: mcpServerCard.capabilities.tools.length,
  capabilities: {
    ...mcpServerCard.capabilities,
    toolCount: mcpServerCard.capabilities.tools.length,
    // Preserve the legacy core-card contract; expose full capacity separately.
    platformToolCount: mcpServerCard.capabilities.tools.length + clearingToolDefinitions.length,
    optionalTools: clearingToolDefinitions,
  },
} as const;

export const glamaConnector = {
  $schema: "https://glama.ai/mcp/schemas/connector.json",
  claim: "glama_claim_4N7ubcwaGOadHJjd-Go2ue11blsBugXo",
} as const;

export function registerMcpServerCardRoute(app: Express): void {
  app.get(
    ["/.well-known/mcp.json", "/.well-known/mcp-configuration.json"],
    (_req, res): void => {
      res.set("Access-Control-Allow-Origin", "*");
      // Wildcard public discovery is intentionally not a credentialed CORS route.
      res.removeHeader("Access-Control-Allow-Credentials");
      res.status(200).json(mcpDiscoveryManifest);
    },
  );

  app.get("/.well-known/mcp/server-card.json", (_req, res): void => {
    res.status(200).json(registryServerCard);
  });

  for (const path of [
    "/.well-known/mcp/connector.json",
    "/.well-known/glama-mcp-connector.json",
  ]) {
    app.get(path, (_req, res): void => {
      res.status(200).json(glamaConnector);
    });
  }

  app.get("/.well-known/glama.json", (_req, res): void => {
    res.status(200).json({
      $schema: "https://glama.ai/mcp/schemas/connector.json",
      claim: "glama_claim_4N7ubcwaG0adHJjd-Go2ue11blsBugXo",
    });
  });
}
