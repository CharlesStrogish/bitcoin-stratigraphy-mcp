"""Release governance checks; no registry, GitHub or wallet access."""

import ast
import importlib.util
import json
from pathlib import Path
import tempfile
import tomllib
import unittest
from unittest.mock import patch

import yaml

ROOT = Path(__file__).resolve().parents[1]
REPOSITORY = "https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp"
SPEC = importlib.util.spec_from_file_location("sdk_release", ROOT / "scripts/sdk-release.py")
RELEASE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RELEASE)


class UniqueLoader(yaml.BaseLoader):
    """YAML 1.2-compatible string scalars, rejecting duplicate mapping keys."""


def unique_mapping(loader, node):
    result = {}
    for key, value in node.value:
        key = loader.construct_object(key)
        if key in result:
            raise ValueError(f"Duplicate YAML key: {key}")
        result[key] = loader.construct_object(value)
    return result


UniqueLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, unique_mapping)


def evaluate_gate(node):
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, ast.Compare) and len(node.ops) == 1 and isinstance(node.ops[0], ast.Eq):
        return evaluate_gate(node.left) == evaluate_gate(node.comparators[0])
    if isinstance(node, ast.BoolOp):
        values = [evaluate_gate(value) for value in node.values]
        return all(values) if isinstance(node.op, ast.And) else any(values)
    raise ValueError(f"Unsupported release gate: {ast.dump(node)}")


class TrustedPublishingTests(unittest.TestCase):
    def workflows(self):
        for registry in ("pypi", "npm"):
            text = (ROOT / f".github/workflows/publish-{registry}.yml").read_text()
            yield registry, text, yaml.load(text, Loader=UniqueLoader)

    def test_yaml_triggers_defaults_and_targets(self):
        for registry, _, workflow in self.workflows():
            with self.subTest(registry=registry):
                inputs = workflow["on"]["workflow_dispatch"]["inputs"]
                self.assertEqual(inputs["dry_run"]["type"], "boolean")
                self.assertEqual(inputs["dry_run"]["default"], "true")
                self.assertEqual(inputs["target"]["type"], "choice")
                self.assertEqual(inputs["target"]["default"], "all")
                self.assertEqual(inputs["target"]["options"], ["all", "sdk", "agent-yield"] if registry == "npm"
                                 else ["all", "bitcoin-stratigraphy-enterprise", "bitcoin-stratigraphy-mcp-client"])
                self.assertEqual(workflow["on"]["push"]["tags"], [f"{registry}-v*"])
                self.assertEqual(workflow["concurrency"]["cancel-in-progress"], "false")

    def test_only_publisher_jobs_can_request_oidc(self):
        for registry, text, workflow in self.workflows():
            self.assertEqual(workflow["permissions"], {"contents": "read"})
            self.assertNotIn("permissions", workflow["jobs"]["build"])
            self.assertEqual(text.count("id-token:"), 2)
            self.assertEqual(len(workflow["jobs"]), 3)
            for name, job in workflow["jobs"].items():
                if name == "build":
                    continue
                self.assertEqual(job["permissions"], {"contents": "read", "id-token": "write"})
                self.assertEqual(job["needs"], "build")
                self.assertEqual(job["environment"]["name"], f"{registry}-publish")
                self.assertEqual(job["runs-on"], "ubuntu-latest")
                self.assertIn("github.event_name == 'push'", job["if"])
                self.assertIn("inputs.dry_run == false", job["if"])
                self.assertIn("github.repository == 'CharlesStrogish/bitcoin-stratigraphy-mcp'", job["if"])

    def test_publish_selection_truth_table(self):
        for registry, _, workflow in self.workflows():
            targets = ["sdk", "agent-yield"] if registry == "npm" else [
                "bitcoin-stratigraphy-enterprise", "bitcoin-stratigraphy-mcp-client"]
            publishers = [job for name, job in workflow["jobs"].items() if name != "build"]
            for repository in ["CharlesStrogish/bitcoin-stratigraphy-mcp", "someone/fork"]:
                for event in ["push", "workflow_dispatch"]:
                    for dry_run in [True, False]:
                        for selected in ["all", *targets]:
                            for target, job in zip(targets, publishers, strict=True):
                                expression = job["if"]
                                for key, value in {"github.repository": repository, "github.event_name": event,
                                                   "inputs.dry_run": dry_run, "inputs.target": selected}.items():
                                    expression = expression.replace(key, repr(value))
                                expression = expression.replace("&&", " and ").replace("||", " or ").replace(
                                    "false", "False")
                                actual = evaluate_gate(ast.parse(" ".join(expression.split()), mode="eval").body)
                                expected = repository.startswith("CharlesStrogish/") and (
                                    event == "push" or (not dry_run and selected in ("all", target)))
                                with self.subTest(registry=registry, event=event, target=target,
                                                  selected=selected, dry_run=dry_run, repository=repository):
                                    self.assertEqual(actual, expected)

    def test_no_static_credentials_and_no_publishing_in_build(self):
        for _, text, workflow in self.workflows():
            self.assertNotRegex(text, r"(?i)secrets\s*[.\[]|NPM_TOKEN|NODE_AUTH_TOKEN|PYPI_API_TOKEN|_authToken")
            self.assertNotRegex(json.dumps(workflow["jobs"]["build"]), r"npm publish|gh-action-pypi-publish|twine upload")
            for job in workflow["jobs"].values():
                for step in job["steps"]:
                    if step.get("uses", "").startswith("actions/checkout"):
                        self.assertEqual(step["uses"], "actions/checkout@v6")
                        self.assertEqual(step["with"]["persist-credentials"], "false")

    def test_npm_setup_and_exact_publish_directories(self):
        workflow = next(w for registry, _, w in self.workflows() if registry == "npm")
        for job in workflow["jobs"].values():
            setup, = [s for s in job["steps"] if s.get("uses", "").startswith("actions/setup-node")]
            self.assertEqual(setup["uses"], "actions/setup-node@v6")
            self.assertEqual(setup["with"]["node-version"], "24")
            self.assertEqual(setup["with"]["package-manager-cache"], "false")
        for target, directory in RELEASE.NPM_PACKAGES.items():
            job = workflow["jobs"][f"publish-{target}"]
            setup = next(s for s in job["steps"] if s.get("uses") == "actions/setup-node@v6")
            self.assertEqual(setup["with"]["registry-url"], "https://registry.npmjs.org")
            publish, = [s for s in job["steps"] if s.get("run") == "npm publish --access public --provenance"]
            self.assertEqual(publish["working-directory"], directory)
            self.assertIn(f"inputs.target == '{target}'", job["if"])
            commands = "\n".join(s.get("run", "") for s in job["steps"])
            self.assertIn("--frozen-lockfile --ignore-scripts", commands)
            self.assertIn("npm --version", commands)
            self.assertIn(f"check-npm {target}", commands)
            self.assertIn(f"rm -rf {directory}/dist", commands)
            self.assertIn(f"pnpm --dir {directory} run build", commands)

    def test_pypi_artifacts_attestations_and_selection(self):
        workflow = next(w for registry, _, w in self.workflows() if registry == "pypi")
        build = workflow["jobs"]["build"]["steps"]
        setup = next(s for s in build if s.get("uses", "").startswith("actions/setup-python"))
        self.assertEqual(setup["uses"], "actions/setup-python@v5")
        self.assertEqual(setup["with"]["python-version"], "3.12")
        for target, name in [("enterprise", "bitcoin-stratigraphy-enterprise"),
                             ("mcp-client", "bitcoin-stratigraphy-mcp-client")]:
            job = workflow["jobs"][f"publish-{target}"]
            self.assertIn(f"inputs.target == '{name}'", job["if"])
            download, publish = job["steps"]
            self.assertEqual(download["uses"], "actions/download-artifact@v4")
            self.assertEqual(download["with"], {"name": f"dist-{target}", "path": f"dist-{target}/"})
            self.assertEqual(publish["uses"], "pypa/gh-action-pypi-publish@release/v1")
            self.assertEqual(publish["with"], {"packages-dir": f"dist-{target}/", "attestations": "true"})
            upload = next(s for s in build if s.get("uses") == "actions/upload-artifact@v4"
                          and s["with"]["name"] == f"dist-{target}")
            self.assertEqual(upload["with"]["path"], f"dist-{target}/")
            self.assertIn(f"inputs.target == '{name}'", upload["if"])
            commands = "\n".join(s.get("run", "") for s in build)
            self.assertIn(f"build-python {target} dist-{target}", commands)
            self.assertIn(f"twine check --strict dist-{target}/*", commands)

    def test_all_four_manifest_identities_versions_readmes_and_licenses(self):
        names = {"sdk/typescript": "@bitcoin-stratigraphy/sdk",
                 "sdk/agent-yield": "@bitcoinstratigraphy/agent-yield",
                 "sdk/python": "bitcoin-stratigraphy-enterprise",
                 "sdk/python/mcp-client": "bitcoin-stratigraphy-mcp-client"}
        for directory, name in names.items():
            source = ROOT / directory
            npm = (source / "package.json").exists()
            data = json.loads((source / "package.json").read_text()) if npm else tomllib.loads(
                (source / "pyproject.toml").read_text())["project"]
            with self.subTest(package=name):
                self.assertEqual(data["name"], name)
                self.assertRegex(data["version"], r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
                self.assertEqual(data["license"], "(AGPL-3.0-only OR LicenseRef-Commercial)" if npm
                                 else "AGPL-3.0-only OR LicenseRef-Commercial")
                readme = (source / "README.md").read_text()
                self.assertGreater(len(readme), 100)
                self.assertIn(name if npm else name.replace("-", "_"), readme)
                self.assertTrue((source / "LICENSE.md").is_file())
                if npm:
                    self.assertEqual(data["repository"], {"type": "git", "url": f"git+{REPOSITORY}.git",
                                                         "directory": directory})
                    self.assertEqual(data["publishConfig"]["access"], "public")
                    self.assertNotIn("private", data)
                    self.assertIn("dist", data["files"])
                    self.assertTrue(all(p in ["dist", "README.md", "LICENSE", "LICENSE.md"] for p in data["files"]))
                    self.assertTrue(data["main"].startswith("./dist/"))
                    self.assertTrue(data["types"].startswith("./dist/"))
                    self.assertTrue(data["exports"])
                else:
                    self.assertEqual(data["readme"], "README.md")
                    self.assertEqual(data["urls"]["Repository"], REPOSITORY)
                    self.assertEqual(data["urls"]["Source"], f"{REPOSITORY}/tree/main/{directory}")

    def test_yaml_duplicate_keys_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            yaml.load("permissions: {}\npermissions: {}\n", Loader=UniqueLoader)


class DistributionGuardTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        source = self.root / "sdk/typescript"
        source.mkdir(parents=True)
        self.package = {"name": "@bitcoin-stratigraphy/sdk", "version": "0.1.0",
                        "main": "./dist/index.js", "types": "./dist/index.d.ts",
                        "exports": {".": {"import": "./dist/index.js", "types": "./dist/index.d.ts"}}}
        (source / "package.json").write_text(json.dumps(self.package))
        self.names = ["package.json", "README.md", "LICENSE.md", "dist/index.js", "dist/index.d.ts"]
        for name in self.names[1:]:
            file = source / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text("fixture")
        self.report = self.root / "pack.json"

    def check(self, names=None, **overrides):
        report = {**self.package, "size": 100, "unpackedSize": 200,
                  "files": [{"path": p} for p in (names or self.names)], **overrides}
        self.report.write_text(json.dumps([report]))
        with patch.object(RELEASE, "ROOT", self.root):
            RELEASE.check_npm("sdk", self.report)

    def test_clean_pack_is_accepted(self):
        self.check()

    def test_tests_secrets_and_junk_are_rejected(self):
        for name in ["dist/test/key.js", "dist/leak.test.js", ".env", "dist/key.pem", "../escape.js", "src/index.ts"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.check([*self.names, name])

    def test_missing_export_and_wrong_identity_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "Unpacked export"):
            self.check([p for p in self.names if p != "dist/index.d.ts"])
        with self.assertRaisesRegex(ValueError, "identity"):
            self.check(name="@wrong/scope")

    def test_runtime_staging_never_edits_sdk_sources(self):
        function = (ROOT / "scripts/sdk-release.py").read_text()
        self.assertIn('with tempfile.TemporaryDirectory(prefix="sdk-release-")', function)
        self.assertIn('shutil.copytree(package, destination', function)
        self.assertNotIn("shutil.rmtree(source", function)


if __name__ == "__main__":
    unittest.main()
