# SPDX-License-Identifier: GPL-3.0-or-later
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("vp_archive", Path(__file__).resolve().parents[1] / "scripts/zip-directory.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ArchiveTests(unittest.TestCase):
    def test_archive_is_private_and_does_not_replace_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "report with spaces"
            source.mkdir()
            (source / "report.json").write_text("{}\n")
            output = root / "report.zip"
            module.archive_directory(source, output)
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            with zipfile.ZipFile(output) as archive:
                self.assertEqual(archive.namelist(), ["report.json"])
                self.assertEqual(archive.read("report.json"), b"{}\n")
            original = output.read_bytes()
            with self.assertRaises(ValueError):
                module.archive_directory(source, output)
            self.assertEqual(output.read_bytes(), original)

    def test_symlinks_and_archives_inside_reports_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "report"
            source.mkdir()
            (root / "private").write_text("private data")
            (source / "link").symlink_to(root / "private")
            output = root / "report.zip"
            with self.assertRaises(ValueError):
                module.archive_directory(source, output)
            self.assertFalse(output.exists())
            with self.assertRaises(ValueError):
                module.archive_directory(source, source / "self.zip")
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["private", "report"])


if __name__ == "__main__":
    unittest.main()
