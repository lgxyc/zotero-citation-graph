"""Compare or export linked skills using the distribution's tracked file list."""

import argparse
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "toolkit/.agents/skills"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sync", action="store_true", help="copy linked sources into the distribution")
    args = parser.parse_args()
    changes = []
    for name in ("link-paper", "zotero-mcp"):
        source = ROOT / ".agents/skills" / name
        if not source.is_symlink():
            if args.sync:
                parser.error(f"Expected a linked source for {name}")
            continue
        folder = DIST / name
        paths = subprocess.check_output(["git", "ls-files", "-z", "."], cwd=folder).decode().split("\0")
        for relative in filter(None, paths):
            src, dst = source / relative, folder / relative
            if not src.resolve(strict=True).is_relative_to(source.resolve()) or src.is_symlink():
                parser.error(f"Unexpected source link in {name}/{relative}")
            if dst.resolve(strict=True) != dst:
                parser.error(f"Unexpected distribution link in {name}/{relative}")
            content = src.read_bytes()
            if content != dst.read_bytes():
                changes.append((dst, content))
    for path, content in changes:
        print(path.relative_to(ROOT))
        if args.sync:
            path.write_bytes(content)
    if changes and not args.sync:
        parser.error("Linked skills changed. Run python3 scripts/sync-skills.py --sync")


if __name__ == "__main__":
    main()
