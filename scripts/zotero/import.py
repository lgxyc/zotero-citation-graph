"""Exercise the import dialog with fictional records in a disposable Zotero profile."""

from pathlib import Path
import sys
import tempfile

from run import run


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as root:
        run(sys.argv[1], Path(sys.argv[2]), Path(root).resolve(), Path(__file__).with_suffix(".js"))
