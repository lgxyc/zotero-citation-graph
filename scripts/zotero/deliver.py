"""Explicit macOS delivery of a committed build after disposable-profile checks."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import zipfile

import daily_profile
import real
import run

BINARY = Path("/Applications/Zotero.app/Contents/MacOS/zotero")
ADDON = "{ef66584e-6767-4e53-aade-3097214a2c4d}.xpi"


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def build(commit, directory):
    directory.mkdir()
    archive = directory / "source.zip"
    git("archive", "--format=zip", "-o", str(archive), commit)
    with zipfile.ZipFile(archive) as source:
        source.extractall(directory)
    subprocess.run(["node", "scripts/build.mjs"], cwd=directory, check=True)
    xpi, = (directory / "build").glob("*.xpi")
    return xpi


def contents(path):
    with zipfile.ZipFile(path) as archive:
        files = [entry for entry in archive.infolist() if not entry.is_dir()]
        result = {entry.filename: hashlib.sha256(archive.read(entry)).digest() for entry in files}
        require(len(result) == len(files), "Duplicate XPI entries")
        return result


def stamp(commit):
    return """
    const receipt = Services.dirsvc.get("ProfD", Components.interfaces.nsIFile).path + "/citation-graph-loaded.json";
    if (await IOUtils.exists(receipt + ".requested")) {
        await IOUtils.writeUTF8(receipt, JSON.stringify({commit: "%s", version: Zotero.version,
            nonce: await IOUtils.readUTF8(receipt + ".requested")}));
    }""" % commit


def merge_packages(base, installed, incoming, output):
    versions = [contents(path) for path in (base, installed, incoming)]
    with zipfile.ZipFile(installed) as current, zipfile.ZipFile(incoming) as new, zipfile.ZipFile(base) as old:
        with zipfile.ZipFile(output, "x", zipfile.ZIP_DEFLATED) as result:
            for name in sorted(set().union(*versions)):
                before, local, change = (version.get(name) for version in versions)
                if before == change or local == change:
                    if local is not None:
                        result.writestr(name, current.read(name))
                elif local == before:
                    if change is not None:
                        result.writestr(name, new.read(name))
                else:
                    require(None not in (before, local, change), "Conflicting addition or deletion: " + name)
                    with tempfile.TemporaryDirectory() as tmp:
                        paths = [Path(tmp) / key for key in ("local", "base", "incoming")]
                        for path, archive in zip(paths, (current, old, new)):
                            path.write_bytes(archive.read(name))
                        merged = subprocess.run(["git", "merge-file", "-p", *paths], stdout=subprocess.PIPE)
                        require(merged.returncode == 0, "Conflicting edits: " + name)
                        result.writestr(name, merged.stdout)


def restamp(source, destination, previous=None, commit=None):
    start = b"await CitationGraph.startup({ id, version, rootURI });"
    with zipfile.ZipFile(source) as archive, zipfile.ZipFile(destination, "x", zipfile.ZIP_DEFLATED) as result:
        require("bootstrap.js" in archive.namelist(), "Missing bootstrap")
        for entry in archive.infolist():
            data = archive.read(entry)
            if entry.filename == "bootstrap.js":
                old = start + (stamp(previous).encode() if previous else b"")
                require(data.count(old) == 1, "Unknown startup implementation")
                data = data.replace(old, start + (stamp(commit).encode() if commit else b""))
                require(data.count(b"citation-graph-loaded.json") == int(bool(commit)), "Unexpected startup receipt")
            result.writestr(entry.filename, data)


def close_zotero():
    if subprocess.run(["pgrep", "-ix", "zotero"], stdout=subprocess.DEVNULL).returncode == 1:
        return
    subprocess.run(["osascript", "-e", 'tell application "Zotero" to quit'], check=True)
    for _ in range(60):
        if subprocess.run(["pgrep", "-ix", "zotero"], stdout=subprocess.DEVNULL).returncode == 1:
            return
        time.sleep(0.5)
    raise SystemExit("Zotero did not quit normally")


def stopped():
    require(subprocess.run(["pgrep", "-ix", "zotero"], stdout=subprocess.DEVNULL).returncode == 1,
            "Close Zotero before delivery")


def install(profile, candidate, baseline, commit):
    target = profile / "extensions" / ADDON
    receipt = profile / "citation-graph-loaded.json"
    request = receipt.with_suffix(".json.requested")
    stopped()
    require(target.is_file() and not target.is_symlink(), "Expected an existing regular XPI")
    require(not receipt.exists() and not receipt.is_symlink(), "Unresolved previous delivery receipt")
    with request.open("x") as lock:
        nonce = os.urandom(32).hex()
        lock.write(nonce)
    try:
        require(contents(target) == contents(baseline), "Installed build differs from baseline. Preserve pending review")
        with tempfile.TemporaryDirectory(dir=profile) as staging:
            stage = Path(staging) / "candidate.xpi"
            shutil.copyfile(candidate, stage)
            stopped()
            require(target.read_bytes() == baseline.read_bytes(), "Installed XPI changed during delivery")
            os.replace(stage, target)
        # Zotero outlives the feature worktree removed after merge.
        app = subprocess.Popen([str(BINARY), "-profile", str(profile)], cwd=Path.home(),
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        for _ in range(180):
            require(app.poll() is None, "Zotero exited before verification")
            if receipt.is_file():
                loaded = json.loads(receipt.read_text())
                require(loaded.get("commit") == commit and loaded.get("nonce") == nonce and loaded.get("version"),
                        "Wrong runtime receipt")
                require(target.read_bytes() == candidate.read_bytes(), "Installed XPI changed")
                print("Ready for manual review:", commit, "Zotero", loaded["version"])
                return
            time.sleep(0.5)
        raise SystemExit("No startup receipt. Verify the installed build before retrying")
    finally:
        request.unlink(missing_ok=True)
        receipt.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", type=Path, required=True)
    parser.add_argument("--feature", type=Path, default=Path.cwd())
    parser.add_argument("--base", help="Previous feature revision, or common base for a new feature")
    known = parser.add_mutually_exclusive_group()
    known.add_argument("--installed-commit")
    known.add_argument("--installed-xpi", type=Path, help="Independently verified prior review artifact")
    parser.add_argument("--installed-stamped", action="store_true")
    args = parser.parse_args()
    require(os.uname().sysname == "Darwin" and not os.environ.get("CI"), "Local macOS delivery only")
    profile = daily_profile.resolve(args.profile)
    state = profile / "citation-graph-review.json"
    require(not state.is_symlink(), "Invalid review state")
    target = profile / "extensions" / ADDON
    require(target.is_file() and not target.is_symlink(), "Expected a regular installed XPI")
    if args.installed_xpi:
        require(not args.installed_xpi.samefile(target), "Use a separate verified review artifact")
        args.installed_xpi = args.installed_xpi.resolve()
    os.chdir(args.feature)
    require(not git("status", "--porcelain"), "Deliver from a clean feature checkout")
    commit = git("rev-parse", "HEAD")
    branch = git("symbolic-ref", "--short", "HEAD")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        baseline = root / "installed.xpi"
        shutil.copyfile(target, baseline)
        revisions = {}
        previous = None
        if args.installed_commit:
            old = git("rev-parse", "--verify", "--end-of-options", args.installed_commit + "^{commit}")
            expected = build(old, root / "old")
            if args.installed_stamped:
                previous = old
                restamp(expected, root / "expected.xpi", commit=old)
                expected = root / "expected.xpi"
            require(contents(expected) == contents(baseline), "Unknown installed build")
        elif args.installed_xpi:
            require(args.base and args.installed_xpi.read_bytes() == baseline.read_bytes(),
                    "Specify --base and a matching verified review artifact")
        else:
            require(state.is_file(), "Identify the installed build with --installed-commit or --installed-xpi")
            saved = json.loads(state.read_text())
            require(saved["sha256"] == hashlib.sha256(baseline.read_bytes()).hexdigest(), "Unknown installed build")
            previous = saved["commit"]
            revisions = saved["revisions"]
        base = args.base or revisions.get(branch) or git("merge-base", "main", commit)
        base = git("rev-parse", "--verify", "--end-of-options", base + "^{commit}")
        restamp(baseline, root / "local.xpi", previous=previous)
        merge_packages(build(base, root / "base"), root / "local.xpi", build(commit, root / "new"),
                       root / "merged.xpi")
        candidate = root / "candidate.xpi"
        restamp(root / "merged.xpi", candidate, commit=commit)
        probe = Path("scripts/zotero/probe.js").resolve()
        run.run(str(BINARY), candidate, root, probe)
        evidence = Path("build/real-e2e") / f"{commit}-{time.time_ns()}"
        print("Real-paper checks:", evidence.resolve(), flush=True)
        real.check(str(BINARY), candidate, evidence)
        require(target.read_bytes() == baseline.read_bytes(), "Installed XPI changed before delivery")
        close_zotero()
        install(profile, candidate, baseline, commit)
        revisions[branch] = commit
        with tempfile.NamedTemporaryFile(mode="w", dir=profile, delete=False) as pending:
            json.dump(dict(commit=commit, revisions=revisions,
                           sha256=hashlib.sha256(candidate.read_bytes()).hexdigest()), pending)
        os.replace(pending.name, state)


if __name__ == "__main__":
    main()
