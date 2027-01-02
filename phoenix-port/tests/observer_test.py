# SPDX-License-Identifier: GPL-3.0-or-later
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("observer", Path(__file__).resolve().parents[1] / "scripts/observe_native.py")
observer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(observer)


class ObserverTests(unittest.TestCase):
    def test_ranges_are_verified_against_fixture_and_candidate_hash(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            binary = root / "fixture"
            data = b"0123456789abcdef"
            binary.write_bytes(data)
            candidate = {"address": 4096, "offset": 4, "size": 4, "sha256": hashlib.sha256(data[4:8]).hexdigest()}
            manifest = root / "candidates.json"
            pin = hashlib.sha256(data).hexdigest()
            with patch.object(observer, "PIN", pin):
                manifest.write_text(json.dumps({"fixtureSHA256": pin, "candidates": [candidate]}))
                self.assertEqual(observer.load_candidates(manifest, binary), [candidate])
                for changes in [{"size": 0}, {"offset": -1}, {"address": 4097}, {"sha256": "wrong"}, {"size": 65537}]:
                    manifest.write_text(json.dumps({"fixtureSHA256": pin, "candidates": [{**candidate, **changes}]}))
                    with self.assertRaises(ValueError):
                        observer.load_candidates(manifest, binary)
                manifest.write_text(json.dumps({"fixtureSHA256": pin, "candidates": [candidate, candidate]}))
                with self.assertRaises(ValueError):
                    observer.load_candidates(manifest, binary)
                binary.write_bytes(b"modified")
                with self.assertRaises(ValueError):
                    observer.load_candidates(manifest, binary)

    def test_capture_is_bounded_private_and_contains_only_metadata(self):
        disabled = []
        process = SimpleNamespace(GetProcessID=lambda: 42)
        bp = SimpleNamespace(GetID=lambda: 7, SetEnabled=lambda enabled: disabled.append(enabled))
        target = SimpleNamespace(GetProcess=lambda: process, FindBreakpointByID=lambda ident: bp)
        module = SimpleNamespace(IsValid=lambda: True, GetFileSpec=lambda: SimpleNamespace(GetFilename=lambda: "Phoenix"), GetUUIDString=lambda: "fixture-uuid")
        address = SimpleNamespace(IsValid=lambda: True, GetFileAddress=lambda: 4096)
        frame = SimpleNamespace(GetModule=lambda: module, GetPCAddress=lambda: address)
        thread = SimpleNamespace(GetProcess=lambda: process, GetThreadID=lambda: 8, GetNumFrames=lambda: 1000, GetFrameAtIndex=lambda i: frame)
        frame.GetThread = lambda: thread
        location = SimpleNamespace(GetBreakpoint=lambda: bp)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "report.json"
            capture = observer.Observation(target, output, [])
            capture.breakpoints[7] = 4096
            for _ in range(observer.LIMIT + 1):
                self.assertFalse(capture.capture(frame, location))
            report = json.loads(output.read_text())
            self.assertEqual(len(report["hits"]), observer.LIMIT)
            self.assertEqual(len(report["hits"][0]["frames"]), 12)
            self.assertEqual(report["state"], "limit-reached")
            self.assertFalse(report["nativeHooksVerified"])
            self.assertEqual(report["capabilities"], [])
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            self.assertEqual(set(report["hits"][0]), {"phase", "time", "candidate", "threadId", "frames"})
            self.assertTrue(disabled)

    def test_start_does_not_replace_existing_report_or_run_target(self):
        class Result:
            error = None
            def SetError(self, message): self.error = message
        target = SimpleNamespace(IsValid=lambda: False, GetProcess=lambda: SimpleNamespace(IsValid=lambda: False))
        debugger = SimpleNamespace(GetSelectedTarget=lambda: target)
        with patch.dict("sys.modules", {"lldb": SimpleNamespace(eStateStopped=5)}):
            result = Result()
            observer.start(debugger, '"/tmp/report.json"', None, result, {})
            self.assertIn("pause", result.error)
            self.assertIsNone(observer.ACTIVE)


if __name__ == "__main__":
    unittest.main()
