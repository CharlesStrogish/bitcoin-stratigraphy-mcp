# Self-hosted Bitcoin Stratigraphy API (AGPL-3.0-only OR commercial).
# Base image pinned by digest; dependencies pinned by pnpm-lock.yaml.
ARG NODE_IMAGE=node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

FROM ${NODE_IMAGE} AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.34.7 --activate
COPY . .
RUN pnpm install --frozen-lockfile --filter "@workspace/api-server..."
RUN SKIP_CLEARING_GENESIS=1 NODE_ENV=production pnpm --filter @workspace/api-server run build

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5000 CLEARING_GENESIS=off
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "artifacts/api-server/dist/index.mjs"]
