"""Exercise paper chat with a fictional PDF in a disposable Zotero profile.

Requires a logged-in Codex CLI. Sends fictional questions to Codex.
"""
from pathlib import Path
import sys
import tempfile


def sample_pdf(lines=None):
    stream = "\n".join(lines or [
        "q 1 0 0 rg 120 300 m 220 300 l 170 390 l h f Q",
        "q 0 0.75 0 rg 280 300 90 90 re f Q",
        "BT /F1 12 Tf 40 600 Td (The winter signal is turquoise.) Tj ET",
        "BT /F1 12 Tf 40 200 Td (The clock ticks once per minute.) Tj ET",
        "BT /F1 12 Tf 270 600 Td (A sensor tracks the night sky.) Tj ET",
        "BT /F1 12 Tf 270 200 Td (The telescope records ultra-) Tj "
        "0 -16 Td (violet light.) Tj ET",
    ])
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] "
        "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
    ]
    pdf = "%PDF-1.4\n"
    offsets = ["0000000000 65535 f "]
    for index, obj in enumerate(objects, 1):
        offsets.append(f"{len(pdf):010} 00000 n ")
        pdf += f"{index} 0 obj\n{obj}\nendobj\n"
    start = len(pdf)
    pdf += "xref\n0 6\n" + "\n".join(offsets)
    return pdf + f"\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n"


if __name__ == "__main__":
    from run import run

    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        (root / "sample.pdf").write_text(sample_pdf())
        run(sys.argv[1], Path(sys.argv[2]), root, Path(__file__).with_name("chat-evidence.js" if "--evidence" in sys.argv else "chat.js"))
