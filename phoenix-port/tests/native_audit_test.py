# SPDX-License-Identifier: GPL-3.0-or-later
import hashlib
import importlib.util
from pathlib import Path
import struct
import unittest

spec = importlib.util.spec_from_file_location("native_audit", Path(__file__).resolve().parents[1] / "scripts/audit-native.py")
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
BASE = 0x100000000


def fixture():
    data = bytearray(0x500)
    struct.pack_into("<8I", data, 0, 0xFEEDFACF, 0x0100000C, 0, 2, 2, 248, 0, 0)
    struct.pack_into("<II16sQQQQiiII", data, 32, 0x19, 232, b"__TEXT", BASE, len(data), 0, len(data), 7, 5, 2, 0)
    struct.pack_into("<16s16sQQIIIIIIII", data, 104, b"__text", b"__TEXT", BASE + 0x200, 0x40,
        0x200, 2, 0, 0, 0x80000400, 0, 0, 0)
    struct.pack_into("<16s16sQQIIIIIIII", data, 184, b"__cstring", b"__TEXT", BASE + 0x300, 0x80,
        0x300, 0, 0, 0, 2, 0, 0, 0)
    struct.pack_into("<4I", data, 264, 0x26, 16, 0x400, 16)
    data[0x400:0x404] = bytes([0x80, 4, 0x20, 0])
    data[0x300:0x30F] = b"should_mention\0"
    struct.pack_into("<II", data, 0x200, 0x90000000, 0x910C0000)
    return data


class NativeAuditTests(unittest.TestCase):
    def test_function_boundaries_and_direct_anchor_reference(self):
        data = fixture()
        image = audit.parse_image(data)
        self.assertEqual(image["functions"], [BASE + 0x200, BASE + 0x220])
        report = audit.analyze(data, hashlib.sha256(data).hexdigest())
        self.assertEqual(len(report["directReferences"]), 1)
        candidate = report["candidateFunctions"][0]
        self.assertEqual(candidate["address"], BASE + 0x200)
        self.assertEqual(candidate["end"], BASE + 0x220)
        self.assertEqual(candidate["offset"], 0x200)
        self.assertEqual(candidate["sha256"], hashlib.sha256(data[0x200:0x220]).hexdigest())
        self.assertFalse(candidate["verifiedHook"])
        self.assertFalse(report["nativeHooksVerified"])
        self.assertEqual(report["callableHooks"], [])

    def test_adr_and_adjacent_pairs_only(self):
        data = fixture()
        image = audit.parse_image(data)
        section = image["sections"][0]
        target = {BASE + 0x300}
        struct.pack_into("<II", data, 0x200, 0x10000800, 0)
        self.assertEqual(list(audit.direct_references(data, section, target)),
            [(BASE + 0x200, BASE + 0x300, 4, "ADR")])
        struct.pack_into("<III", data, 0x200, 0x90000000, 0xD503201F, 0x910C0000)
        self.assertEqual(list(audit.direct_references(data, section, target)), [])
        struct.pack_into("<II", data, 0x200, 0x90000000, 0x910C0020)
        self.assertEqual(list(audit.direct_references(data, section, target)), [])

    def test_negative_pc_relative_immediate(self):
        data = fixture()
        # ADR x0, PC-0x100: imm21 = -256.
        struct.pack_into("<II", data, 0x200, 0x10FFF800, 0)
        section = audit.parse_image(data)["sections"][0]
        self.assertEqual(list(audit.direct_references(data, section, {BASE + 0x100})),
            [(BASE + 0x200, BASE + 0x100, 4, "ADR")])

    def test_unpinned_and_truncated_input_is_rejected(self):
        data = fixture()
        with self.assertRaisesRegex(audit.InvalidImage, "SHA-256"):
            audit.analyze(data)
        for length in (0, 31, 40, 270):
            with self.assertRaises(audit.InvalidImage):
                audit.parse_image(data[:length])
        struct.pack_into("<I", data, 4, 0x01000007)
        with self.assertRaisesRegex(audit.InvalidImage, "ARM64"):
            audit.parse_image(data)

    def test_malformed_commands_sections_and_uleb_are_rejected(self):
        for offset, value in [(20, 8), (36, 4), (144, 0xFFFFFF), (152, 0xFFFFFF), (272, 0xFFFFFF)]:
            with self.subTest(offset=offset):
                data = fixture()
                struct.pack_into("<I", data, offset, value)
                with self.assertRaises(audit.InvalidImage):
                    audit.parse_image(data)
        data = fixture()
        data[0x400:0x410] = bytes([0x80] * 16)
        with self.assertRaisesRegex(audit.InvalidImage, "ULEB128"):
            audit.parse_image(data)
        data = fixture()
        struct.pack_into("<I", data, 276, 1)
        with self.assertRaises(audit.InvalidImage):
            audit.parse_image(data)

    def test_function_boundaries_reject_cross_function_reference(self):
        image = audit.parse_image(fixture())
        self.assertIsNone(audit.function_for(image, BASE + 0x21C, 8))
        self.assertIsNone(audit.function_for(image, BASE + 0x100, 4))
        self.assertEqual(audit.function_for(image, BASE + 0x224, 4)["address"], BASE + 0x220)


    def test_direct_calls_and_tail_branches_are_distinguished(self):
        data = fixture()
        struct.pack_into("<I", data, 0x200, 0x94000008)
        struct.pack_into("<I", data, 0x224, 0x17FFFFF7)
        image = audit.parse_image(data)
        result = list(audit.direct_callers(data, image, {BASE + 0x200, BASE + 0x220}))
        self.assertEqual([r["encoding"] for r in result], ["BL", "B-tail-or-jump"])
        self.assertEqual([r["targetAddress"] for r in result], [BASE + 0x220, BASE + 0x200])
        self.assertEqual(result[0]["callerFunctionAddress"], BASE + 0x200)


if __name__ == "__main__":
    unittest.main()
