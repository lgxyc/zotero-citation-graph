import errno
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/zotero"))
import run


class ProbeDirectory(unittest.TestCase):
    def test_late_file_is_removed_without_rerunning_probe_or_hiding_its_failure(self):
        original = os.rmdir
        writes = 0

        def write_before_removal(path, *args, **kwargs):
            nonlocal writes
            if Path(path) == root and not writes:
                (root / "late").touch()
                writes += 1
            return original(path, *args, **kwargs)

        with self.assertRaisesRegex(SystemExit, "failed probe"):
            with patch("os.rmdir", write_before_removal), run.probe_directory() as root:
                (root / "profile").mkdir()
                raise SystemExit("failed probe")
        self.assertEqual(writes, 1)
        self.assertFalse(root.exists())

    def test_persistent_contention_and_other_errors_remain_visible(self):
        for code in (errno.ENOTEMPTY, errno.EACCES):
            with self.subTest(code=code):
                with patch("run.time.sleep") as sleep, patch("run.shutil.rmtree", side_effect=OSError(code, "blocked")):
                    with self.assertRaises(OSError) as caught, run.probe_directory() as root:
                        self.addCleanup(root.rmdir)
                    self.assertEqual(caught.exception.errno, code)
                    self.assertEqual(sleep.call_count > 0, code == errno.ENOTEMPTY)
