import assert from "node:assert/strict";

// Only exact, authorized discovery additions are excluded from historical byte pins.
// Match exact text once, then continue checking every original byte unchanged.
const section = `## Published client packages

All four client packages are live on public registries (PyPI and npm).

- bitcoin-stratigraphy-enterprise — PyPI 0.3.0: https://pypi.org/project/bitcoin-stratigraphy-enterprise/ — \`pip install bitcoin-stratigraphy-enterprise\`.
- bitcoin-stratigraphy-mcp-client — PyPI 0.1.0: https://pypi.org/project/bitcoin-stratigraphy-mcp-client/ — \`pip install bitcoin-stratigraphy-mcp-client\`.
- @bitcoin-stratigraphy/sdk — npm 0.1.0: https://www.npmjs.com/package/@bitcoin-stratigraphy/sdk — \`npm install @bitcoin-stratigraphy/sdk\`; REST root and \`@bitcoin-stratigraphy/sdk/mcp\` entrypoints.
- @bitcoinstratigraphy/agent-yield — npm 0.4.0: https://www.npmjs.com/package/@bitcoinstratigraphy/agent-yield — \`npm install @bitcoinstratigraphy/agent-yield\`.

`;

export function withoutPublishedClientSection(text) {
  assert.equal(text.split(section).length - 1, 1, "retain exactly the approved SDK registry addition");
  const pointers = "- [x402 domain discovery](https://bitcoinstratigraphy.com/.well-known/x402): direct JSON payment terms and examples for all three paid guards.\n" +
    "- [Signed Agent Card](https://bitcoinstratigraphy.com/.well-known/agent-card.json): live interfaces, guard skills, authentication and client packages; no A2A task service.\n\n";
  assert.equal(text.split(pointers).length - 1, 1, "retain exactly the approved direct JSON discovery pointers");
  return text.replace(section, "").replace(pointers, "");
}
