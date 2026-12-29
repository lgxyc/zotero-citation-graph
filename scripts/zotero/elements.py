"""Exercise element navigation on a fictional PDF, without sending any question."""

from pathlib import Path
import sys
import tempfile

from chat import sample_pdf
from run import run


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        (root / "sample.pdf").write_text(sample_pdf([
            "q 0 0.75 0 rg 100 480 90 90 re f Q",
            "BT /F1 12 Tf 60 460 Td (Figure 1: Winter signal) Tj ET",
            "BT /F1 12 Tf 60 400 Td (Table 2: Durations) Tj ET",
            "BT /F1 12 Tf 60 340 Td (Algorithm 3: Detect colors) Tj ET",
            "BT /F1 12 Tf 60 280 Td (y = x + 1 \\(4\\)) Tj ET",
            "BT /F1 12 Tf 60 220 Td (References) Tj ET",
            "BT /F1 12 Tf 60 160 Td ([1] Frost. Night skies. 2025.) Tj ET",
        ]))
        run(sys.argv[1], Path(sys.argv[2]), root, Path(__file__).with_suffix(".js"))
