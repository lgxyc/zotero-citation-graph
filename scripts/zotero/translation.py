"""Test a fictional PDF with signed-in Codex and inspect both Gecko exports with pdftotext."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unicodedata

from chat import sample_pdf
from run import run


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        (root / "sample.pdf").write_text(sample_pdf())
        run(sys.argv[1], Path(sys.argv[2]), root, Path(__file__).with_suffix(".js"))
        for mode in ("true", "false"):
            path = root / "data" / (mode + ".pdf")
            raw = subprocess.check_output(["pdftotext", "-enc", "UTF-8", path, "-"])
            text = unicodedata.normalize("NFKC", raw.decode("utf-8"))
            if "冬季信号呈蓝绿色" not in text or "森林" not in text:
                raise RuntimeError("Missing translated paragraphs")
            if ("The winter signal is turquoise." in text) != (mode == "true"):
                raise RuntimeError("PDF contains the wrong language selection")
