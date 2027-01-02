#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Build and sign the Vencord draft integration in a new copy of the pinned Phoenix app."""
import argparse
import hashlib
import importlib.util
import json
import mmap
import os
from pathlib import Path, PurePosixPath
import platform
import plistlib
import re
import secrets
import shlex
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
import zipfile

VERSION = "0.0.11"
PIN = "4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437"
APP = "Discord Development.app"
PACKAGING_METADATA = "discord-packaging.json"
EXECUTABLE = "Contents/MacOS/Discord Development"
INSTALL_NAME = "@executable_path/../Frameworks/libVencordPhoenix.dylib"
ROOT = Path(__file__).resolve().parent.parent
ACCESS_GATE_PATH = ROOT / "data/direct-access-gate.json"
_LOADER_ONLY = object()
ZERO_FILL = {1, 0xC, 0x12}


def digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else _digest(stream)


def _digest(stream):
    result = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        result.update(chunk)
    return result.hexdigest()


def load_command_plan(data):
    if len(data) < 32:
        raise ValueError("Truncated Mach-O header")
    magic, cpu, subtype, kind, count, size, _, _ = struct.unpack_from("<8I", data)
    if (magic, cpu, subtype, kind) != (0xFEEDFACF, 0x0100000C, 0, 2):
        raise ValueError("Expected the thin ARM64 Phoenix executable")
    end = 32 + size
    if not 1 <= count <= 1024 or end > len(data):
        raise ValueError("Invalid Mach-O command region")
    cursor = 32
    first_data = len(data)
    text_end = None
    signature = False
    instruction_ranges = []
    for _ in range(count):
        if cursor + 8 > end:
            raise ValueError("Truncated Mach-O command")
        command, length = struct.unpack_from("<II", data, cursor)
        if length < 8 or length % 8 or cursor + length > end:
            raise ValueError("Invalid Mach-O command length")
        if command in (0xC, 0x18 | 0x80000000, 0x1F | 0x80000000, 0x20, 0x23 | 0x80000000):
            if length < 24:
                raise ValueError("Truncated dylib command")
            name_offset, = struct.unpack_from("<I", data, cursor + 8)
            if not 24 <= name_offset < length:
                raise ValueError("Invalid dylib name offset")
            raw = bytes(data[cursor + name_offset:cursor + length])
            if b"\0" not in raw:
                raise ValueError("Unterminated dylib name")
            if raw.split(b"\0", 1)[0] == INSTALL_NAME.encode():
                raise ValueError("The direct loader is already linked")
        elif command == 0x19:
            if length < 72:
                raise ValueError("Truncated segment")
            _, _, offset, amount = struct.unpack_from("<4Q", data, cursor + 24)
            sections, = struct.unpack_from("<I", data, cursor + 64)
            if offset + amount > len(data) or 72 + sections * 80 != length:
                raise ValueError("Invalid segment or section range")
            if amount and offset:
                first_data = min(first_data, offset)
            if bytes(data[cursor + 8:cursor + 24]).rstrip(b"\0") == b"__TEXT":
                if text_end is not None or offset != 0 or amount < end:
                    raise ValueError("Invalid header text segment")
                text_end = amount
            for index in range(sections):
                section = cursor + 72 + index * 80
                _, amount_in_section, section_offset = struct.unpack_from("<QQI", data, section + 32)
                attributes, = struct.unpack_from("<I", data, section + 64)
                if attributes & 0xFF in ZERO_FILL or not amount_in_section:
                    continue
                if section_offset < offset or section_offset + amount_in_section > offset + amount:
                    raise ValueError("Section is outside its file segment")
                if section_offset < end:
                    raise ValueError("Section overlaps Mach-O commands")
                if attributes & 0x80000400 and struct.unpack_from("<I", data, cursor + 60)[0] & 4:
                    instruction_ranges.append((section_offset, section_offset + amount_in_section))
                first_data = min(first_data, section_offset)
        elif command == 0x1D:
            if length != 16 or signature:
                raise ValueError("Invalid code signature command")
            offset, amount = struct.unpack_from("<II", data, cursor + 8)
            if not amount or offset < end or offset + amount > len(data):
                raise ValueError("Invalid signature range")
            signature = True
            first_data = min(first_data, offset)
        cursor += length
    encoded = INSTALL_NAME.encode("ascii") + b"\0"
    length = (24 + len(encoded) + 7) & ~7
    if cursor != end or text_end is None or not signature or end + length > min(text_end, first_data):
        raise ValueError("No verified header padding for the direct loader")
    if any(data[end:end + length]):
        raise ValueError("Loader command would overwrite nonzero header data")
    command = struct.pack("<6I", 0xC, length, 24, 0, 0x10000, 0x10000)
    command += encoded + bytes(length - 24 - len(encoded))
    return {"offset": end, "command": command, "count": count + 1, "size": size + length,
            "instructionRanges": instruction_ranges}


def load_access_gate():
    if not stat.S_ISREG(ACCESS_GATE_PATH.lstat().st_mode) or ACCESS_GATE_PATH.stat().st_size > 16384:
        raise ValueError("Expected the bundled client rollout patch manifest")
    return json.loads(ACCESS_GATE_PATH.read_text())


def modified_digest(data, changes):
    result = hashlib.sha256()
    cursor = 0
    with memoryview(data) as view:
        for offset, replacement in sorted(changes):
            if offset < cursor or offset + len(replacement) > len(data):
                raise ValueError("Overlapping or invalid executable patch range")
            result.update(view[cursor:offset])
            result.update(replacement)
            cursor = offset + len(replacement)
        result.update(view[cursor:])
    return result.hexdigest()


def access_gate_plan(data, manifest, expected, instruction_ranges):
    if (not isinstance(manifest, dict) or manifest.get("schemaVersion") != 1
            or manifest.get("kind") != "phoenix-client-rollout-gate" or manifest.get("architecture") != "arm64"
            or manifest.get("version") != "2.0.102043" or manifest.get("originalExecutableSHA256") != expected
            or not isinstance(manifest.get("gatePatchedExecutableSHA256"), str)
            or not re.fullmatch(r"[a-f0-9]{64}", manifest["gatePatchedExecutableSHA256"])):
        raise ValueError("Client rollout patch manifest does not match the original executable")
    patches = manifest.get("patches")
    if not isinstance(patches, list) or not 1 <= len(patches) <= 8:
        raise ValueError("Expected 1..8 pinned client rollout patches")
    changes = []
    previous_end = 0
    for entry in patches:
        if not isinstance(entry, dict):
            raise ValueError("Invalid client rollout patch entry")
        offset, before = entry.get("offset"), entry.get("before")
        if (type(offset) is not int or offset % 4 or offset < previous_end
                or not isinstance(before, str) or not re.fullmatch(r"[a-f0-9]{16}", before)
                or entry.get("after") != "20008052c0035fd6" or before == entry["after"]
                or not any(start <= offset and offset + 8 <= end for start, end in instruction_ranges)):
            raise ValueError("Invalid client rollout patch range or replacement")
        if data[offset:offset + 8] != bytes.fromhex(before):
            raise ValueError("Original client rollout evaluator bytes do not match")
        changes.append((offset, bytes.fromhex(entry["after"])))
        previous_end = offset + 8
    if modified_digest(data, changes) != manifest["gatePatchedExecutableSHA256"]:
        raise ValueError("Client rollout patch result does not match its expected SHA-256")
    return changes


def patch_executable(path, expected=None, *, access_gate=_LOADER_ONLY):
    path = Path(path)
    expected = PIN if expected is None else expected
    if not stat.S_ISREG(path.lstat().st_mode) or digest(path) != expected:
        raise ValueError("Expected the original, unmodified Phoenix 2.0.102043 executable")
    with path.open("r+b") as stream, mmap.mmap(stream.fileno(), 0) as data:
        plan = load_command_plan(data)
        start, command = plan["offset"], plan["command"]
        gate_changes = access_gate_plan(data, access_gate, expected, plan["instructionRanges"]) if access_gate is not _LOADER_ONLY else []
        changes = [(start, command), (16, struct.pack("<2I", plan["count"], plan["size"]))] + gate_changes
        expected_result = modified_digest(data, changes)
        for offset, replacement in changes:
            data[offset:offset + len(replacement)] = replacement
        data.flush()
        os.fsync(stream.fileno())
        if hashlib.sha256(data).hexdigest() != expected_result:
            raise ValueError("Combined loader and client rollout patches failed verification")
    return {"originalExecutableSHA256": expected, "loadCommand": INSTALL_NAME,
            "loadCommandOffset": start, "loadCommandSize": len(command),
            "unsignedPatchedExecutableSHA256": expected_result,
            "clientRolloutGatePatched": bool(gate_changes), "clientRolloutGateOffsets": [offset for offset, _ in gate_changes],
            "clientRolloutGateVerifiedInPhoenix": False}


def extract_original(archive_path, directory):
    with zipfile.ZipFile(archive_path) as archive:
        entries = archive.infolist()
        if len(entries) > 10000 or sum(info.file_size for info in entries) > 2 * 1024 ** 3:
            raise ValueError("Unexpected Phoenix archive size")
        names = set()
        for info in entries:
            path = PurePosixPath(info.filename)
            mode = info.external_attr >> 16
            if (path.is_absolute() or ".." in path.parts or not path.parts
                    or "\\" in info.filename or path.as_posix() in names or info.flag_bits & 1
                    or info.filename.rstrip("/") != path.as_posix()
                    or stat.S_IFMT(mode) not in (0, stat.S_IFREG, stat.S_IFDIR)):
                raise ValueError("Archive contains an unsafe or duplicate entry")
            if info.filename == PACKAGING_METADATA:
                if info.is_dir() or stat.S_IFMT(mode) not in (0, stat.S_IFREG) or info.file_size > 64 * 1024:
                    raise ValueError("Expected a small regular discord-packaging.json metadata file")
            elif path.parts[0] != APP:
                raise ValueError("Archive contains an unexpected entry outside the Phoenix app")
            names.add(path.as_posix())
        for info in entries:
            if info.filename == PACKAGING_METADATA:
                continue
            target = directory.joinpath(*PurePosixPath(info.filename).parts)
            if info.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info) as source, target.open("xb") as destination:
                shutil.copyfileobj(source, destination, 1024 * 1024)
            target.chmod(0o755 if info.external_attr >> 16 & 0o111 else 0o644)
    return directory / APP


def validate_tree(root):
    for parent, directories, files in os.walk(root, followlinks=False):
        for name in directories + files:
            path = Path(parent) / name
            mode = path.lstat().st_mode
            if stat.S_ISLNK(mode):
                if os.path.isabs(os.readlink(path)) or root not in path.resolve(strict=True).parents:
                    raise ValueError("App contains a link outside its own bundle")
            elif not (stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
                raise ValueError("App contains a special file")


def execute(program, arguments):
    environment = None
    if Path(program).name == "VencordPhoenixHost":
        environment = {"HOME": str(Path.home()), "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8"}
    result = subprocess.run([str(program), *map(str, arguments)], capture_output=True, timeout=180, env=environment)
    if result.returncode:
        raise ValueError(Path(program).name + " failed: " + result.stderr.decode(errors="replace")[-1200:].strip())
    return result.stdout, result.stderr


def signature(path, run=execute):
    out, err = run("/usr/bin/codesign", ["--display", "--verbose=4", path])
    text = (out + b"\n" + err).decode(errors="replace")
    flags = re.search(r"^CodeDirectory .*\bflags=0x([a-fA-F0-9]+)", text, re.M)
    team = re.search(r"^TeamIdentifier=([A-Z0-9]{10})$", text, re.M)
    if not flags or not int(flags[1], 16) & 0x10000 or int(flags[1], 16) & 2 or not team:
        raise ValueError("Direct loading requires hardened signatures with an Apple Team ID")
    return team[1]


def safe_entitlements(original):
    if not isinstance(original, dict):
        raise ValueError("Expected an entitlement dictionary")
    blocked = {"com.apple.security.cs.disable-library-validation",
               "com.apple.security.cs.allow-dyld-environment-variables",
               "com.apple.security.get-task-allow", "com.apple.security.cs.debugger",
               "com.apple.security.application-groups"}
    kept = {key: value for key, value in original.items()
            if key.startswith("com.apple.security.") and key not in blocked}
    return kept, sorted(set(original) - set(kept))


def code_objects(app):
    files, bundles = [], []
    for parent, directories, names in os.walk(app, followlinks=False):
        base = Path(parent)
        for name in names:
            path = base / name
            if path.is_symlink():
                continue
            with path.open("rb") as stream:
                magic = stream.read(4)
            if magic in (b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe", b"\xca\xfe\xba\xbe", b"\xca\xfe\xba\xbf"):
                files.append(path)
        for name in directories:
            path = base / name
            if not path.is_symlink() and path.suffix in (".app", ".framework", ".xpc", ".bundle"):
                bundles.append(path)
    return sorted(set(files + bundles), key=lambda path: (-len(path.parts), str(path)))


def sign_object(path, identity, work, run=execute, original=True):
    removed = []
    arguments = ["--force", "--sign", identity, "--options", "runtime"]
    if original:
        data, _ = run("/usr/bin/codesign", ["--display", "--entitlements", ":-", path])
        entitlements, removed = safe_entitlements(plistlib.loads(data) if data.strip() else {})
    else:
        entitlements = {}
    target = work / "signing-entitlements.plist"
    target.write_bytes(plistlib.dumps(entitlements))
    arguments += ["--entitlements", target]
    run("/usr/bin/codesign", [*arguments, path])
    run("/usr/bin/codesign", ["--verify", "--strict", path])
    return signature(path, run), removed


def native_builder():
    spec = importlib.util.spec_from_file_location("vp_native_build", ROOT / "scripts/native_build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def build_app(source, output, identity, run=execute, *, native=False):
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise ValueError("The direct loader must be built on an Apple silicon Mac outside Rosetta")
    if not re.fullmatch(r"[a-fA-F0-9]{40}", identity):
        raise ValueError("Select the SHA-1 identifier of an Apple signing identity; ad hoc signing is unsupported here")
    source, output = Path(source).expanduser().absolute(), Path(output).expanduser().absolute()
    if source.is_symlink() or not (source.is_dir() and source.suffix == ".app" or source.is_file() and source.suffix == ".zip"):
        raise ValueError("Choose the original Phoenix app or its original ZIP")
    if os.path.lexists(output) or not output.name.endswith(".app"):
        raise ValueError("Choose a new output .app path; existing apps are never replaced")
    if source.is_dir() and source.resolve() in output.resolve().parents:
        raise ValueError("The output app must be outside the original app")
    output.parent.mkdir(parents=True, exist_ok=True)
    run("/usr/bin/xcrun", ["--find", "clang"])
    with tempfile.TemporaryDirectory(prefix=".vp-direct-", dir=output.parent) as temporary:
        work = Path(temporary)
        if source.is_file():
            staged = extract_original(source, work)
        else:
            validate_tree(source.resolve())
            staged = work / APP
            shutil.copytree(source, staged, symlinks=True)
        if {path.name for path in staged.iterdir()} != {"Contents"}:
            raise ValueError("Unexpected files at the app bundle root")
        binary = staged / EXECUTABLE
        if digest(binary) != PIN:
            raise ValueError("This is a changed app. Choose the original Phoenix 2.0.102043 ZIP")
        info_path = staged / "Contents/Info.plist"
        info = plistlib.loads(info_path.read_bytes())
        if info.get("CFBundleIdentifier") != "com.hnc.DiscordDevelopment" or info.get("CFBundleShortVersionString") != "2.0.102043":
            raise ValueError("Unexpected original Phoenix bundle identity or version")
        run("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged])
        signature(staged, run)
        library = staged / "Contents/Frameworks/libVencordPhoenix.dylib"
        if os.path.lexists(library):
            raise ValueError("The direct loader already exists")
        build_id = secrets.token_hex(16)
        integration = {}
        helper = staged / "Contents/Helpers/VencordPhoenixHost"
        if native:
            integration = native_builder().prepare_native(ROOT, staged, work, run, VERSION, build_id, INSTALL_NAME)
        else:
            run("/usr/bin/xcrun", ["clang", "-std=c11", "-Wall", "-Wextra", "-Werror", "-arch", "arm64",
                "-mmacosx-version-min=13.0", "-fvisibility=hidden", "-dynamiclib", "-install_name", INSTALL_NAME,
                '-DVP_BUILD_ID="' + build_id + '"', ROOT / "native/VPLoader.c", "-o", library])
        team, _ = sign_object(library, identity, work, run, original=False)
        report = patch_executable(binary, access_gate=load_access_gate())
        info["CFBundleIdentifier"] = "org.vencord.phoenix.direct.dev"
        info["CFBundleName"] = "Vencord Phoenix Direct"
        info["CFBundleDisplayName"] = "Vencord Phoenix Direct"
        environment = info.setdefault("LSEnvironment", {})
        environment["LIBDISCORD_DATA_DIR"] = str(Path.home() / "Library/Application Support/VencordPhoenix/direct-data")
        info_path.write_bytes(plistlib.dumps(info))
        removed = {}
        for path in code_objects(staged):
            if path == library:
                continue
            actual_team, names = sign_object(path, identity, work, run, original=not (native and path == helper))
            if actual_team != team:
                raise ValueError("Nested code has a different signing team")
            if names:
                removed[path.relative_to(staged).as_posix()] = names
        if native:
            data, _ = run("/usr/bin/codesign", ["--display", "--entitlements", ":-", helper])
            if data.strip() and plistlib.loads(data):
                raise ValueError("The private runtime must have no entitlement exceptions")
            smoke, _ = run(helper, ["--jitless", staged / "Contents/Resources/VencordPhoenix/dist/appkit-smoke.js"])
            if smoke.strip() != b"appkit-host-smoke-ok":
                raise ValueError("The signed private plugin runtime failed its smoke test")
            integration.update(runtimeSignedSHA256=digest(helper), runtimeSmokePassed=True)
        report.update(schemaVersion=1, version=VERSION, kind="direct-loader-build", buildId=build_id, teamIdentifier=team,
                      loaderSHA256=digest(library), nativeHooksVerified=False, verifiedPhoenixPlugins=0,
                      capabilities=[], bootstrapObserved=False, phoenixAcceptanceVerified=False, removedEntitlements=removed,
                      dataProfile="separate-direct-development", hardenedRuntime=True, sameTeamVerified=True, **integration)
        manifest = staged / "Contents/Resources/vencord-phoenix-loader.json"
        with manifest.open("x") as stream:
            json.dump(report, stream, indent=2)
            stream.write("\n")
        final_team, _ = sign_object(staged, identity, work, run)
        if final_team != team:
            raise ValueError("The app and direct loader have different signing teams")
        run("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged])
        output.mkdir(mode=0o700)
        try:
            os.rename(staged / "Contents", output / "Contents")
        except BaseException:
            output.rmdir()
            raise
    return report


def matching_report(directory, build_id):
    if not re.fullmatch(r"[a-f0-9]{32}", build_id):
        raise ValueError("Invalid loader build identifier")
    if not directory.exists():
        return None
    metadata = directory.lstat()
    if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.geteuid() or metadata.st_mode & 0o077:
        raise ValueError("Startup reports directory must be private and owned by this user")
    for path in directory.glob("loader-*.json"):
        metadata = path.lstat()
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != os.geteuid() or metadata.st_mode & 0o077 or metadata.st_size > 2048:
            continue
        try:
            data = json.loads(path.read_text())
        except (OSError, UnicodeError, json.JSONDecodeError):
            continue
        if (isinstance(data, dict) and data.get("buildId") == build_id
                and data.get("schemaVersion") == 1 and data.get("loaderVersion") == VERSION
                and data.get("kind") == "direct-loader-bootstrap" and data.get("buildMode") == "macos-library"
                and data.get("libraryMappedIntoProcess") is True and data.get("phoenixExecutableNameMatched") is True
                and data.get("nativeHooksVerified") is False and data.get("verifiedPhoenixPlugins") == 0
                and data.get("capabilities") == [] and type(data.get("pid")) is int and data["pid"] > 0
                and type(data.get("createdAtUnix")) is int and data["createdAtUnix"] > 0):
            keys = ("schemaVersion", "kind", "loaderVersion", "buildMode", "buildId", "pid", "createdAtUnix",
                    "libraryMappedIntoProcess", "phoenixExecutableNameMatched", "nativeHooksVerified",
                    "verifiedPhoenixPlugins", "capabilities")
            return {key: data.get(key) for key in keys}
    return None


def matching_integration(directory, build_id):
    if not re.fullmatch(r"[a-f0-9]{32}", build_id):
        raise ValueError("Invalid integration build identifier")
    if not directory.exists():
        return None
    metadata = directory.lstat()
    if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.geteuid() or metadata.st_mode & 0o077:
        raise ValueError("Integration reports directory must be private and owned by this user")
    path = directory / ("integration-" + build_id + ".json")
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(descriptor, "rb") as stream:
            metadata = os.fstat(stream.fileno())
            if (not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != os.geteuid() or
                    metadata.st_mode & 0o077 or metadata.st_size > 8192):
                return None
            data = json.loads(stream.read(8193))
    except (OSError, ValueError, UnicodeError):
        return None
    if not isinstance(data, dict) or any(data.get(key) != value for key, value in {
            "schemaVersion": 1, "kind": "appkit-draft-integration", "version": VERSION, "buildId": build_id,
            "candidatePlugins": ["ClearURLs", "SendTimestamps", "Unindent"]}.items()):
        return None
    booleans = ("nativeUIInstalled", "runtimeReady", "inputBoundaryAvailable", "beforeReturnEnabled", "disabled")
    counters = ("draftApplications", "draftChanges", "returnEventsCancelled")
    if (any(type(data.get(key)) is not bool for key in booleans) or
            any(type(data.get(key)) is not int or not 0 <= data[key] <= 1000000000 for key in counters) or
            data.get("nativeHooksVerified") is not False or type(data.get("verifiedPhoenixPlugins")) is not int or
            data["verifiedPhoenixPlugins"] != 0):
        return None
    reasons = {"starting", "host-starting", "host-ready", "host-start-failed", "settings-saving", "settings-saved",
               "settings-failed", "return-setting-changed", "unsupported-focus", "draft-applied", "draft-failed",
               "focus-changed", "unsupported-draft", "unsupported-rich-draft", "host-unavailable", "draft-changed",
               "replacement-not-confirmed", "input-method-failed", "disabled"}
    if data.get("lastResult") not in reasons:
        return None
    keys = (*booleans, *counters, "schemaVersion", "kind", "version", "buildId", "candidatePlugins",
            "nativeHooksVerified", "verifiedPhoenixPlugins", "lastResult")
    return {key: data[key] for key in keys}


def launch_and_collect(app, build, run=execute, timeout=15, manual_prompt=None, test_prompt=None, launch=True):
    started = time.monotonic()
    directory = Path.home() / "Library/Application Support/VencordPhoenix"
    observed, succeeded, error, launch_error = None, False, None, None
    manual_prompted = False
    if launch:
        try:
            run("/usr/bin/open", ["-n", app])
            succeeded = True
        except (ValueError, OSError, subprocess.TimeoutExpired):
            launch_error = "launch-command-failed"
    try:
        observed = matching_report(directory, build["buildId"])
        while succeeded and observed is None and time.monotonic() - started < timeout:
            time.sleep(0.25)
            observed = matching_report(directory, build["buildId"])
    except (ValueError, OSError):
        error = "startup-report-unavailable"
    if observed is None and manual_prompt is not None:
        manual_prompted = True
        try:
            manual_prompt()
        except EOFError:
            pass
        try:
            observed = matching_report(directory, build["buildId"])
            if observed is not None:
                error = None
        except (ValueError, OSError):
            error = "startup-report-unavailable"
    if observed is not None and test_prompt is not None:
        try:
            test_prompt()
        except EOFError:
            pass
    try:
        integration = matching_integration(directory, build["buildId"])
    except (ValueError, OSError):
        integration = None
    report = {"schemaVersion": 1, "kind": "direct-loader-startup-check", "build": build,
              "bootstrapObserved": observed is not None, "nativeHooksVerified": False,
              "phoenixAcceptanceVerified": False, "verifiedPhoenixPlugins": 0, "bootstrap": observed,
              "launchToolSucceeded": succeeded,
              "integration": integration, "integrationObserved": integration is not None,
              "startupCheckError": error or (launch_error if observed is None else None),
              "automatedLaunchError": launch_error, "manualLaunchPrompted": manual_prompted}
    desktop = Path.home() / "Desktop"
    parent = desktop if desktop.is_dir() else Path.home()
    output = parent / ("Vencord-Phoenix-direct-loader-" + build["buildId"][:12] + "-" + secrets.token_hex(3) + ".zip")
    descriptor = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as stream, zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("direct-loader-report.json", json.dumps(report, indent=2) + "\n")
    return observed is not None, output


def choose_identity(requested, interactive):
    data, _ = execute("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"])
    choices = re.findall(r'\b([A-Fa-f0-9]{40}) "([^"\n]+)"', data.decode(errors="replace"))
    if requested:
        matches = [key for key, label in choices if requested in (key, label)]
        if len(matches) == 1:
            return matches[0]
        raise ValueError("The requested signing identity is not available in this Mac's keychain")
    if len(choices) == 1:
        return choices[0][0]
    if not choices:
        raise ValueError("No Apple signing identity found. Create an Apple Development certificate in Xcode Settings > Accounts, then run again")
    if not interactive:
        raise ValueError("Multiple signing identities found; supply --identity")
    for index, (_, label) in enumerate(choices, 1):
        print(str(index) + ". " + label)
    selected = input("Signing identity number: ").strip()
    if not selected.isdecimal() or not 1 <= int(selected) <= len(choices):
        raise ValueError("Invalid signing identity selection")
    return choices[int(selected) - 1][0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", help="Original Phoenix .app or original ZIP")
    parser.add_argument("--output", default=str(Path.home() / ("Applications/Vencord Phoenix Direct " + VERSION + ".app")))
    parser.add_argument("--identity", help="Apple identity name or certificate SHA-1 shown by security find-identity")
    parser.add_argument("--interactive", action="store_true")
    parser.add_argument("--launch", action="store_true", help="Launch the new copy and collect a build-specific bootstrap report")
    parser.add_argument("--collect-only", action="store_true", help="Collect an updated report for the --output app without rebuilding")
    arguments = parser.parse_args()
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise ValueError("Run Install-Direct-Loader.command on an Apple silicon Mac")
    if arguments.collect_only:
        manifest = Path(arguments.output).expanduser() / "Contents/Resources/vencord-phoenix-loader.json"
        if not manifest.is_file() or manifest.stat().st_size > 1024 * 1024:
            raise ValueError("Choose the installed 0.0.11 app with --output")
        build = json.loads(manifest.read_text())
        if not isinstance(build, dict) or build.get("version") != VERSION or not build.get("nativeIntegrationIncluded"):
            raise ValueError("The installed app does not match this native integration installer")
        _, output = launch_and_collect(arguments.output, build, timeout=0, launch=False)
        print("Report ZIP: " + str(output))
        return
    print("Vencord Phoenix " + VERSION + ": native draft integration candidate.")
    print("Includes ClearURLs, SendTimestamps and Unindent. Live Phoenix acceptance still needs testing.")
    print("Includes the pinned client rollout-gate patch before re-signing the new copy.")
    if arguments.launch:
        print("The new copy will open with a separate development data profile after signing.")
    identity = choose_identity(arguments.identity, arguments.interactive)
    source = arguments.app
    if not source and arguments.interactive:
        source = input("Drag the original Phoenix ZIP or .app here, then press Return: ").strip()
        parts = shlex.split(source)
        if len(parts) == 1:
            source = parts[0]
    if not source:
        raise ValueError("Supply --app with the original Phoenix app or ZIP")
    report = build_app(source, arguments.output, identity, native=True)
    print("Created: " + arguments.output)
    print("Signature verified; same Apple team: " + report["teamIdentifier"])
    if arguments.launch:
        def manual_launch():
            print("Open this copy through Finder: " + arguments.output)
            input("Wait for its window to open, then press Return here to collect the startup report: ")
        def test_plugins():
            print("In Phoenix, open Vencord > Plugin Settings and enable all three plugins. Wait for settings to save.")
            print("Close settings, focus a message draft and paste:")
            print("https://example.com/?utm_source=test&keep=1 Meet at `23:59`\n```js\n    one\n    two\n```")
            print("Choose Vencord > Apply Draft Plugins (Option+Command+V). Check the URL, timestamp and code indentation.")
            input("After testing, press Return here to collect the report ZIP: ")
            time.sleep(1.1)
        observed, output = launch_and_collect(arguments.output, report,
            manual_prompt=manual_launch if arguments.interactive else None,
            test_prompt=test_plugins if arguments.interactive else None)
        print("Report ZIP: " + str(output))
        if not observed:
            raise ValueError("No matching startup report was observed. The signed app remains available; retain the report ZIP")
        print("Bootstrap observed. In Phoenix, open Vencord > Plugin Settings, then test Apply Draft Plugins.")
    else:
        print("Open the new app and test Vencord > Apply Draft Plugins on a plain-text message draft.")
        print("Startup reports: ~/Library/Application Support/VencordPhoenix/loader-*.json")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, zipfile.BadZipFile, plistlib.InvalidFileException, subprocess.TimeoutExpired) as error:
        print("Build stopped: " + str(error), file=sys.stderr)
        sys.exit(1)
