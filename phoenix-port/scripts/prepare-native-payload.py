#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Prepare the pinned official runtime and built plugin host for the Mac installer."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import struct
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
NODE = "node-v24.24.0-darwin-arm64"
ARCHIVE_SHA256 = "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14"
URL = "https://nodejs.org/download/release/v24.24.0/" + NODE + ".tar.gz"


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def prepare(output, cache):
    if output.exists() or output.is_symlink():
        raise ValueError("Choose a new native payload directory")
    if not (ROOT / "dist/appkit-host.js").is_file():
        raise ValueError("Build the plugin host with node scripts/build.mjs --dev first")
    cache.parent.mkdir(parents=True, exist_ok=True)
    if not cache.exists():
        with urllib.request.urlopen(URL, timeout=30) as response, cache.open("xb") as destination:
            total = 0
            while chunk := response.read(1024 * 1024):
                total += len(chunk)
                if total > 96 * 1024 * 1024:
                    raise ValueError("Unexpected Node.js archive size")
                destination.write(chunk)
    if digest(cache) != ARCHIVE_SHA256:
        raise ValueError("The official Node.js archive checksum does not match")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".vp-payload-", dir=output.parent) as temporary:
        stage = Path(temporary) / "payload"
        stage.mkdir()
        with tarfile.open(cache, "r:gz") as archive:
            for name, target in [(NODE + "/bin/node", "node"), (NODE + "/LICENSE", "NODE-LICENSE")]:
                entries = [entry for entry in archive if entry.name == name]
                if len(entries) != 1 or not entries[0].isfile() or not 1 <= entries[0].size <= 256 * 1024 * 1024:
                    raise ValueError("Unexpected runtime archive entry")
                with archive.extractfile(entries[0]) as source, (stage / target).open("xb") as destination:
                    shutil.copyfileobj(source, destination, 1024 * 1024)
        with (stage / "node").open("rb") as stream:
            header = stream.read(32)
        if len(header) != 32 or struct.unpack_from("<II", header) != (0xfeedfacf, 0x0100000c) or struct.unpack_from("<I", header, 12)[0] != 2:
            raise ValueError("Expected the official thin ARM64 macOS runtime")
        (stage / "node").chmod(0o755)
        port = stage / "port"
        for file in (ROOT / "dist").rglob("*.js"):
            target = port / file.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(file, target)
        for name in ["package.json", "build-manifest.json", "LICENSE", "NOTICE", "provenance.json", "data/rules.json"]:
            target = port / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, target)
        files = {path.relative_to(stage).as_posix(): digest(path) for path in sorted(stage.rglob("*")) if path.is_file()}
        (stage / "manifest.json").write_text(json.dumps({
            "schemaVersion": 1, "version": json.loads((ROOT / "package.json").read_text())["version"],
            "nodeVersion": "v24.24.0", "archiveURL": URL, "archiveSHA256": ARCHIVE_SHA256,
            "jitless": True, "files": files, "nativeHooksVerified": False
        }, indent=2) + "\n")
        stage.rename(output)
    print(str(output))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "native-payload")
    parser.add_argument("--cache", type=Path, required=True)
    args = parser.parse_args()
    prepare(args.output.absolute(), args.cache.absolute())
