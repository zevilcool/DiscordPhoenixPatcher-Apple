# SPDX-License-Identifier: GPL-3.0-or-later
import hashlib
import copy
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import shutil
import stat
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import warnings
import zipfile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("direct_loader", ROOT / "scripts/direct_loader.py")
loader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(loader)


def fixture():
    data = bytearray(0x600)
    struct.pack_into("<8I", data, 0, 0xFEEDFACF, 0x0100000C, 0, 2, 2, 168, 0x200000, 0)
    struct.pack_into("<II16sQQQQiiII", data, 32, 0x19, 152, b"__TEXT", 0x100000000, 0x500, 0, 0x500, 7, 5, 1, 0)
    struct.pack_into("<16s16sQQIIIIIIII", data, 104, b"__text", b"__TEXT", 0x100000300, 0x100,
                     0x300, 2, 0, 0, 0x80000400, 0, 0, 0)
    struct.pack_into("<4I", data, 184, 0x1D, 16, 0x500, 0x100)
    data[0x300:] = bytes((index * 17) & 255 for index in range(0x300))
    return data


def make_app(root):
    app = root / "original.app"
    binary = app / loader.EXECUTABLE
    binary.parent.mkdir(parents=True)
    binary.write_bytes(fixture())
    binary.chmod(0o755)
    (app / "Contents/Frameworks").mkdir()
    (app / "Contents/Resources").mkdir()
    (app / "Contents/Info.plist").write_bytes(plistlib.dumps({
        "CFBundleIdentifier": "com.hnc.DiscordDevelopment", "CFBundleShortVersionString": "2.0.102043",
        "CFBundleExecutable": "Discord Development"}))
    return app


def fixture_gate(data):
    changed = bytearray(data)
    replacement = bytes.fromhex("20008052c0035fd6")
    patches = []
    for offset in (0x300, 0x320):
        patches.append({"offset": offset, "before": data[offset:offset + 8].hex(), "after": replacement.hex()})
        changed[offset:offset + 8] = replacement
    return {"schemaVersion": 1, "kind": "phoenix-client-rollout-gate", "version": "2.0.102043",
            "architecture": "arm64", "originalExecutableSHA256": hashlib.sha256(data).hexdigest(),
            "gatePatchedExecutableSHA256": hashlib.sha256(changed).hexdigest(), "patches": patches}


def archive_app(app, output, *, metadata=True):
    with zipfile.ZipFile(output, "w") as archive:
        if metadata:
            archive.writestr(loader.PACKAGING_METADATA, json.dumps({
                "version": 2, "runtime_executable": "../ignored-metadata-path", "helpers": []}))
        for path in sorted(app.rglob("*")):
            archive.write(path, loader.APP + "/" + path.relative_to(app).as_posix())


class FakeMac:
    def __init__(self, *, fail=None, other_team=False):
        self.calls = []
        self.signed = set()
        self.entitlements = {}
        self.fail = fail
        self.other_team = other_team

    def __call__(self, program, arguments):
        program = str(program)
        args = [str(arg) for arg in arguments]
        self.calls.append((program, args))
        if self.fail and self.fail(program, args):
            raise ValueError("simulated tool failure")
        if program == "/usr/bin/xcrun":
            if args[0] in ("clang", "clang++"):
                Path(args[args.index("-o") + 1]).write_bytes(b"test-library")
            return b"", b""
        if Path(program).name == "VencordPhoenixHost":
            return b"appkit-host-smoke-ok\n", b""
        if program != "/usr/bin/codesign":
            raise AssertionError(program)
        path = Path(args[-1])
        if "--sign" in args:
            self.signed.add(path)
            self.entitlements[path] = plistlib.loads(Path(args[args.index("--entitlements") + 1]).read_bytes())
        if "--display" in args and "--entitlements" in args:
            if path in self.entitlements:
                return plistlib.dumps(self.entitlements[path]), b""
            return plistlib.dumps({"com.apple.security.device.camera": True,
                "com.apple.application-identifier": "OLDTEAM123.original",
                "keychain-access-groups": ["OLDTEAM123.keys"]}), b""
        if "--display" in args:
            team = "OTHERTEAM1" if self.other_team and path.suffix == ".app" and path in self.signed else "EXAMPLE123"
            return b"", ("CodeDirectory v=20500 flags=0x10000(runtime) hashes=1\nTeamIdentifier=" + team + "\n").encode()
        return b"", b""


class DirectLoaderTests(unittest.TestCase):
    def test_linking_changes_only_command_header_and_unused_padding(self):
        data = fixture()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "binary with spaces"
            target.write_bytes(data)
            result = loader.patch_executable(target, hashlib.sha256(data).hexdigest())
            changed = target.read_bytes()
            self.assertEqual(changed[:16], data[:16])
            self.assertEqual(changed[24:200], data[24:200])
            self.assertEqual(changed[200 + result["loadCommandSize"]:], data[200 + result["loadCommandSize"]:])
            self.assertEqual(changed[0x300:], data[0x300:])
            self.assertEqual(struct.unpack_from("<2I", changed, 16), (3, 168 + result["loadCommandSize"]))
            self.assertEqual(struct.unpack_from("<I", changed, 200)[0], 0xC)
            self.assertIn(loader.INSTALL_NAME.encode() + b"\0", changed[200:0x300])
            self.assertFalse(result["clientRolloutGatePatched"])
            with self.assertRaisesRegex(ValueError, "already linked"):
                loader.load_command_plan(changed)

    def test_combined_gate_and_loader_patch_changes_only_the_declared_ranges(self):
        original = fixture()
        gate = fixture_gate(original)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "binary"
            path.write_bytes(original)
            result = loader.patch_executable(path, hashlib.sha256(original).hexdigest(), access_gate=gate)
            changed = path.read_bytes()
            allowed = [(16, 24), (200, 200 + result["loadCommandSize"]), (0x300, 0x308), (0x320, 0x328)]
            for index, (before, after) in enumerate(zip(original, changed)):
                if before != after:
                    self.assertTrue(any(start <= index < end for start, end in allowed), index)
            self.assertEqual(len(original), len(changed))
            self.assertTrue(result["clientRolloutGatePatched"])
            self.assertEqual(result["clientRolloutGateOffsets"], [0x300, 0x320])
            self.assertFalse(result["clientRolloutGateVerifiedInPhoenix"])
            self.assertEqual(result["unsignedPatchedExecutableSHA256"], hashlib.sha256(changed).hexdigest())
            for entry in gate["patches"]:
                self.assertEqual(changed[entry["offset"]:entry["offset"] + 8].hex(), entry["after"])

    def test_bad_gate_manifests_stop_before_any_executable_bytes_change(self):
        original = fixture()
        valid = fixture_gate(original)
        corrupt = []
        for key, bad in (("schemaVersion", 2), ("version", "different"), ("architecture", "x64"),
                         ("originalExecutableSHA256", "0" * 64), ("gatePatchedExecutableSHA256", "0" * 64),
                         ("patches", []), ("patches", [valid["patches"][0]] * 9)):
            corrupt.append({**valid, key: bad})
        for key, bad in (("offset", 16), ("offset", 0x500), ("offset", 0x301), ("offset", True),
                         ("before", "0" * 16), ("after", "0" * 16)):
            manifest = copy.deepcopy(valid)
            manifest["patches"][0][key] = bad
            corrupt.append(manifest)
        duplicate = copy.deepcopy(valid)
        duplicate["patches"][1] = duplicate["patches"][0].copy()
        corrupt.append(duplicate)
        corrupt.extend(([], None, {}))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "binary"
            for manifest in corrupt:
                path.write_bytes(original)
                with self.subTest(manifest=manifest), self.assertRaises(ValueError):
                    loader.patch_executable(path, hashlib.sha256(original).hexdigest(), access_gate=manifest)
                self.assertEqual(path.read_bytes(), original)

    def test_wrong_pin_symlink_and_invalid_images_cannot_be_patched(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "binary"
            original = fixture()
            path.write_bytes(original)
            with self.assertRaisesRegex(ValueError, "original"):
                loader.patch_executable(path)
            link = Path(directory) / "link"
            link.symlink_to(path)
            with self.assertRaises(ValueError):
                loader.patch_executable(link, hashlib.sha256(original).hexdigest())
            self.assertEqual(path.read_bytes(), original)
        for offset, value in ((4, 0x01000007), (8, 2), (16, 0), (20, 8), (36, 7),
                              (96, 900), (152, 180), (192, 4000)):
            data = fixture()
            struct.pack_into("<I", data, offset, value)
            with self.subTest(offset=offset), self.assertRaises(ValueError):
                loader.load_command_plan(data)
        data = fixture()
        data[220] = 1
        with self.assertRaisesRegex(ValueError, "nonzero"):
            loader.load_command_plan(data)
        for length in (0, 31, 100, 190):
            with self.assertRaises(ValueError):
                loader.load_command_plan(fixture()[:length])

    def test_zip_rejects_traversal_links_duplicates_and_absolute_entries(self):
        cases = ["../escape", "/escape", loader.APP + "/../escape", loader.APP + "/x/./y",
                 loader.APP + "\\escape"]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for index, name in enumerate(cases):
                archive = root / (str(index) + ".zip")
                with zipfile.ZipFile(archive, "w") as stream:
                    stream.writestr(name, "payload")
                with self.subTest(name=name), self.assertRaises(ValueError):
                    loader.extract_original(archive, root / "extracted")
            for mode in (stat.S_IFLNK | 0o777, stat.S_IFIFO | 0o600):
                archive = root / (str(mode) + ".zip")
                with zipfile.ZipFile(archive, "w") as stream:
                    info = zipfile.ZipInfo(loader.APP + "/Contents/link")
                    info.external_attr = mode << 16
                    stream.writestr(info, "../../elsewhere")
                with self.assertRaises(ValueError):
                    loader.extract_original(archive, root / "extracted")
            self.assertFalse((root / "extracted").exists())

    def test_distribution_metadata_is_ignored_and_app_bytes_and_modes_are_preserved(self):
        for metadata in (True, False):
            with self.subTest(metadata=metadata), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                original = make_app(root)
                archive = root / "original.zip"
                archive_app(original, archive, metadata=metadata)
                before = archive.read_bytes()
                extracted = root / "extracted"
                result = loader.extract_original(archive, extracted)
                self.assertEqual(result, extracted / loader.APP)
                self.assertEqual(list(extracted.iterdir()), [result])
                self.assertFalse((extracted / loader.PACKAGING_METADATA).exists())
                self.assertEqual((result / loader.EXECUTABLE).stat().st_mode & 0o777, 0o755)
                for path in original.rglob("*"):
                    if path.is_file():
                        self.assertEqual((result / path.relative_to(original)).read_bytes(), path.read_bytes())
                self.assertEqual(archive.read_bytes(), before)

    def test_metadata_exception_does_not_accept_extra_files_links_directories_or_duplicates(self):
        cases = [("unexpected.json", stat.S_IFREG | 0o644, b"{}"),
                 (loader.PACKAGING_METADATA + "/", stat.S_IFDIR | 0o755, b""),
                 (loader.PACKAGING_METADATA, stat.S_IFDIR | 0o755, b""),
                 (loader.PACKAGING_METADATA, stat.S_IFLNK | 0o777, b"../outside"),
                 (loader.PACKAGING_METADATA + "/child", stat.S_IFREG | 0o644, b"{}"),
                 ("../" + loader.PACKAGING_METADATA, stat.S_IFREG | 0o644, b"{}"),
                 (loader.PACKAGING_METADATA, stat.S_IFREG | 0o644, b" " * (64 * 1024 + 1))]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for index, (name, mode, content) in enumerate(cases):
                archive = root / (str(index) + ".zip")
                extracted = root / ("extract-" + str(index))
                with zipfile.ZipFile(archive, "w") as stream:
                    stream.writestr(loader.APP + "/" + loader.EXECUTABLE, fixture())
                    info = zipfile.ZipInfo(name)
                    info.external_attr = mode << 16
                    stream.writestr(info, content)
                with self.subTest(name=name, mode=mode, size=len(content)), self.assertRaises(ValueError):
                    loader.extract_original(archive, extracted)
                self.assertFalse(extracted.exists())
            archive = root / "duplicate.zip"
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                with zipfile.ZipFile(archive, "w") as stream:
                    stream.writestr(loader.APP + "/" + loader.EXECUTABLE, fixture())
                    stream.writestr(loader.PACKAGING_METADATA, "{}")
                    stream.writestr(loader.PACKAGING_METADATA, "{}")
            with self.assertRaises(ValueError):
                loader.extract_original(archive, root / "duplicates")
            self.assertFalse((root / "duplicates").exists())

    def test_distribution_zip_still_requires_the_executable_pin_and_original_signature_check(self):
        for tampered in (False, True):
            with self.subTest(tampered=tampered), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                original = make_app(root)
                expected = hashlib.sha256((original / loader.EXECUTABLE).read_bytes()).hexdigest()
                if tampered:
                    with (original / loader.EXECUTABLE).open("ab") as stream:
                        stream.write(b"changed")
                archive = root / "distribution.zip"
                archive_app(original, archive)
                before = archive.read_bytes()
                output = root / "new.app"
                run = FakeMac()
                with patch.object(loader.platform, "system", return_value="Darwin"), \
                     patch.object(loader.platform, "machine", return_value="arm64"), \
                     patch.object(loader, "load_access_gate", return_value=fixture_gate(fixture())), \
                     patch.object(loader, "PIN", expected):
                    if tampered:
                        with self.assertRaisesRegex(ValueError, "changed app"):
                            loader.build_app(archive, output, "A" * 40, run)
                        self.assertFalse(output.exists())
                        self.assertTrue(all(program != "/usr/bin/codesign" for program, _ in run.calls))
                    else:
                        result = loader.build_app(archive, output, "A" * 40, run)
                        verify = next(index for index, (program, args) in enumerate(run.calls)
                                      if program == "/usr/bin/codesign" and args[:3] == ["--verify", "--deep", "--strict"])
                        compile_index = next(index for index, (program, args) in enumerate(run.calls)
                                             if program == "/usr/bin/xcrun" and args[0] == "clang")
                        self.assertLess(verify, compile_index)
                        self.assertEqual(result["originalExecutableSHA256"], expected)
                        self.assertFalse(result["nativeHooksVerified"])
                        self.assertFalse((output / loader.PACKAGING_METADATA).exists())
                self.assertEqual(archive.read_bytes(), before)

    def test_entitlements_keep_device_access_and_drop_old_identity_and_loader_exceptions(self):
        kept, removed = loader.safe_entitlements({"com.apple.security.device.audio-input": True,
            "com.apple.security.cs.allow-jit": True, "com.apple.security.cs.disable-library-validation": True,
            "com.apple.security.cs.allow-dyld-environment-variables": True,
            "com.apple.application-identifier": "OLDTEAM123.discord", "keychain-access-groups": ["old.keys"]})
        self.assertEqual(kept, {"com.apple.security.device.audio-input": True, "com.apple.security.cs.allow-jit": True})
        self.assertEqual(len(removed), 4)

    def test_signatures_require_real_team_and_hardened_runtime(self):
        for text in (b"", b"CodeDirectory v=20500 flags=0x2(adhoc)\nTeamIdentifier=not set\n",
                     b"CodeDirectory v=20500 flags=0x0(none)\nTeamIdentifier=EXAMPLE123\n"):
            with self.assertRaises(ValueError):
                loader.signature(Path("app"), lambda program, args: (b"", text))

    def test_full_installer_stages_new_app_and_signs_inside_out_without_publishing_native_claims(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            app = make_app(root)
            original = (app / loader.EXECUTABLE).read_bytes()
            output = root / "output with spaces.app"
            run = FakeMac()
            with patch.object(loader.platform, "system", return_value="Darwin"), \
                 patch.object(loader.platform, "machine", return_value="arm64"), \
                 patch.object(loader, "load_access_gate", return_value=fixture_gate(original)), \
                 patch.object(loader, "PIN", hashlib.sha256(original).hexdigest()):
                result = loader.build_app(app, output, "A" * 40, run)
            self.assertEqual((app / loader.EXECUTABLE).read_bytes(), original)
            self.assertTrue(output.is_dir())
            info = plistlib.loads((output / "Contents/Info.plist").read_bytes())
            self.assertEqual(info["CFBundleIdentifier"], "org.vencord.phoenix.direct.dev")
            self.assertTrue(info["LSEnvironment"]["LIBDISCORD_DATA_DIR"].endswith("/VencordPhoenix/direct-data"))
            manifest = json.loads((output / "Contents/Resources/vencord-phoenix-loader.json").read_text())
            self.assertEqual(result, manifest)
            self.assertFalse(result["nativeHooksVerified"])
            self.assertFalse(result["bootstrapObserved"])
            self.assertFalse(result["phoenixAcceptanceVerified"])
            self.assertEqual(result["verifiedPhoenixPlugins"], 0)
            self.assertEqual(result["capabilities"], [])
            self.assertTrue(result["clientRolloutGatePatched"])
            self.assertFalse(result["clientRolloutGateVerifiedInPhoenix"])
            signatures = [args for program, args in run.calls if "--sign" in args]
            self.assertTrue(all("--deep" not in args and "--options" in args for args in signatures))
            self.assertTrue(signatures[0][-1].endswith("libVencordPhoenix.dylib"))
            self.assertTrue(signatures[-1][-1].endswith(loader.APP))
            self.assertEqual(run.calls[-1][1][:4], ["--verify", "--deep", "--strict", run.calls[-1][1][-1]])
            self.assertFalse(any(path.name.startswith(".vp-direct-") for path in root.iterdir()))

    def test_signing_and_team_failures_do_not_publish_or_modify_original(self):
        for kind in ("compile", "sign", "verify", "team"):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                app = make_app(root)
                original = (app / loader.EXECUTABLE).read_bytes()
                output = root / "new.app"
                run = FakeMac(other_team=kind == "team", fail=lambda program, args:
                    (kind == "compile" and args[0] == "clang") or
                    (kind == "sign" and "--sign" in args) or
                    (kind == "verify" and "--verify" in args))
                with patch.object(loader.platform, "system", return_value="Darwin"), \
                     patch.object(loader.platform, "machine", return_value="arm64"), \
                     patch.object(loader, "load_access_gate", return_value=fixture_gate(original)), \
                     patch.object(loader, "PIN", hashlib.sha256(original).hexdigest()), self.assertRaises(ValueError):
                    loader.build_app(app, output, "A" * 40, run)
                self.assertFalse(output.exists())
                self.assertEqual((app / loader.EXECUTABLE).read_bytes(), original)
                self.assertEqual(sorted(p.name for p in root.iterdir()), ["original.app"])

    def test_invalid_gate_result_stops_the_installer_before_publishing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            app = make_app(root)
            original = (app / loader.EXECUTABLE).read_bytes()
            output = root / "new.app"
            manifest = fixture_gate(original)
            manifest["gatePatchedExecutableSHA256"] = "0" * 64
            with patch.object(loader.platform, "system", return_value="Darwin"), \
                 patch.object(loader.platform, "machine", return_value="arm64"), \
                 patch.object(loader, "load_access_gate", return_value=manifest), \
                 patch.object(loader, "PIN", hashlib.sha256(original).hexdigest()), \
                 self.assertRaisesRegex(ValueError, "expected SHA-256"):
                loader.build_app(app, output, "A" * 40, FakeMac())
            self.assertFalse(output.exists())
            self.assertEqual((app / loader.EXECUTABLE).read_bytes(), original)
            self.assertEqual(sorted(path.name for path in root.iterdir()), ["original.app"])

    def test_existing_output_and_missing_identity_are_untouched(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            app = make_app(root)
            output = root / "existing.app"
            output.mkdir()
            (output / "keep").write_text("keep")
            with patch.object(loader.platform, "system", return_value="Darwin"), \
                 patch.object(loader.platform, "machine", return_value="arm64"):
                for identity in ("A" * 40, "-"):
                    with self.assertRaises(ValueError):
                        loader.build_app(app, output, identity, lambda *args: self.fail("must not run tools"))
            self.assertEqual((output / "keep").read_text(), "keep")
            with patch.object(loader.platform, "system", return_value="Darwin"), \
                 patch.object(loader.platform, "machine", return_value="arm64"), self.assertRaisesRegex(ValueError, "outside"):
                loader.build_app(app, app / "new/folder/output.app", "A" * 40,
                                 lambda *args: self.fail("must not run tools"))
            self.assertFalse((app / "new").exists())

    def test_startup_check_requires_matching_native_build_and_redacts_unexpected_fields(self):
        build_id = "a" * 32
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            report = root / "loader-123.json"
            native = {"schemaVersion": 1, "loaderVersion": loader.VERSION, "buildId": build_id,
                "kind": "direct-loader-bootstrap", "buildMode": "macos-library",
                "libraryMappedIntoProcess": True, "phoenixExecutableNameMatched": True,
                "nativeHooksVerified": False, "verifiedPhoenixPlugins": 0, "capabilities": [],
                "pid": 123, "createdAtUnix": 1798761600, "untrustedExtra": "private data"}
            report.write_text(json.dumps(native))
            report.chmod(0o600)
            accepted = loader.matching_report(root, build_id)
            self.assertEqual(accepted["buildId"], build_id)
            self.assertNotIn("untrustedExtra", accepted)
            for key, bad in (("buildId", "b" * 32), ("buildMode", "portable-test"),
                             ("libraryMappedIntoProcess", False), ("phoenixExecutableNameMatched", False),
                             ("nativeHooksVerified", True), ("verifiedPhoenixPlugins", 1),
                             ("capabilities", ["preSend"]), ("pid", True), ("createdAtUnix", None)):
                report.write_text(json.dumps({**native, key: bad}))
                with self.subTest(key=key):
                    self.assertIsNone(loader.matching_report(root, build_id))
            root.chmod(0o755)
            with self.assertRaises(ValueError):
                loader.matching_report(root, build_id)

    def test_launch_failure_and_missing_report_still_export_private_diagnostics(self):
        for fail in (False, True):
            with self.subTest(launch_fails=fail), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                (root / "Desktop").mkdir()
                calls = []
                def run(program, arguments):
                    calls.append((program, arguments))
                    if fail:
                        raise ValueError("private launcher error text")
                    return b"", b""
                with patch.object(loader.Path, "home", return_value=root):
                    observed, output = loader.launch_and_collect(root / "app with spaces.app", {"buildId": "a" * 32}, run, timeout=0)
                self.assertFalse(observed)
                self.assertEqual(output.stat().st_mode & 0o777, 0o600)
                with zipfile.ZipFile(output) as archive:
                    data = archive.read("direct-loader-report.json").decode()
                    report = json.loads(data)
                self.assertNotIn("private launcher", data)
                self.assertNotIn(str(root), data)
                self.assertFalse(report["phoenixAcceptanceVerified"])
                self.assertFalse(report["nativeHooksVerified"])
                self.assertEqual(report["launchToolSucceeded"], not fail)
                self.assertEqual(report["startupCheckError"], "launch-command-failed" if fail else None)
                self.assertEqual(calls, [("/usr/bin/open", ["-n", root / "app with spaces.app"])])

    def test_manual_finder_launch_keeps_the_automated_failure_and_accepts_the_matching_bootstrap(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            build_id = "a" * 32
            prompted = []
            def manual_launch():
                prompted.append(True)
                reports = root / "Library/Application Support/VencordPhoenix"
                reports.mkdir(parents=True, mode=0o700)
                report = reports / "loader-123.json"
                report.write_text(json.dumps({"schemaVersion": 1, "kind": "direct-loader-bootstrap",
                    "loaderVersion": loader.VERSION, "buildMode": "macos-library", "buildId": build_id,
                    "pid": 123, "createdAtUnix": 1798885211, "libraryMappedIntoProcess": True,
                    "phoenixExecutableNameMatched": True, "nativeHooksVerified": False,
                    "verifiedPhoenixPlugins": 0, "capabilities": []}))
                report.chmod(0o600)
            def failed_open(program, arguments):
                raise ValueError("private launch error")
            with patch.object(loader.Path, "home", return_value=root):
                observed, output = loader.launch_and_collect(root / "app.app", {"buildId": build_id},
                    failed_open, timeout=0, manual_prompt=manual_launch)
            self.assertTrue(observed)
            self.assertEqual(prompted, [True])
            with zipfile.ZipFile(output) as archive:
                result = json.loads(archive.read("direct-loader-report.json"))
            self.assertTrue(result["bootstrapObserved"])
            self.assertFalse(result["launchToolSucceeded"])
            self.assertTrue(result["manualLaunchPrompted"])
            self.assertEqual(result["automatedLaunchError"], "launch-command-failed")
            self.assertIsNone(result["startupCheckError"])
            self.assertFalse(result["nativeHooksVerified"])
            self.assertFalse(result["phoenixAcceptanceVerified"])


@unittest.skipUnless(shutil.which("cc"), "C compiler unavailable for portable bootstrap report tests")
class LoaderReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        cls.binary = Path(cls.temporary.name) / "report-test"
        subprocess.run(["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-DVP_LOADER_TEST",
                        str(ROOT / "native/VPLoader.c"), "-o", str(cls.binary)], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        cls.temporary.cleanup()

    def test_real_c_writer_emits_only_private_metadata_and_distinguishes_portable_tests(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run([self.binary, root], check=True)
            subprocess.run([self.binary, root], check=True)
            reports = list((root / "Library/Application Support/VencordPhoenix").glob("loader-*.json"))
            self.assertEqual(len(reports), 2)
            for path in reports:
                report = json.loads(path.read_text())
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                self.assertEqual(path.parent.stat().st_mode & 0o777, 0o700)
                self.assertFalse(report["libraryMappedIntoProcess"])
                self.assertFalse(report["phoenixExecutableNameMatched"])
                self.assertFalse(report["nativeHooksVerified"])
                self.assertEqual(report["buildMode"], "portable-test")
                self.assertEqual(report["loaderVersion"], loader.VERSION)
                self.assertNotIn(str(root), path.read_text())

    def test_real_c_writer_refuses_symlinks_and_nonprivate_report_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            home = root / "home"
            home.mkdir()
            elsewhere = root / "elsewhere"
            elsewhere.mkdir()
            (home / "Library").symlink_to(elsewhere, target_is_directory=True)
            self.assertNotEqual(subprocess.run([self.binary, home]).returncode, 0)
            self.assertEqual(list(elsewhere.iterdir()), [])
            (home / "Library").unlink()
            reports = home / "Library/Application Support/VencordPhoenix"
            reports.mkdir(parents=True)
            reports.chmod(0o755)
            self.assertNotEqual(subprocess.run([self.binary, home]).returncode, 0)
            self.assertEqual(list(reports.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
