import path from "path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { enterpriseSeoPlugin } from "./enterprise-seo-plugin";
import { blogPlugin } from "./blog-plugin";
import { redirectLegacyDomain } from "./domain-redirect.mjs";
import { groundingDiscovery } from "./grounding-discovery.mjs";
import { agentDiscoveryHeaders } from "./agent-discovery-headers.mjs";
import { agentDiscoveryProxy } from "./agent-discovery-proxy.mjs";

import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";

const replitPlugins =
  process.env.NODE_ENV !== "production" && process.env.REPL_ID !== undefined
    ? [
        await import("@replit/vite-plugin-cartographer").then((m) =>
          m.cartographer({
            root: path.resolve(import.meta.dirname, ".."),
          }),
        ),
        await import("@replit/vite-plugin-dev-banner").then((m) =>
          m.devBanner(),
        ),
      ]
    : [];

export default defineConfig(({ command }) => {
  const isBuild = command === "build";
  const rawPort = process.env.PORT;
  const basePath = process.env.BASE_PATH;

  if (!basePath) {
    throw new Error(
      "BASE_PATH environment variable is required but was not provided.",
    );
  }

  let port: number | undefined;

  if (rawPort) {
    port = Number(rawPort);

    if (Number.isNaN(port) || port <= 0) {
      throw new Error(`Invalid PORT value: "${rawPort}"`);
    }
  } else if (!isBuild) {
    throw new Error(
      "PORT environment variable is required but was not provided.",
    );
  }

  return {
    base: basePath,
    plugins: [
      {
        name: "canonical-domain-redirect",
        configureServer(server) {
          // OTS collides with the OpenDocument extension in MIME databases.
          server.middlewares.use((req, res, next) => {
            if (req.url?.split("?")[0] === "/covenant-21-floor.json.ots")
              res.setHeader("Content-Type", "application/octet-stream");
            next();
          });
          server.middlewares.use(agentDiscoveryHeaders);
          server.middlewares.use(agentDiscoveryProxy());
          server.middlewares.use(redirectLegacyDomain);
          server.middlewares.use(
            groundingDiscovery(path.resolve(import.meta.dirname, "public")),
          );
        },
        configurePreviewServer(server) {
          server.middlewares.use(agentDiscoveryHeaders);
          server.middlewares.use(agentDiscoveryProxy());
          server.middlewares.use(redirectLegacyDomain);
          server.middlewares.use(
            groundingDiscovery(path.resolve(import.meta.dirname, "dist/public")),
          );
        },
      },
      react(),
      tailwindcss(),
      runtimeErrorOverlay(),
      ...replitPlugins,
      enterpriseSeoPlugin(),
      blogPlugin(),
    ],
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "src"),
        "@assets": path.resolve(
          import.meta.dirname,
          "..",
          "..",
          "attached_assets",
        ),
      },
      dedupe: ["react", "react-dom"],
    },
    root: path.resolve(import.meta.dirname),
    build: {
      outDir: path.resolve(import.meta.dirname, "dist/public"),
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("/node_modules/")) return;
            if (/\/(recharts|d3-[^/]+|victory-vendor)\//.test(id))
              return "charts";
            if (/\/(@radix-ui|lucide-react)\//.test(id)) return "ui";
            if (/\/(react|react-dom|scheduler)\//.test(id)) return "react";
            return;
          },
        },
      },
    },
    server: {
      port,
      strictPort: true,
      host: "0.0.0.0",
      allowedHosts: true,
      fs: {
        strict: true,
      },
    },
    preview: {
      port,
      host: "0.0.0.0",
      allowedHosts: true,
    },
  };
});
