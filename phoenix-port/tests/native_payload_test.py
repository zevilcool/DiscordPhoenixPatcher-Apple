# SPDX-License-Identifier: GPL-3.0-or-later
import hashlib
import json
import os
from pathlib import Path
import struct
import tempfile
import types
import unittest
from unittest.mock import patch

from direct_loader_test import FakeMac, fixture_gate, loader, make_app

builder = loader.native_builder()


def payload(root):
    source = root / "native-payload"
    files = {name: b"fixture" for name in ["NODE-LICENSE", "port/LICENSE", "port/NOTICE",
        "port/dist/appkit-host.js", "port/dist/appkit-smoke.js", "port/package.json",
        "port/build-manifest.json", "port/data/rules.json"]}
    files["node"] = struct.pack("<8I", 0xfeedfacf, 0x0100000c, 0, 2, 0, 0, 0, 0)
    for name, data in files.items():
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    manifest = {"version": loader.VERSION, "schemaVersion": 1, "jitless": True, "nodeVersion": "fixture",
        "files": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}}
    (source / "manifest.json").write_text(json.dumps(manifest))
    return source


class NativePayloadTests(unittest.TestCase):
    def test_manifest_stages_only_validated_runtime_and_compiles_the_actual_integration(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            payload(root)
            app = make_app(root)
            run = FakeMac()
            result = builder.prepare_native(root, app, root, run, loader.VERSION, "a" * 32, loader.INSTALL_NAME)
            self.assertTrue(result["runtimeJitless"])
            self.assertTrue(result["nativeIntegrationIncluded"])
            self.assertEqual(result["candidatePlugins"], ["ClearURLs", "SendTimestamps", "Unindent"])
            self.assertEqual((app / "Contents/Helpers/VencordPhoenixHost").stat().st_mode & 0o777, 0o755)
            self.assertTrue((app / "Contents/Resources/VencordPhoenix/dist/appkit-host.js").is_file())
            commands = [args for _, args in run.calls]
            self.assertEqual(len(commands), 5)
            self.assertIn("-DVP_NATIVE_INTEGRATION", commands[0])
            self.assertIn("AppKit", commands[-1])

    def test_corrupt_and_unexpected_entries_fail_before_copying_or_compiling(self):
        for kind in ("checksum", "version", "extra", "directory-link", "file-link", "fifo", "hardlink", "traversal", "wrong-arch"):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                source = payload(root)
                manifest_path = source / "manifest.json"
                manifest = json.loads(manifest_path.read_text())
                if kind == "checksum":
                    (source / "node").write_bytes(b"changed")
                elif kind == "version":
                    manifest["version"] = "wrong"
                elif kind == "extra":
                    (source / "extra").write_text("extra")
                elif kind == "directory-link":
                    (source / "extra").symlink_to(source / "port", target_is_directory=True)
                elif kind == "file-link":
                    (source / "extra").symlink_to(source / "node")
                elif kind == "fifo":
                    os.mkfifo(source / "extra")
                elif kind == "hardlink":
                    os.link(source / "node", root / "linked")
                elif kind == "traversal":
                    manifest["files"]["../outside"] = "a" * 64
                elif kind == "wrong-arch":
                    (source / "node").write_bytes(bytes(32))
                    manifest["files"]["node"] = hashlib.sha256(bytes(32)).hexdigest()
                manifest_path.write_text(json.dumps(manifest))
                app = make_app(root)
                with self.assertRaises(ValueError):
                    builder.prepare_native(root, app, root, lambda *args: self.fail("must not compile"), loader.VERSION, "a" * 32, loader.INSTALL_NAME)
                self.assertFalse((app / "Contents/Helpers/VencordPhoenixHost").exists())
                self.assertFalse((app / "Contents/Resources/VencordPhoenix").exists())

    def test_native_installer_signs_helper_without_exceptions_and_requires_its_smoke_before_publication(self):
        for fail_smoke in (False, True):
            with self.subTest(fail_smoke=fail_smoke), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                port = root / "port"
                payload(port)
                app = make_app(root)
                original = (app / loader.EXECUTABLE).read_bytes()
                output = root / "integrated.app"
                run = FakeMac(fail=lambda program, args: fail_smoke and Path(program).name == "VencordPhoenixHost")
                def prepare(_root, *args):
                    return builder.prepare_native(port, *args)
                with patch.object(loader.platform, "system", return_value="Darwin"), \
                     patch.object(loader.platform, "machine", return_value="arm64"), \
                     patch.object(loader, "PIN", hashlib.sha256(original).hexdigest()), \
                     patch.object(loader, "load_access_gate", return_value=fixture_gate(original)), \
                     patch.object(loader, "native_builder", return_value=types.SimpleNamespace(prepare_native=prepare)):
                    if fail_smoke:
                        with self.assertRaises(ValueError):
                            loader.build_app(app, output, "A" * 40, run, native=True)
                        self.assertFalse(output.exists())
                    else:
                        result = loader.build_app(app, output, "A" * 40, run, native=True)
                        self.assertTrue(result["nativeIntegrationIncluded"])
                        self.assertTrue(result["runtimeSmokePassed"])
                        self.assertFalse(result["nativeHooksVerified"])
                        self.assertEqual(result["verifiedPhoenixPlugins"], 0)
                        helpers = [path for path in run.entitlements if path.name == "VencordPhoenixHost"]
                        self.assertEqual(len(helpers), 1)
                        self.assertEqual(run.entitlements[helpers[0]], {})
                self.assertEqual((app / loader.EXECUTABLE).read_bytes(), original)

    def test_integration_collection_is_build_specific_private_and_omits_unexpected_data(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            build_id = "a" * 32
            path = root / ("integration-" + build_id + ".json")
            report = {"schemaVersion": 1, "kind": "appkit-draft-integration", "version": loader.VERSION,
                "buildId": build_id, "nativeUIInstalled": True, "runtimeReady": True, "inputBoundaryAvailable": True,
                "beforeReturnEnabled": False, "disabled": False, "draftApplications": 1, "draftChanges": 1,
                "returnEventsCancelled": 0, "nativeHooksVerified": False, "verifiedPhoenixPlugins": 0,
                "candidatePlugins": ["ClearURLs", "SendTimestamps", "Unindent"], "lastResult": "draft-applied",
                "draft": "private text"}
            def write():
                path.write_text(json.dumps(report))
                path.chmod(0o600)
            write()
            result = loader.matching_integration(root, build_id)
            self.assertNotIn("draft", result)
            self.assertEqual(result["draftChanges"], 1)
            for key, value in (("buildId", "b" * 32), ("draftChanges", True), ("runtimeReady", 1),
                               ("lastResult", "private text"), ("nativeHooksVerified", True), ("verifiedPhoenixPlugins", 1)):
                previous = report[key]
                report[key] = value
                write()
                self.assertIsNone(loader.matching_integration(root, build_id))
                report[key] = previous
            write()
            path.chmod(0o644)
            self.assertIsNone(loader.matching_integration(root, build_id))
            path.unlink()
            path.symlink_to(root / "missing")
            self.assertIsNone(loader.matching_integration(root, build_id))


if __name__ == "__main__":
    unittest.main()
