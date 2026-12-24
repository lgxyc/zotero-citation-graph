"""Load the built plugin and a probe in a disposable Zotero profile."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import zipfile


def run(binary, xpi, root, probe=None):
    profile = root / "profile"
    extensions = profile / "extensions"
    extensions.mkdir(parents=True)
    data = root / "data"
    data.mkdir()
    prefs = {
        "extensions.autoDisableScopes": 0,
        "extensions.zotero.useDataDir": True,
        "extensions.zotero.dataDir": str(data),
        "extensions.zotero.httpServer.enabled": False,
        "extensions.zotero.firstRun": False,
        "extensions.zotero.firstRun2": False,
        "extensions.zotero.sync.autoSync": False,
        "extensions.update.enabled": False,
        "app.update.auto": False,
    }
    (profile / "user.js").write_text("".join(
        f'user_pref("{key}", {json.dumps(value)});\n' for key, value in prefs.items()
    ))
    with zipfile.ZipFile(xpi) as archive:
        manifest = json.loads(archive.read("manifest.json"))
    addon = manifest["applications"]["zotero"]
    (extensions / (addon["id"] + ".xpi")).write_bytes(xpi.read_bytes())
    addon["id"] = "graph-probe@example.invalid"
    addon["update_url"] = "https://127.0.0.1:0/probe.json"
    manifest.pop("icons", None)
    manifest["name"] = "Graph integration probe"
    script = (probe or Path(__file__).with_name("probe.js")).read_text()
    with zipfile.ZipFile(extensions / (addon["id"] + ".xpi"), "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr("bootstrap.js", script.replace("PROFILE_DATA", json.dumps(str(data))))

    result = data / "result"
    with subprocess.Popen([binary, "-no-remote", "-profile", str(profile)]) as app:
        try:
            for _ in range(180):
                if result.exists():
                    message = result.read_text()
                    print(message)
                    if not message.startswith("PASS "):
                        raise SystemExit(1)
                    return
                if app.poll() is not None:
                    raise SystemExit(f"Zotero exited early: {app.returncode}")
                time.sleep(0.5)
            raise SystemExit("Timed out waiting for Zotero")
        finally:
            app.terminate()
            try:
                app.wait(timeout=10)
            except subprocess.TimeoutExpired:
                app.kill()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        run(sys.argv[1], Path(sys.argv[2]), Path(directory).resolve())
