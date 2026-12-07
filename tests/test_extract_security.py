"""Resource/path safety checks for the extractor."""
from __future__ import annotations

import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "py"))

from extract import ExtractError, _epub_text  # noqa: E402


class EpubSafetyTest(unittest.TestCase):
    def test_rejects_zip_path_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "bad.epub"
            with zipfile.ZipFile(path, "w") as zf:
                zf.writestr("META-INF/container.xml", "<container/>")
                zf.writestr("../outside.txt", "x")
            with self.assertRaises(ExtractError):
                _epub_text(str(path))

    def test_rejects_oversized_entry_before_reading_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "big.epub"
            with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("META-INF/container.xml", "<container/>")
                # A tiny compressed payload that expands past the 64 MB entry cap.
                zf.writestr("big.bin", b"\0" * (65 * 1024 * 1024))
            with self.assertRaises(ExtractError):
                _epub_text(str(path))


if __name__ == "__main__":
    unittest.main(verbosity=2)