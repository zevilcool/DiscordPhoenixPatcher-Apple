#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Package only the direct loader sources, installer and notices."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
from direct_loader import VERSION

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("vp_zip", ROOT / "scripts/zip-directory.py")
zipper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(zipper)


def package(output):
    output = Path(output).absolute()
    if output.suffix != ".zip" or output.exists() or output.is_symlink():
        raise ValueError("Choose a new .zip output path")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="vp-direct-package-") as temporary:
        staging = Path(temporary)
        destination = staging / ("Vencord-Phoenix-direct-loader-" + VERSION)
        files = {"Install-Direct-Loader.command": "Install-Direct-Loader.command",
                 "scripts/direct_loader.py": "scripts/direct_loader.py",
                 "data/direct-access-gate.json": "data/direct-access-gate.json",
                 "native/VPLoader.c": "native/VPLoader.c", "native/ACCEPTANCE.md": "native/ACCEPTANCE.md",
                 "DIRECT-LOADER.md": "README.md", "LICENSE": "LICENSE", "NOTICE": "NOTICE",
                 "MAC-TEST-RESULTS-0.0.9.md": "MAC-TEST-RESULTS-0.0.9.md",
                 "MAC-TEST-RESULTS-0.0.10.md": "MAC-TEST-RESULTS-0.0.10.md",
                 "provenance.json": "provenance.json"}
        hashes = {}
        for source, target in files.items():
            path = destination / target
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / source, path)
            path.chmod(0o755 if target.endswith(".command") else 0o644)
            hashes[target] = hashlib.sha256(path.read_bytes()).hexdigest()
        (destination / "SOURCE-MANIFEST.json").write_text(json.dumps({
            "schemaVersion": 1, "version": VERSION, "kind": "direct-loader-source-installer",
            "macOSCompilationVerified": False, "bootstrapObserved": False,
            "nativeHooksVerified": False, "verifiedPhoenixPlugins": 0,
            "clientRolloutGatePatchIncluded": True, "clientRolloutGateVerifiedInPhoenix": False,
            "runtimeDependencies": [], "files": hashes}, indent=2) + "\n")
        zipper.archive_directory(staging, output)
    checksum = hashlib.sha256(output.read_bytes()).hexdigest()
    with Path(str(output) + ".sha256").open("x") as stream:
        stream.write(checksum + "  " + output.name + "\n")
    print(str(output))
    print(checksum)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output")
    package(parser.parse_args().output)
