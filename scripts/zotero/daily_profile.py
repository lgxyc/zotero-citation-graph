"""Validate the explicitly selected macOS Zotero profile before local delivery."""

import configparser
from pathlib import Path


def resolve(profile: Path) -> Path:
    root = Path.home() / "Library/Application Support/Zotero"
    registry = root / "profiles.ini"
    if profile.parent != root / "Profiles" or profile.resolve(strict=True) != profile:
        raise ValueError("Select a direct, non-symlinked Zotero profile under Profiles")
    if registry.is_symlink():
        raise ValueError("Refusing a symlinked profiles.ini")
    config = configparser.ConfigParser(interpolation=None)
    try:
        config.read_string(registry.read_text(encoding="utf-8-sig"))
    except configparser.Error as error:
        raise ValueError("Invalid Zotero profiles.ini") from error
    if config.defaults() or config.get("General", "StartWithLastProfile", fallback="1") != "1":
        raise ValueError("Cannot establish automatic Zotero profile selection")

    defaults = set()
    matches = 0
    for name in config.sections():
        section = config[name]
        if name.startswith("Install"):
            defaults.add(root / section.get("Default", ""))
        elif name.startswith("Profile"):
            path = Path(section.get("Path", ""))
            relative = section.get("IsRelative")
            if relative != ("0" if path.is_absolute() else "1") or not section.get("Path"):
                raise ValueError("Invalid Zotero profile registration")
            registered = root / path
            matches += registered == profile
            if section.get("Default", "0") == "1":
                defaults.add(registered)
    if matches != 1 or defaults != {profile}:
        raise ValueError("Selected profile is not the unique registered Zotero default")
    prefs = profile / "prefs.js"
    extensions = profile / "extensions"
    if prefs.is_symlink() or not prefs.is_file() or extensions.is_symlink() or not extensions.is_dir():
        raise ValueError("Expected an existing prefs.js and extensions directory without symlinks")
    return profile
