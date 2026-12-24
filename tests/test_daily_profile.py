import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from scripts.zotero.daily_profile import resolve


class DailyProfileTest(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        home = Path(temporary.name).resolve()
        environment = patch.dict(os.environ, HOME=str(home))
        environment.start()
        self.addCleanup(environment.stop)
        root = home / "Library/Application Support/Zotero"
        self.registry = root / "profiles.ini"
        self.profile = root / "Profiles/daily"
        (self.profile / "extensions").mkdir(parents=True)
        (self.profile / "prefs.js").touch()
        self.entry = "[Profile0]\nIsRelative=1\nPath=Profiles/daily\n"
        self.registry.write_text(self.entry + "Default=1\n")

    def test_registered_defaults(self):
        install = "[InstallABC]\nDefault=Profiles/daily\n"
        for selection in ("Default=1\n", install, "Default=1\n" + install):
            self.registry.write_text(self.entry + selection)
            self.assertEqual(resolve(self.profile), self.profile)

    def test_uncertain_selection(self):
        for text in (
            self.entry,
            self.entry + "Default=1\n[InstallABC]\nDefault=Profiles/other\n",
            self.entry + "Default=1\n[General]\nStartWithLastProfile=0\n",
            self.entry + "Default=1\n" + self.entry.replace("Profile0", "Profile1"),
            "[InstallABC]\nDefault=Profiles/daily\n",
            self.entry.replace("Profiles/", "Profiles/../Profiles/") + "Default=1\n",
        ):
            with self.subTest(text=text), self.assertRaises(ValueError):
                self.registry.write_text(text)
                resolve(self.profile)

    def test_wrong_profile(self):
        other = self.profile.with_name("other")
        other.mkdir()
        with self.assertRaises(ValueError):
            resolve(other)

    def test_missing_or_redirected_files(self):
        for path in (self.profile / "prefs.js", self.profile / "extensions", self.registry, self.profile):
            moved = path.with_name("moved")
            path.rename(moved)
            with self.assertRaises((OSError, ValueError)):
                resolve(self.profile)
            path.symlink_to(moved)
            with self.assertRaises(ValueError):
                resolve(self.profile)
            path.unlink()
            moved.rename(path)
