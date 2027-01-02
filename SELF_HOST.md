# Self-hosting (AGPLv3 exit ramp)

Runs the API server, including the seven x402 guard routes, on your own machine.
Licensed `AGPL-3.0-only OR LicenseRef-Commercial`: if you offer a modified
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

## Limits of this image

- **Database schema is not provisioned.** The guard routes and discovery
  documents work against the empty database. L402, escrow, credit and other
  database-backed routes do not until you create the schema from
  `lib/db/src/schema`.
- **No Python runtime.** OpenTimestamps anchoring, escrow and the Python audit
  worker are unavailable.
- **Clearing is off** (`CLEARING_GENESIS=off`): the proving key is not included.
- Files written at runtime (including stratum observations) are lost when the
  container is recreated. Set `STRATUM_LOG_PATH` to a mounted volume to keep them.
- Public URLs inside responses still name `bitcoinstratigraphy.com`.
