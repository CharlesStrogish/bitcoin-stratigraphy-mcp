# SDK trusted publishing — maintainer runbook

No registry or GitHub push was performed to create these workflows. Registry
configuration below is a **manual prerequisite**, not something CI provisions.
Never add registry tokens or other stored secrets to these workflows.

## Repository and package identities

`git remote get-url origin` returns the Replit transport mirror:
`https://github.replit.internal/charlesstrogish/bitcoin-stratigraphy-mcp.git`.
GitHub's public repository API confirms the canonical, public repository:
**`CharlesStrogish/bitcoin-stratigraphy-mcp`**,
`https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp.git`.
Use that exact case in publisher forms. npm manifests use the canonical
`git+https://` URL and each package's `repository.directory`.

| Registry | Exact package | Version | Source directory |
| --- | --- | --- | --- |
| PyPI | `bitcoin-stratigraphy-enterprise` | `0.2.0` | `sdk/python` |
| PyPI | `bitcoin-stratigraphy-mcp-client` | `0.1.0` | `sdk/python/mcp-client` |
| npm | `@bitcoin-stratigraphy/sdk` | `0.1.0` | `sdk/typescript` |
| npm | `@bitcoinstratigraphy/agent-yield` | `0.4.0` | `sdk/agent-yield` |

**These are two different npm scopes.** Retain the hyphen in
`@bitcoin-stratigraphy/sdk`; do not insert one in `@bitcoinstratigraphy/agent-yield`.
The publishing account must have publishing rights in both scopes.

## 1. Protect the GitHub environments

At `https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp/settings/environments`,
create these exact environment names:

| Environment | Authorized workflow | Allowed release tags |
| --- | --- | --- |
| `pypi-publish` | `.github/workflows/publish-pypi.yml` | `pypi-v*` |
| `npm-publish` | `.github/workflows/publish-npm.yml` | `npm-v*` |

Add required maintainer reviewers, prevent self-review where supported, and
disable administrator bypass where supported. Restrict deployments to `main`
and the matching release-tag pattern (select branch/tag rules separately).
Protect `main` and both release-tag patterns with repository rulesets; require
review for workflow, release-script and SDK manifest changes. Keep this repository
public for npm provenance. Both workflows use GitHub-hosted Ubuntu runners.

No environment secrets are needed. Only publish jobs have `id-token: write`;
build jobs inherit only `contents: read`. Checkouts disable persisted credentials.
Publisher jobs are also gated to the canonical repository, not forks.

## 2. PyPI Pending Publishers

Sign in as the intended owner with account 2FA enabled. At
`https://pypi.org/manage/account/publishing/`, add **two** GitHub Pending Publishers:

| Form field | Enterprise | MCP client |
| --- | --- | --- |
| PyPI project name | `bitcoin-stratigraphy-enterprise` | `bitcoin-stratigraphy-mcp-client` |
| Owner | `CharlesStrogish` | `CharlesStrogish` |
| Repository name | `bitcoin-stratigraphy-mcp` | `bitcoin-stratigraphy-mcp` |
| Workflow name | `publish-pypi.yml` | `publish-pypi.yml` |
| Environment name | `pypi-publish` | `pypi-publish` |

Enter the workflow **filename only**, including `.yml`. Versions are `0.2.0`
and `0.1.0` respectively; versions are distribution metadata, not publisher-form
fields. Pending Publishers create new projects on first successful publication.
If either project already exists, its owner must add the same values under that
project's **Publishing** settings instead. Name availability and account authority
have not been established by the offline checks.

The build job runs target SDK tests, creates wheel + sdist in `dist-enterprise/`
or `dist-mcp-client/`, checks content and metadata, runs `twine check --strict`,
then uploads separate immutable Actions artifacts. Publish jobs download only
their matching artifact. `pypa/gh-action-pypi-publish@release/v1` obtains OIDC
credentials and produces **PEP 740 attestations** (`attestations: true`).
Do not describe PEP 740 as an independently certified SLSA level.

## 3. npm seed and Trusted Publisher configuration

On npmjs.com, confirm ownership or membership with publishing permission in
**both** scopes above, and enable account 2FA.

If a package does not yet exist, npm requires a **one-time human seed publish**
before a Trusted Publisher can be attached. This is a separate, explicitly
authorized maintainer release, **not** part of the local dry-run work:

1. Review the dry-run contents and the release version.
2. On the maintainer's trusted machine, use interactive `npm login` with browser
   authentication/2FA. Do not copy login credentials into CI, GitHub, or Replit.
3. Build the selected SDK with pnpm, then run `npm publish --access public` from
   its exact source directory in the table. Complete npm's interactive 2FA flow.
   If the package already exists, skip this seed.
4. Seed publication consumes that version permanently. A subsequent workflow
   release needs a reviewed **new version**, not a retry of the seed version.
   No version was bumped automatically for this setup.

For **each package**, open npmjs.com → package → Settings → Trusted publishing
→ GitHub Actions and enter:

| Form field | Both packages |
| --- | --- |
| Organization or user | `CharlesStrogish` |
| Repository | `bitcoin-stratigraphy-mcp` |
| Workflow filename | `publish-npm.yml` |
| Environment name | `npm-publish` |
| Allowed actions | Enable **direct `npm publish`** |

If offered a stage-only default, explicitly enable direct publishing: these
workflows run `npm publish`, not `npm stage publish`. No dist-tag management
permission is needed. Current npm documentation gives newly created publishers
two days to complete their first successful publish; recreate an expired
configuration rather than introducing token authentication.

Then select package Settings → Publishing access →
**“Require two-factor authentication and disallow tokens”** and save. OIDC
continues to work with tokens disallowed. Remove obsolete automation tokens
through the npm account UI; never put them in these workflows.

Each npm publish job uses Node 24, checks npm CLI **>=11.5.1**, disables setup-node
package-manager caching, installs the frozen pnpm lockfile without dependency
lifecycle scripts, rebuilds from clean output, inspects the pack list, and runs
`npm publish --access public --provenance` in the selected directory.
Provenance requires a public source repository and public package and is created
only during an actual GitHub release; a local pack check cannot prove OIDC or
produce registry provenance.

## 4. Safe checks, then an explicitly approved release

After a separately approved GitHub push, run either workflow manually on `main`:
select the target, **leave `dry_run` checked (default true)**, and inspect the
build job. No publisher job should start. For npm, choose `sdk` or `agent-yield`;
for PyPI choose the exact package name. `all` validates both packages.

Only after reviewing artifacts and configuring the publisher/environment:
run manually with the desired target and `dry_run` **unchecked**, then approve
the environment. Alternatively, an approved push of `pypi-v*` or `npm-v*` tags
publishes **both packages on that registry**. The tag suffix is a release label,
not a shared package version: these packages have independent versions.
Do not push a tag unless both manifest versions are unpublished and intended
for release. Runs are serialized per registry and are never cancelled mid-publish.
If one package succeeds and another fails, use the manual single-package target
to recover; immutable registry versions cannot be overwritten.

### Local packaging without registry access

With the existing build dependencies installed:

```sh
release_dir=$(mktemp -d)
trap 'rm -rf "$release_dir"' EXIT
python -m build --version
python scripts/sdk-release.py build-python enterprise "$release_dir/enterprise" --no-isolation
python scripts/sdk-release.py build-python mcp-client "$release_dir/mcp-client" --no-isolation
# If installed:
python -m twine check --strict "$release_dir"/enterprise/* "$release_dir"/mcp-client/*
pnpm --dir sdk/typescript run build
pnpm --dir sdk/agent-yield run build
(cd sdk/typescript && npm pack --dry-run --ignore-scripts --json) > "$release_dir/sdk.json"
(cd sdk/agent-yield && npm pack --dry-run --ignore-scripts --json) > "$release_dir/agent-yield.json"
python scripts/sdk-release.py check-npm sdk "$release_dir/sdk.json"
python scripts/sdk-release.py check-npm agent-yield "$release_dir/agent-yield.json"
```

The Python helper invokes `python -m build` against a temporary **allowlisted
copy** of the manifest, README, licenses and package directory, then deletes
the copy. This is intentional: setuptools otherwise auto-includes MCP test files
in its sdist. No SDK runtime or build-backend changes are needed. Both the sdist
and wheel are checked for complete, byte-identical runtime sources, metadata,
README and license, and for accidental tests, credentials or checkout junk.
Without `--no-isolation`, CI uses build's isolated Python environment.

The npm inspection disables lifecycle scripts only because an explicit clean
build already ran; real publication retains the package's existing prepack
behavior. No exports, names, licensing terms, dependencies or SDK behavior were
changed. Do not use `npm whoami` as an OIDC readiness test.

## References

- [npm Trusted Publishers and provenance](https://docs.npmjs.com/trusted-publishers/)
- [PyPI publisher setup](https://docs.pypi.org/trusted-publishers/adding-a-publisher/)
- [PyPI pending publishers](https://docs.pypi.org/trusted-publishers/creating-a-project-through-oidc/)
- [PyPI publishing action](https://github.com/pypa/gh-action-pypi-publish)
