import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tsImport } from "tsx/esm/api";

const root = path.resolve(import.meta.dirname, "../../..");
const { AGENTIC_MATRIX, MCP_MATRIX, BOUNDARY } = await tsImport("../src/lib/owasp-matrix.ts", import.meta.url);

test("matrix covers ASI01–ASI10 and MCP01–MCP10 exactly once, in order", () => {
  const ids = (prefix) => Array.from({ length: 10 }, (_, i) => `${prefix}${String(i + 1).padStart(2, "0")}`);
  assert.deepEqual(AGENTIC_MATRIX.map((row) => row.id), ids("ASI"));
  assert.deepEqual(MCP_MATRIX.map((row) => row.id), ids("MCP"));
});

test("every row has a known boundary status and cites only files that exist", () => {
  for (const row of [...AGENTIC_MATRIX, ...MCP_MATRIX]) {
    assert.ok(Object.values(BOUNDARY).includes(row.status), row.id);
    assert.ok(row.mechanism.length > 40 && row.paths.length > 0, row.id);
    for (const cited of row.paths) {
      const file = path.join(root, cited);
      assert.ok(existsSync(file) && statSync(file).isFile(), `${row.id}: ${cited}`);
    }
  }
});
