import { chmodSync, copyFileSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "../../artifacts/api-server/node_modules/esbuild/lib/main.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, "../..");
const distDir = path.join(dir, "dist");

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

// 1. Compile TypeScript definitions & ESM modules
execFileSync("pnpm", ["exec", "tsc", "-p", "tsconfig.json"], {
  cwd: dir,
  stdio: "inherit",
});

// Copy pure-JS NIST FIPS 205 helper alongside compiled ESM
copyFileSync(
  path.join(dir, "src/slh-dsa-128s.mjs"),
  path.join(distDir, "slh-dsa-128s.mjs"),
);
copyFileSync(
  path.join(dir, "src/slh-dsa-128s.d.ts"),
  path.join(distDir, "slh-dsa-128s.d.ts"),
);
chmodSync(path.join(distDir, "cli.js"), 0o755);

// 2. Build self-contained, zero-dependency browser/edge ESM bundle at /static/bs-verify.mjs
const staticTargets = [
  path.join(
    root,
    "artifacts/bitcoin-stratigraphy-dashboard/public/static/bs-verify.mjs",
  ),
  path.join(root, "artifacts/api-server/src/public/static/bs-verify.mjs"),
];

for (const outFile of staticTargets) {
  mkdirSync(path.dirname(outFile), { recursive: true });
}

await esbuild({
  entryPoints: [path.join(dir, "src/core.ts")],
  bundle: true,
  minify: true,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  outfile: staticTargets[0],
  banner: {
    js: "// @bitcoinstratigraphy/verify v0.1.0 (MIT) — 100% offline zero-network portable verifier (Ed25519 + NIST FIPS 205 SLH-DSA-SHA2-128s + RFC 8785 + RFC 6962).",
  },
});

copyFileSync(staticTargets[0], staticTargets[1]);
