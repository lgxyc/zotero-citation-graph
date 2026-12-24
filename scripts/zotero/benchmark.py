"""Run each graph size in a fresh, disposable Zotero profile."""

from pathlib import Path
import sys
import tempfile

from run import run

script = Path(__file__).with_suffix(".js").read_text()
for size in map(int, sys.argv[3:]):
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        probe = root / "benchmark.js"
        probe.write_text(script.replace("SAMPLE_SIZE", str(size)))
        run(sys.argv[1], Path(sys.argv[2]), root, probe)
