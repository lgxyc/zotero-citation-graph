from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/zotero"))
import deliver


class ReviewMerge(unittest.TestCase):
    def merge(self, base, installed, incoming):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            paths = []
            for name, files in (("base", base), ("installed", installed), ("incoming", incoming)):
                path = root / (name + ".xpi")
                with zipfile.ZipFile(path, "w") as archive:
                    for filename, data in files.items():
                        archive.writestr(filename, data)
                paths.append(path)
            output = root / "merged.xpi"
            before = paths[1].read_bytes()
            try:
                deliver.merge_packages(*paths, output)
            finally:
                self.assertEqual(paths[1].read_bytes(), before)
            with zipfile.ZipFile(output) as archive:
                return {name: archive.read(name) for name in archive.namelist()}

    def test_independent_features(self):
        base = {"content/style.css": b"old", "content/view.js": b"old"}
        installed = {**base, "content/style.css": b"polished"}
        incoming = {**base, "content/view.js": b"grouped"}
        self.assertEqual(self.merge(base, installed, incoming),
                         {"content/style.css": b"polished", "content/view.js": b"grouped"})

    def test_separate_changes_in_same_file(self):
        middle = b"".join(f"line {n}\n".encode() for n in range(12))
        base = {"content/view.js": b"header\n" + middle + b"footer\n"}
        installed = {"content/view.js": b"compact header\n" + middle + b"footer\n"}
        incoming = {"content/view.js": b"header\n" + middle + b"new footer\n"}
        self.assertEqual(self.merge(base, installed, incoming),
                         {"content/view.js": b"compact header\n" + middle + b"new footer\n"})

    def test_conflicting_edits_stop_delivery(self):
        with self.assertRaises(SystemExit):
            self.merge({"view.js": b"old\n"}, {"view.js": b"left\n"}, {"view.js": b"right\n"})

    def test_additions_and_deletions_on_both_sides(self):
        base = {"one": b"1", "two": b"2"}
        installed = {"one": b"1", "icon.png": b"\x00\xff"}
        incoming = {"two": b"2", "empty.js": b""}
        self.assertEqual(self.merge(base, installed, incoming), {"icon.png": b"\x00\xff", "empty.js": b""})

    def test_delete_edit_conflict(self):
        with self.assertRaises(SystemExit):
            self.merge({"view.js": b"old"}, {}, {"view.js": b"changed"})
