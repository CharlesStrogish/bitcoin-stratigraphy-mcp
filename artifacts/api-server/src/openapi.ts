import { readOpenApiContract } from "./lib/openapi-contract";
import { mcpToolPrices } from "./lib/mcp-pricing";
import { primaryStratigraphyContracts } from "./services/primaryStratigraphySchemas";
import { mcpToolDefinitions } from "./routes/mcp";

export const openApiDocument = readOpenApiContract();
const tools = openApiDocument["x-mcp-tools"] as Record<
  string,
  { annotations?: Record<string, unknown> }
>;
for (const [name, amountSats] of Object.entries(mcpToolPrices)) {
  // The free pricing and health checks carry no payment annotation.
  if (name === "payment.get_info" || name === "mesh.get_status") {
    delete tools[name].annotations?.l402;
    continue;
  }
  tools[name].annotations = {
    ...tools[name].annotations,
    l402: {
      amountSats,
      ...(amountSats > 0
        ? { batchSize: 100, batchHeader: "X-L402-Batch-Size" }
        : {}),
    },
  };
}
// The canonical 16-tool registry owns these live data contracts. The separate
// authenticated payment utility is added below without changing core contracts.
for (const [name, contract] of Object.entries(primaryStratigraphyContracts)) {
  Object.assign(tools[name], contract);
  Object.assign(tools[name], {
    inputSchema: mcpToolDefinitions.find((tool) => tool.name === name)?.inputSchema,
  });
  if (name === "stratigraphy.get") delete tools[name].annotations?.zkProof;
}
for (const tool of mcpToolDefinitions) {
  tools[tool.name] ??= { annotations: tool.annotations };
  Object.assign(tools[tool.name], {
    description: tool.description,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema,
  });
  if (tool.name === "workflow.audit_trajectory") {
    Object.assign(tools[tool.name], { inputSchema: tool.inputSchema, outputSchema: tool.outputSchema });
  }
}
