from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/zotero"))
import run


class ProbeFixture(unittest.TestCase):
    def test_default_and_delivery_probe_have_a_sample_before_launch(self):
        for probe in (None, Path(run.__file__).with_name("probe.js").resolve()):
            with self.subTest(probe=probe), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                package = root / "candidate.xpi"
                with zipfile.ZipFile(package, "w") as archive:
                    archive.write(Path(__file__).resolve().parents[1] / "manifest.json", "manifest.json")
                with patch.object(run.subprocess, "Popen", side_effect=InterruptedError):
                    with self.assertRaises(InterruptedError):
                        run.run("unused", package, root, probe)
                self.assertTrue((root / "sample.pdf").read_bytes().startswith(b"%PDF-"))
