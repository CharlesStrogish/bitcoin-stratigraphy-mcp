# Stateless Guard & Verification Self-Host Edition

> **WARNING: set `X402_PAY_TO` in production.** If it is unset or empty, payment
> is not enforced and all seven guard routes are served free to anyone who can
> reach the port.

## Scope: read this first

**Covered**

- The TypeScript API server.
- The seven x402 V2 guard routes.
- The verification rails (discovery, signed receipts and their verification).
- `NOSTR_PUBLISHING=off` by default.

**Excluded from this container image**

- **Database-backed routes.** No database schema is created, so L402, escrow,
  credit and other routes that need tables do not work.
- **Python features**, including OpenTimestamps anchoring, escrow and the Python
  audit worker.
- **Clearing contracts** and the clearing proving key (`CLEARING_GENESIS=off`).

"Stateless" means there is no provisioned database state. The server still needs
a `DATABASE_URL` to boot (the compose file supplies an empty Postgres), and some
routes write local files that are lost when the container is recreated.

Runs on your own machine. Licensed `AGPL-3.0-only OR LicenseRef-Commercial`: if you offer a modified
version over a network, AGPL requires you to offer its source.

## Run

```sh
cp .env.selfhost.example .env.selfhost   # then fill in your own values
docker build -t bitcoin-stratigraphy-api:selfhost .
docker compose --env-file .env.selfhost -f docker-compose.selfhost.yml up -d
curl http://127.0.0.1:5000/health
```

The port is bound to `127.0.0.1` only. Put your own TLS reverse proxy in front
before exposing it.

## Verify what you built

```sh
sha256sum -c BUILD_CHECKSUMS.sha256       # Dockerfile, lockfile and SBOM
docker image inspect --format '{{.Id}}' bitcoin-stratigraphy-api:selfhost
npm run sbom:generate && git diff --exit-code sbom.cdx.json BUILD_CHECKSUMS.sha256
```

The base image is pinned by digest and dependencies by `pnpm-lock.yaml`
(`pnpm install --frozen-lockfile`). Image IDs include build timestamps, so two
builds of the same sources need not have the same ID. `sbom.cdx.json`
(CycloneDX 1.5) lists every package in the workspace lockfile, which is a
superset of what the image installs; it does not list the base image's OS
packages.

## Outbound connections

No analytics are added by this kit. The server does contact:

- the x402 facilitator(s) (PayAI by default), at boot and for each payment;
- public Nostr relays, unless `NOSTR_PUBLISHING=off` (the default in the example
  file). Request-driven features that publish receipts may still use relays;
- public data and OpenTimestamps services used by individual features.

Restrict egress at your firewall if you need a hard guarantee.

## Other limits

- Set `STRATUM_LOG_PATH` to a mounted volume to keep stratum observations.
- Public URLs inside responses still name `bitcoinstratigraphy.com`.
