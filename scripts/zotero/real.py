"""Run live Zotero checks against versioned public papers in disposable profiles."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
from urllib.request import urlopen

from run import run

SOURCE = Path(__file__).parent
CACHE = Path.home() / ".cache/zotero-research-workspace/papers"
CASES = (
    "graph", "annotation", "chat", "bilingual", "research", "selection", "vision", "dialog",
    "summary", "filters", "prompts", "tools", "recovery", "saved", "paste", "ranges", "restart",
)

EXTRA = ("scan", "ocr", "mineru")


def interrupted(output, case):
    journal = output / f"{case}.json"
    if not journal.exists() or not (output / f"{case}-failure.png").is_file():
        return False
    events = json.loads(journal.read_text())
    return bool(events) and events[-1]["step"] == "desktop-interruption"


def check(binary, xpi, output, cases=CASES, cache=CACHE, mcp_python=None, derivatives=None, single_write=False):
    if single_write and (not mcp_python or list(cases) != ["graph"]):
        raise SystemExit("--single-write requires --mcp-python and only --case graph")
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    cache.mkdir(parents=True, exist_ok=True)
    metadata = json.loads((SOURCE / "papers.json").read_text())
    failures = []
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        papers = []
        for key, paper in metadata.items():
            if paper.get("metadataOnly"):
                papers.append(dict(url="https://arxiv.org/abs/" + key, **paper))
                continue
            digest = paper["sha256"]
            url = "https://arxiv.org/pdf/" + key
            path = (cache / (key + ".pdf")).resolve()
            if not path.exists():
                with urlopen(url, timeout=60) as response:
                    data = response.read()
                if hashlib.sha256(data).hexdigest() != digest:
                    raise SystemExit("Unexpected download digest for " + url)
                with tempfile.NamedTemporaryFile(dir=cache, delete=False) as pending:
                    pending.write(data)
                try:
                    os.link(pending.name, path)
                finally:
                    os.unlink(pending.name)
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise SystemExit("Unexpected cached PDF digest for " + url)
            papers.append(dict(url=url, path=str(path), **paper))
        inputs = dict(xpi=hashlib.sha256(xpi.read_bytes()).hexdigest(), papers=metadata)
        (output / "inputs.json").write_text(json.dumps(inputs, indent=2))
        for case in dict.fromkeys(cases):
            print("Checking", case, flush=True)
            port = None
            if mcp_python and case == "graph":
                with socket.socket() as sock:
                    sock.bind(("127.0.0.1", 0))
                    port = sock.getsockname()[1]

            def check_client(path):
                subprocess.run([mcp_python, str(SOURCE.parent / "check-mcp.py"), "--live", str(port), str(path)]
                               + (["--single-write"] if single_write else []), check=True, timeout=110)

            config = dict(output=str(output), papers=papers, case=case, mcp=port, singleWrite=single_write)
            if case in ("scan", "ocr"):
                if not derivatives:
                    raise SystemExit("Supply --derivatives from the pinned paper OCR preparation")
                path = derivatives.resolve() / f"attention-{case}.pdf"
                digest = hashlib.sha256(path.read_bytes()).hexdigest()
                report = json.loads((path.parent / "ocr-report.json").read_text())
                if report["sha256"][path.name] != digest:
                    raise SystemExit("Unexpected derivative digest for " + path.name)
                config["papers"] = [dict(papers[0], path=str(path), sha256=digest, derivative=case)]
            if case == "paste":
                image = output / "figure2"
                subprocess.run(["pdftoppm", "-png", "-f", "4", "-l", "4", "-singlefile", "-r", "144",
                                "-x", "275", "-y", "124", "-W", "276", "-H", "352", papers[0]["path"], str(image)],
                               check=True)
                config["image"] = str(image.with_suffix(".png"))
            scripts = ["real-input", "real-import", "real-native", "real", "real-" + ("extraction" if case in EXTRA else case)]
            if case in ("chat", "vision", "dialog", "prompts", "paste", "ranges", "restart", *EXTRA):
                scripts.append("real-reader-chat")
            if case in ("annotation", "selection", "ranges"):
                scripts.append("real-passage")
            if case == "graph":
                scripts.extend(["real-pane", "real-scope", "real-settings"])
            driver = "const fixture = " + json.dumps(config) + ";\n" + "\n".join(
                (SOURCE / (name + ".js")).read_text() for name in scripts)
            for attempt in range(1, 4):
                folder = root / (case if attempt == 1 else f"{case}-{attempt}")
                folder.mkdir()
                if case == "recovery":
                    (folder / "profile/citation-graph-translations").mkdir(mode=0o500, parents=True)
                probe = folder / "real.js"
                probe.write_text(driver)
                if hashlib.sha256(xpi.read_bytes()).hexdigest() != inputs["xpi"]:
                    raise SystemExit("XPI changed during acceptance")
                try:
                    run(binary, xpi, folder, probe, timeout=1200 if case == "restart" else 420,
                        gecko_menus=True, api_port=port, on_ready=check_client if port else None)
                    break
                except (SystemExit, subprocess.SubprocessError) as exc:
                    print(case, exc, flush=True)
                    if port or attempt == 3 or not interrupted(output, case):
                        failures.append(case)
                        break
                    archive = output / f"{case}-interrupted-{attempt}"
                    archive.mkdir()
                    for file in [output / f"{case}.json", *output.glob(f"{case}-*.png")]:
                        file.rename(archive / file.name)
                    print(f"Desktop interrupted {case}, starting fresh attempt {attempt + 1}", flush=True)
    if failures:
        raise SystemExit("Failed checks: " + ", ".join(failures))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary")
    parser.add_argument("xpi", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--papers", type=Path, default=CACHE)
    parser.add_argument("--case", choices=CASES + EXTRA, action="append")
    parser.add_argument("--mcp-python")
    parser.add_argument("--derivatives", type=Path)
    parser.add_argument("--single-write", action="store_true", help="Request one manual approval in the disposable library")
    args = parser.parse_args()
    check(args.binary, args.xpi, args.output, args.case or CASES, args.papers, args.mcp_python, args.derivatives, args.single_write)


if __name__ == "__main__":
    main()
