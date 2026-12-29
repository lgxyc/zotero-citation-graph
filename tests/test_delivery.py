import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch, Mock
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/zotero"))
import deliver


class Delivery(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.profile = self.root / "profile"
        (self.profile / "extensions").mkdir(parents=True)
        self.target = self.profile / "extensions" / deliver.ADDON
        self.old = self.root / "old.xpi"
        self.new = self.root / "new.xpi"
        for path in (self.old, self.new):
            with zipfile.ZipFile(path, "w") as archive:
                archive.writestr("manifest.json", '{"version":"1.0.0"}')
                archive.writestr("bootstrap.js", path.name)
        self.target.write_bytes(self.old.read_bytes())
        self.receipt = self.profile / "citation-graph-loaded.json"

    def attempt(self, mode):
        def launch(command, **kwargs):
            self.assertEqual(command[-1], str(self.profile))
            self.assertEqual(kwargs.get("cwd"), Path.home())
            self.assertEqual(self.target.read_bytes(), self.new.read_bytes())
            self.assertEqual(list(self.profile.rglob("*.xpi")), [self.target])
            if mode != "missing":
                nonce = self.receipt.with_suffix(".json.requested").read_text()
                self.receipt.write_text(json.dumps(dict(version="10", commit=mode,
                                                        nonce="old" if mode == "stale" else nonce)))
            return Mock(poll=lambda: None)

        with patch.object(deliver, "stopped"), patch.object(deliver.subprocess, "Popen", launch), patch.object(deliver.time, "sleep"):
            deliver.install(self.profile, self.new, self.old, "stale" if mode == "stale" else "current")

    def test_success(self):
        with contextlib.redirect_stdout(io.StringIO()) as output:
            self.attempt("current")
        self.assertIn("Ready for manual review: current Zotero 10", output.getvalue())

    def test_pending(self):
        self.target.write_bytes(self.new.read_bytes())
        with self.assertRaisesRegex(SystemExit, "differs"):
            self.attempt("current")
        self.assertEqual(self.target.read_bytes(), self.new.read_bytes())
        self.assertFalse(list(self.profile.glob("citation-graph-backup-*")))

    def test_no_load(self):
        with self.assertRaisesRegex(SystemExit, "No startup"):
            self.attempt("missing")

    def test_same_version_wrong_build(self):
        with self.assertRaisesRegex(SystemExit, "Wrong runtime"):
            self.attempt("previous")

    def test_stale_receipt(self):
        with self.assertRaisesRegex(SystemExit, "Wrong runtime"):
            self.attempt("stale")
