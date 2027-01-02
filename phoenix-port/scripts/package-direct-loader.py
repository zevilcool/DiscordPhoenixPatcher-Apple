#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Package the native integration, pinned runtime, complete sources and notices."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
from direct_loader import VERSION
from native_build import digest, validate_payload

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("vp_zip", ROOT / "scripts/zip-directory.py")
zipper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(zipper)


def package(output, ci_evidence):
    output = Path(output).absolute()
    if output.suffix != ".zip" or output.exists() or output.is_symlink():
        raise ValueError("Choose a new .zip output path")
    output.parent.mkdir(parents=True, exist_ok=True)
    payload, runtime = validate_payload(ROOT, VERSION)
    evidence = json.loads(Path(ci_evidence).read_text())
    if (evidence.get("version") != VERSION or evidence.get("conclusion") != "success" or
            not evidence.get("macOSCompilationVerified") or evidence.get("nativeHooksVerified") is not False):
        raise ValueError("A passing macOS compile and AppKit harness report is required")
    for name in runtime["files"]:
        if name.startswith("port/dist/") and digest(ROOT / name[len("port/"):]) != runtime["files"][name]:
            raise ValueError("Rebuild the native payload after changing the plugin host")
    with tempfile.TemporaryDirectory(prefix="vp-direct-package-") as temporary:
        staging = Path(temporary)
        destination = staging / ("Vencord-Phoenix-direct-loader-" + VERSION)
        files = {path.name: path.name for path in ROOT.iterdir() if path.is_file() and path.suffix in
                 (".command", ".md", ".json", ".yaml")}
        files.update({"LICENSE": "LICENSE", "NOTICE": "NOTICE"})
        files["README.md"] = "DEVELOPMENT.md"
        files["DIRECT-LOADER.md"] = "README.md"
        for directory in ("src", "native", "scripts", "tests", "data", "vendor", "companion", "native-payload"):
            for path in (ROOT / directory).rglob("*"):
                if "__pycache__" in path.parts:
                    continue
                if path.is_symlink():
                    raise ValueError("Package sources must not contain symlinks")
                if path.is_file():
                    name = path.relative_to(ROOT).as_posix()
                    files[name] = name
        hashes = {}
        for source, target in files.items():
            if not source.startswith("native-payload/") and evidence.get("files", {}).get("phoenix-port/" + source) != digest(ROOT / source):
                raise ValueError("The packaged sources differ from the passing macOS CI revision: " + source)
            path = destination / target
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / source, path)
            path.chmod(0o755 if target.endswith((".command", ".sh")) or target == "native-payload/node" else 0o644)
            hashes[target] = digest(path)
        shutil.copyfile(destination / "README.md", destination / "DIRECT-LOADER.md")
        hashes["DIRECT-LOADER.md"] = digest(destination / "DIRECT-LOADER.md")
        (destination / "MACOS-CI.json").write_text(json.dumps(evidence, indent=2) + "\n")
        hashes["MACOS-CI.json"] = digest(destination / "MACOS-CI.json")
        (destination / "SOURCE-MANIFEST.json").write_text(json.dumps({
            "schemaVersion": 1, "version": VERSION, "kind": "native-draft-integration-installer",
            "macOSCompilationVerified": True, "appkitHarnessPassed": True, "bootstrapObserved": False,
            "nativeHooksVerified": False, "verifiedPhoenixPlugins": 0,
            "clientRolloutGatePatchIncluded": True, "clientRolloutGateVerifiedInPhoenix": False,
            "nativeIntegrationIncluded": True, "runtimeJitless": True,
            "candidatePlugins": ["ClearURLs", "SendTimestamps", "Unindent"],
            "runtimeDependencies": [{"name": "Node.js", "version": runtime["nodeVersion"],
                "bundled": True, "archiveSHA256": runtime["archiveSHA256"]}], "files": hashes}, indent=2) + "\n")
        zipper.archive_directory(staging, output)
    checksum = hashlib.sha256(output.read_bytes()).hexdigest()
    with Path(str(output) + ".sha256").open("x") as stream:
        stream.write(checksum + "  " + output.name + "\n")
    print(str(output))
    print(checksum)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output")
    parser.add_argument("--ci-evidence", required=True)
    args = parser.parse_args()
    package(args.output, args.ci_evidence)
