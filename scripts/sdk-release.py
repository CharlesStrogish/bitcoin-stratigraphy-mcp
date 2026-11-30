#!/usr/bin/env python3
"""Offline SDK release staging and strict distribution-content checks (stdlib only)."""

import argparse
from email.parser import BytesParser
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parents[1]
REPO = "https://github.com/CharlesStrogish/bitcoin-stratigraphy-mcp"
PYTHON_PACKAGES = {
    "enterprise": ("sdk/python", "bitcoin_stratigraphy_enterprise"),
    "mcp-client": ("sdk/python/mcp-client", "bitcoin_stratigraphy_mcp_client"),
}
NPM_PACKAGES = {"sdk": "sdk/typescript", "agent-yield": "sdk/agent-yield"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def python_config(target):
    directory, module = PYTHON_PACKAGES[target]
    source = ROOT / directory
    config = tomllib.loads((source / "pyproject.toml").read_text())
    package = source / ("src" if target == "mcp-client" else "") / module
    return source, config["project"], package


def build_python(target, output, no_isolation=False):
    source, _, package = python_config(target)
    # Explicit publication inputs avoid setuptools' automatic sdist inclusion of
    # checkout tests/caches, without changing any SDK source or build backend.
    with tempfile.TemporaryDirectory(prefix="sdk-release-") as temporary:
        staged = Path(temporary)
        for name in ("pyproject.toml", "README.md", "LICENSE", "LICENSE.md"):
            if (source / name).is_file():
                shutil.copy2(source / name, staged / name)
        destination = staged / package.relative_to(source)
        shutil.copytree(package, destination, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        command = [sys.executable, "-m", "build", "--outdir", str(output.resolve())]
        if no_isolation:
            command.append("--no-isolation")
        subprocess.run([*command, str(staged)], check=True)
    check_python(target, output)


def check_python(target, output):
    source, project, package = python_config(target)
    artifacts = sorted(output.iterdir())
    require(len(artifacts) == 2, "Expected exactly one wheel and one sdist")
    require(sum(p.suffix == ".whl" for p in artifacts) == 1, "Missing wheel")
    require(sum(p.name.endswith(".tar.gz") for p in artifacts) == 1, "Missing sdist")
    expected = {p.relative_to(package).as_posix(): p.read_bytes()
                for p in package.rglob("*") if p.is_file()
                and "__pycache__" not in p.parts and p.suffix != ".pyc"}
    for artifact in artifacts:
        wheel = artifact.suffix == ".whl"
        if wheel:
            with zipfile.ZipFile(artifact) as archive:
                files = {p: archive.read(p) for p in archive.namelist() if not p.endswith("/")}
            metadata_paths = [p for p in files if p.endswith(".dist-info/METADATA")]
        else:
            with tarfile.open(artifact) as archive:
                require(all(p.isfile() or p.isdir() for p in archive.getmembers()), "Non-regular sdist member")
                files = {p.name.split("/", 1)[1]: archive.extractfile(p).read()
                         for p in archive.getmembers() if p.isfile()}
            metadata_paths = ["PKG-INFO"]
        for name in files:
            parts = PurePosixPath(name).parts
            require(not PurePosixPath(name).is_absolute() and ".." not in parts, f"Unsafe member: {name}")
            require(not any(p.startswith((".", "test")) or p in ("__pycache__", "node_modules", "build")
                            for p in parts), f"Unintended member: {name}")
            require(not name.endswith((".pyc", ".pem", ".key")), f"Unintended member: {name}")
        require(len(metadata_paths) == 1 and metadata_paths[0] in files, "Missing unique metadata")
        metadata = BytesParser().parsebytes(files[metadata_paths[0]])
        require(metadata["Name"] == project["name"], "Wrong package name")
        require(metadata["Version"] == project["version"], "Wrong version")
        require(metadata["License-Expression"] == project["license"], "Wrong license")
        require(f"Repository, {REPO}" in metadata.get_all("Project-URL", []), "Missing repository")
        require(metadata["Description-Content-Type"] == "text/markdown", "Missing Markdown content type")
        require(metadata.get_payload(decode=True).decode("utf-8").strip()
                == (source / "README.md").read_text().strip(), "README mismatch")
        for name, content in expected.items():
            relative = f"{package.name}/{name}"
            if not wheel and target == "mcp-client":
                relative = f"src/{relative}"
            require(files.get(relative) == content, f"Missing or changed runtime file: {relative}")
        allowed = set()
        for name in files:
            if wheel:
                valid = name.startswith(package.name + "/") or ".dist-info/" in name
            else:
                valid = (name in {"PKG-INFO", "README.md", "LICENSE", "LICENSE.md", "pyproject.toml", "setup.cfg"}
                         or name.startswith(("src/" if target == "mcp-client" else "") + package.name + "/")
                         or ".egg-info/" in name)
            require(valid, f"Unexpected file: {name}")
            if name.endswith("LICENSE.md"):
                allowed.add(name)
        require(bool(allowed), "Missing license text")
        print(json.dumps({"package": project["name"], "version": project["version"],
                          "artifact": artifact.name, "files": len(files), "bytes": artifact.stat().st_size}))


def check_npm(target, report):
    source = ROOT / NPM_PACKAGES[target]
    package = json.loads((source / "package.json").read_text())
    packed, = json.loads(report.read_text())
    require(packed["name"] == package["name"] and packed["version"] == package["version"], "Wrong npm identity")
    names = {p["path"] for p in packed["files"]}
    require({"package.json", "README.md", "LICENSE.md"} <= names, "Missing npm metadata files")
    for name in names:
        parts = PurePosixPath(name).parts
        require(not PurePosixPath(name).is_absolute() and ".." not in parts, f"Unsafe member: {name}")
        require(name in {"package.json", "README.md", "LICENSE", "LICENSE.md"}
                or (name.startswith("dist/") and name.endswith((".js", ".d.ts", ".d.ts.map", ".js.map"))),
                f"Unexpected npm file: {name}")
        require(not any(p.startswith((".", "test")) or p in ("node_modules", "__pycache__") for p in parts),
                f"Unintended npm member: {name}")
        require(".test." not in name, f"Test leaked: {name}")
        require((source / name).is_file(), f"Missing packed file: {name}")
    entries = [package["main"], package["types"]]
    for entry in package["exports"].values():
        entries.extend(entry.values())
    for entry in entries:
        require(entry.removeprefix("./") in names, f"Unpacked export: {entry}")
    print(json.dumps({"package": packed["name"], "version": packed["version"],
                      "files": len(names), "bytes": packed["size"], "unpackedBytes": packed["unpackedSize"]}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build-python", "check-python", "check-npm"))
    parser.add_argument("target")
    parser.add_argument("output", type=Path)
    parser.add_argument("--no-isolation", action="store_true")
    args = parser.parse_args()
    if args.command == "build-python":
        build_python(args.target, args.output, args.no_isolation)
    elif args.command == "check-python":
        check_python(args.target, args.output)
    else:
        check_npm(args.target, args.output)


if __name__ == "__main__":
    main()
