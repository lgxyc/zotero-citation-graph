#!/usr/bin/env bash
# Rasterize the pinned arXiv v7 PDF, then run English OCR on those images alone.
set -euo pipefail
if [[ $# != 2 || $1 != /* || ! -f $1 || -e $2 ]]; then
    echo "Usage: bash derive.sh /absolute/path/1706.03762v7.pdf new-output-directory" >&2
    exit 2
fi
source_pdf=$1
expected=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["1706.03762v7"]["sha256"])' "$(dirname "$0")/papers.json")
if [[ $(shasum -a 256 "$source_pdf" | cut -d ' ' -f1) != "$expected" ]]; then
    echo "Unexpected SHA-256 for arXiv:1706.03762v7" >&2
    exit 1
fi
mkdir -- "$2"
cd -- "$2"
export LC_ALL=C OMP_THREAD_LIMIT=2 TMPDIR="$PWD"
work=$(mktemp -d "$PWD/raster.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
cd "$work"
gs -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=pdfimage8 -r200 -o scan.pdf "$source_pdf"
pdftoppm -gray -r 200 scan.pdf page
printf '%s\n' page-??.pgm > pages.txt
test "$(wc -l <pages.txt)" -eq 15
tesseract pages.txt ocr -l eng --dpi 200 pdf
# Keep the page content without variable creation dates or document IDs.
for kind in scan ocr; do
    file="../attention-$kind.pdf"
    qpdf --deterministic-id --empty --pages "$kind.pdf" 1-z -- "$file"
    qpdf --check "$file"
    test "$(pdfinfo "$file" | awk '/^Pages:/ {print $2}')" = 15
    pdftotext "$file" "$kind.txt"
done
python3 -B - <<'PY'
from pathlib import Path
import hashlib
import json

if Path("scan.txt").read_text().strip():
    raise SystemExit("Scan still contains embedded text")
pages = Path("ocr.txt").read_text().rstrip("\f").split("\f")
if len(pages) != 15 or not all(page.strip() for page in pages):
    raise SystemExit("Expected 15 non-empty OCR pages")
checks = [(1, "The dominant sequence transduction models"), (1, "28.4"), (1, "41.8"), (4, "We compute the dot products")]
for number, text in checks:
    if text not in " ".join(pages[number-1].split()):
        raise SystemExit(f"OCR mismatch on page {number}: {text}")
files = [Path("../attention-scan.pdf"), Path("../attention-ocr.pdf")]
hashes = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in files}
report = dict(sha256=hashes, pages=len(pages), blankScan=True, recognized=[len(page.strip()) for page in pages], checks=checks)
Path("../ocr-report.json").write_text(json.dumps(report, indent=2) + "\n")
PY
