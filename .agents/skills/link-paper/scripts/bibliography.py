"""Extract references from the text layer of a local PDF."""

import re
import subprocess
import unicodedata
from collections import Counter
from pathlib import Path

HEADING = re.compile(r"(?:\d+\.?)?(?:references|bibliography|参考文献)[:：]?", re.IGNORECASE)
END = re.compile(
    r"append(?:ix|ices)\b|acknowledg(e)?ments?\b|author biographies\b|(?-i:A [A-Z ]{6,}$)|"
    r".{1,65}\breceived (?:the |his |her )?(?:[BMD]\.?[A-Z]|Ph\.?D|bachelor|master)",
    re.IGNORECASE,
)
BRACKET = re.compile(r"\[(\d{1,3})\]")
PERIOD = re.compile(r"(\d{1,3})\.(?=\s)")
AUTHOR = re.compile(r"[^\W\d_]+(?:[-’'][^\W\d_]+)*,\s*[A-Z]\.")
YEAR_END = re.compile(r"\b(?:19|20)\d{2}[a-z]?\)?\.$")
PAGE_RANGE = re.compile(r"\d[-–—]$")
KEY = re.compile(r"\[(?:[A-Za-z]{1,16}\+?\d{2}[a-z]?|[\w. -]{1,55}\(\d{4}[a-z]?\))\]")
FOOTER = re.compile(r"\d{1,4}(?: +\d{1,4})?|Authorized licensed use limited to:.*")


def parse(text: str) -> list[str]:
    text = re.sub(r"(\[[A-Za-z]+\+)\s*\n(\d\d[a-z]?\])", r"\1\2", unicodedata.normalize("NFKC", text))
    pages = text.split("\f")
    headers = Counter(page.partition("\n")[0].strip() for page in pages)
    lines = iter(text.splitlines())
    for line in lines:
        if HEADING.fullmatch("".join(line.split())):
            break
    entries = []
    style = None
    for line in lines:
        line = line.strip()
        if not line or FOOTER.fullmatch(line) or headers[line] > 1:
            continue
        if END.match(line):
            break
        if style is None:
            style = next((fmt for fmt in (BRACKET, PERIOD, KEY, AUTHOR) if fmt.match(line)), None)
            if style is None:
                # A running title and page number can follow the section heading.
                if re.search(r"\s\d{1,4}$", line):
                    continue
                return []
        # A wrapped page range can look like a new entry even in a "1." list.
        if entries and PAGE_RANGE.search(entries[-1]) and line[0].isdigit():
            entries[-1] += line
            continue
        marker = style.match(line)
        if style is AUTHOR:
            # A wrapped coauthor list can also start with a surname and initials.
            if entries and not YEAR_END.search(entries[-1]):
                marker = None
            elif not marker:
                break
        if marker:
            if style in (BRACKET, PERIOD) and int(marker[1]) != len(entries) + 1:
                if len(entries) < 2:
                    return []
                break
            entries.append(line)
        elif entries:
            # Preserve hyphens in URLs and identifiers, which may be significant.
            previous = entries[-1].split()[-1]
            if re.search(r"[a-z]-$", previous) and line[0].islower() and "/" not in previous:
                entries[-1] = entries[-1][:-1] + line
            else:
                entries[-1] += " " + line
    if style is AUTHOR and entries and not YEAR_END.search(entries[-1]):
        entries.pop()
    if len(entries) == 1 and not re.match(r'^\[1\] [A-Z]\. .+?[“"].+?[”"].+?(?:19|20)\d\d\b', entries[0]):
        return []
    return [entry for entry in entries if 20 <= len(entry) <= 1800]


def extract(path: Path) -> list[str]:
    # Layout sorting can separate a column of reference numbers from the entries.
    output = subprocess.check_output(
        ["pdftotext", "-raw", "-enc", "UTF-8", str(path.resolve()), "-"],
        stderr=subprocess.PIPE,
        timeout=45,
    )
    return parse(output.decode("utf-8"))
