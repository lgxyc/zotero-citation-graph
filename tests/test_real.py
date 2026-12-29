from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/zotero"))
import real


class PaperCache(unittest.TestCase):
    def test_corrupt_cache_stops_before_zotero_and_preserves_the_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            paper = root / "1706.03762v7.pdf"
            paper.write_bytes(b"truncated")
            with self.assertRaisesRegex(SystemExit, "Unexpected cached PDF digest"):
                real.check("unused", root / "unused.xpi", root / "evidence", cache=root)
            self.assertEqual(paper.read_bytes(), b"truncated")

    def test_write_requires_explicit_isolated_client_and_one_graph_run(self):
        for cases, client in ((["graph"], None), (real.CASES, "unused"), (["graph", "graph"], "unused")):
            with self.assertRaisesRegex(SystemExit, "single-write requires"):
                real.check("unused", None, None, cases, mcp_python=client, single_write=True)

    def test_interruption_requires_both_driver_marker_and_screenshot(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            journal = out / "vision.json"
            journal.write_text('[{"step":"desktop-interruption"}]')
            self.assertFalse(real.interrupted(out, "vision"))
            (out / "vision-failure.png").touch()
            self.assertTrue(real.interrupted(out, "vision"))
            journal.write_text('[{"step":"failure","details":"incorrect answer"}]')
            self.assertFalse(real.interrupted(out, "vision"))
