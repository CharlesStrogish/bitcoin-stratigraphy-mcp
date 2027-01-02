// Deterministic CycloneDX 1.5 SBOM and build-recipe checksums. No network:
// everything comes from the committed pnpm lockfile.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const { parse } = createRequire(
  path.join(root, "artifacts/api-server/package.json"),
)("yaml");
const read = (file) => readFileSync(path.join(root, file));
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

const lockfile = read("pnpm-lock.yaml");
const manifest = JSON.parse(read("package.json"));
const components = Object.entries(parse(lockfile.toString("utf8")).packages)
  .map(([key, entry]) => {
    const at = key.lastIndexOf("@");
    const name = key.slice(0, at);
    const version = entry.version ?? key.slice(at + 1);
    const purl = `pkg:npm/${name.replace(/^@/, "%40")}@${version}`;
    const integrity = /^sha512-(.+)$/.exec(entry.resolution?.integrity ?? "");
    return {
      type: "library",
      "bom-ref": purl,
      name,
      version,
      purl,
      ...(integrity
        ? {
            hashes: [
              { alg: "SHA-512", content: Buffer.from(integrity[1], "base64").toString("hex") },
            ],
          }
        : {}),
    };
  })
  .sort((a, b) => (a.purl < b.purl ? -1 : a.purl > b.purl ? 1 : 0));

const id = sha256(lockfile);
const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  serialNumber: `urn:uuid:${id.slice(0, 8)}-${id.slice(8, 12)}-5${id.slice(13, 16)}-8${id.slice(17, 20)}-${id.slice(20, 32)}`,
  version: 1,
  metadata: {
    component: {
      type: "application",
      name: "bitcoin-stratigraphy",
      version: manifest.version,
      licenses: [{ expression: manifest.license }],
    },
  },
  components,
};
writeFileSync(path.join(root, "sbom.cdx.json"), `${JSON.stringify(sbom, null, 2)}\n`);
writeFileSync(
  path.join(root, "BUILD_CHECKSUMS.sha256"),
  ["Dockerfile", "pnpm-lock.yaml", "sbom.cdx.json"]
    .map((file) => `${sha256(read(file))}  ${file}\n`)
    .join(""),
);
console.log(`sbom.cdx.json: ${components.length} components`);
