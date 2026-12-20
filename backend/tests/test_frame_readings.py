import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import library


class ReadingTests(unittest.TestCase):
    def test_reviewed_values_belong_to_exact_image(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(library.settings, "media_dir", Path(folder)):
            path = Path(folder) / "frame.jpg"
            path.write_bytes(b"original")
            note = {"text": "f/2.8", "sha256": hashlib.sha256(b"original").hexdigest()}
            with patch.object(library, "_READINGS", {path.name: note}):
                self.assertEqual(library._reading(path.name), "f/2.8")
                self.assertIsNone(library._reading("another.jpg"))
                path.write_bytes(b"new")
                self.assertIsNone(library._reading(path.name))
                path.unlink()
                self.assertIsNone(library._reading(path.name))
