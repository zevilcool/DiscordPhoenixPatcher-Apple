# SPDX-License-Identifier: GPL-3.0-or-later
"""Validate and stage the private draft runtime, then compile the native UI."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import struct


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def validate_payload(root, version):
    payload = root / "native-payload"
    if payload.is_symlink() or not payload.is_dir():
        raise ValueError("Use the complete native integration installer with its bundled runtime")
    manifest_path = payload / "manifest.json"
    if not manifest_path.is_file() or manifest_path.is_symlink() or manifest_path.stat().st_size > 65536:
        raise ValueError("Use the complete native integration installer with its bundled runtime")
    manifest = json.loads(manifest_path.read_text())
    if manifest.get("version") != version or manifest.get("schemaVersion") != 1 or manifest.get("jitless") is not True:
        raise ValueError("The native runtime manifest does not match this installer")
    files = manifest.get("files")
    required = {"node", "NODE-LICENSE", "port/dist/appkit-host.js", "port/dist/appkit-smoke.js",
                "port/package.json", "port/build-manifest.json", "port/data/rules.json", "port/LICENSE", "port/NOTICE"}
    if not isinstance(files, dict) or not required.issubset(files) or not len(files) <= 256:
        raise ValueError("The native runtime payload is incomplete")
    actual = set()
    for parent, directories, names in os.walk(payload, followlinks=False):
        for name in directories + names:
            location = Path(parent) / name
            mode = location.lstat().st_mode
            if stat.S_ISDIR(mode):
                continue
            if not stat.S_ISREG(mode) or location.stat().st_nlink != 1:
                raise ValueError("Native runtime files must be regular unlinked files")
            actual.add(location.relative_to(payload).as_posix())
    if actual != set(files) | {"manifest.json"}:
        raise ValueError("Unexpected native runtime payload files")
    for name, expected in files.items():
        path = PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts or path.as_posix() != name or not re.fullmatch(r"[a-f0-9]{64}", str(expected)):
            raise ValueError("Invalid native runtime manifest entry")
        location = payload.joinpath(*path.parts)
        if digest(location) != expected:
            raise ValueError("Native runtime file checksum mismatch: " + name)
    with (payload / "node").open("rb") as stream:
        header = stream.read(32)
    if len(header) != 32 or struct.unpack_from("<II", header) != (0xfeedfacf, 0x0100000c) or struct.unpack_from("<I", header, 12)[0] != 2:
        raise ValueError("The bundled runtime is not ARM64 macOS")
    return payload, manifest


def prepare_native(root, staged, work, run, version, build_id, install_name):
    payload, manifest = validate_payload(root, version)
    resources = staged / "Contents/Resources/VencordPhoenix"
    shutil.copytree(payload / "port", resources)
    shutil.copyfile(payload / "NODE-LICENSE", resources / "NODE-LICENSE")
    helper = staged / "Contents/Helpers/VencordPhoenixHost"
    helper.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(payload / "node", helper)
    helper.chmod(0o755)
    common = ["-Wall", "-Wextra", "-Werror", "-arch", "arm64", "-mmacosx-version-min=13.0", "-fvisibility=hidden",
              '-DVP_BUILD_ID="' + build_id + '"']
    objects = []
    for name in ["VPLoader.c", "VPDraftAdapter.mm", "VPHostProcess.mm", "VPIntegration.mm"]:
        target = work / (name + ".o")
        language = ["-std=c11", "-DVP_NATIVE_INTEGRATION"] if name.endswith(".c") else ["-std=c++17", "-fobjc-arc"]
        run("/usr/bin/xcrun", ["clang" if name.endswith(".c") else "clang++", *language, *common, "-c", root / "native" / name, "-o", target])
        objects.append(target)
    library = staged / "Contents/Frameworks/libVencordPhoenix.dylib"
    run("/usr/bin/xcrun", ["clang++", "-dynamiclib", *common, "-install_name", install_name, *objects,
        "-framework", "AppKit", "-framework", "Foundation", "-o", library])
    return {"nativeIntegrationIncluded": True, "nativeAdapter": "appkit-plain-draft",
            "runtimeOriginalSHA256": manifest["files"]["node"], "runtimeVersion": manifest["nodeVersion"],
            "runtimeJitless": True, "candidatePlugins": ["ClearURLs", "SendTimestamps", "Unindent"]}
