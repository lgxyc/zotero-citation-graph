"""Load the built plugin and a probe in a disposable Zotero profile."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import zipfile


def run(binary, xpi, root, probe=None, *, timeout=90, gecko_menus=False, api_port=None, on_ready=None):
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
        # On first run Zotero waits for external proxy checks before installing bundled translators.
        "extensions.zotero.triggerProxyAuthentication": False,
        "extensions.zotero.automaticScraperUpdates": False,
        "extensions.update.enabled": False,
        "app.update.auto": False,
    }
    if gecko_menus:
        prefs["widget.macos.native-context-menus"] = False
    if api_port:
        prefs["extensions.zotero.httpServer.enabled"] = True
        prefs["extensions.zotero.httpServer.port"] = api_port
        prefs["extensions.zotero.httpServer.localAPI.enabled"] = True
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
    default_probe = Path(__file__).with_name("probe.js")
    if probe is None or probe.resolve() == default_probe.resolve():
        from chat import sample_pdf

        (root / "sample.pdf").write_text(sample_pdf())
    script = (probe or default_probe).read_text()
    script += "\n" + Path(__file__).with_name("run-probe.js").read_text()
    with zipfile.ZipFile(extensions / (addon["id"] + ".xpi"), "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr("bootstrap.js", script.replace("PROFILE_DATA", json.dumps(str(data))))

    result = data / "result"
    previous_pid = None
    for launch in range(2):
        with subprocess.Popen([binary, "-no-remote", "-profile", str(profile)]) as app:
            print(f"Zotero process {app.pid}, isolated profile {profile}", flush=True)
            try:
                if app.pid == previous_pid:
                    raise SystemExit("Same Zotero PID after restart")
                for _ in range(timeout * 2):
                    if on_ready and (data / "mcp-ready.json").exists():
                        on_ready(data / "mcp-ready.json")
                        (data / "mcp-done").touch()
                        on_ready = None
                    if result.exists():
                        message = result.read_text()
                        if message == "RESTART" and launch == 0:
                            if app.wait(timeout=20) != 0:
                                raise SystemExit("Zotero did not quit normally")
                            print(f"Cmd+Q completed: {app.pid} exited 0", flush=True)
                            previous_pid = app.pid
                            result.unlink()
                            break
                        print(message)
                        if not message.startswith("PASS "):
                            raise SystemExit(1)
                        return
                    if app.poll() is not None:
                        raise SystemExit(f"Zotero exited early: {app.returncode}")
                    time.sleep(0.5)
                else:
                    raise SystemExit("Timed out waiting for Zotero")
            finally:
                if app.poll() is None:
                    app.terminate()
                    try:
                        app.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        app.kill()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        run(sys.argv[1], Path(sys.argv[2]), root)
