import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const manifest = JSON.parse(readFileSync("manifest.json"));
const pkg = JSON.parse(readFileSync("package.json"));
const { version, applications: { zotero } } = manifest;
const repo = process.env.GITHUB_REPOSITORY || "lgxyc/zotero-research-workspace";
const tag = "v" + version;
if (!/^[a-z0-9-]+$/.test(pkg.name)) throw Error("Invalid package name");
if (!/^\d+\.\d+\.\d+$/.test(version) || version !== pkg.version) {
	throw Error("Expected matching x.y.z versions in manifest.json and package.json");
}
if (process.env.GITHUB_REF_TYPE === "tag" && process.env.GITHUB_REF_NAME !== tag) {
	throw Error("Release tag must match " + tag);
}

mkdirSync("build", { recursive: true });
const stage = mkdtempSync("build/.package-");
const files = [];
const xpi = `${pkg.name}-${version}.xpi`;
function includeSource(path) {
	if (lstatSync(path).isSymbolicLink()) throw Error("Unexpected symbolic link in release source: " + path);
	const name = basename(path);
	return !name.startsWith(".") && name !== "__pycache__";
}

function archive(name, entries) {
	const path = join(stage, name);
	execFileSync("zip", ["-qX", name, ...entries], { cwd: stage });
	execFileSync("unzip", ["-tq", path]);
	files.push(name);
}

try {
	if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split("/").some(s => /^\.+$/.test(s))) throw Error("Invalid GITHUB_REPOSITORY");
	const url = "https://github.com/" + repo;
	manifest.homepage_url = url;
	zotero.update_url = url + "/releases/latest/download/updates.json";
	const update = {
		version, update_link: url + "/releases/download/" + tag + "/" + xpi,
		applications: { zotero: { strict_min_version: zotero.strict_min_version, strict_max_version: zotero.strict_max_version } }
	};
	writeFileSync(join(stage, "updates.json"), JSON.stringify({ addons: { [zotero.id]: { updates: [update] } } }, null, 2) + "\n");
	files.push("updates.json");
	writeFileSync(join(stage, "manifest.json"), JSON.stringify(manifest, null, 2));
	const plugin = ["bootstrap.js", "prefs.js", "locale", "content", "src", "LICENSE", "THIRD_PARTY_NOTICES.md"];
	for (const path of plugin) cpSync(path, join(stage, path), { recursive: true });
	const page = join(stage, "content/graph.html");
	writeFileSync(page, readFileSync(page, "utf8").replace(/(src|href)="([^"]+\.(?:js|css))"/g, `$1="$2?v=${version}"`));
	archive(xpi, ["-r", "manifest.json", ...plugin, "-x", "*/.*", "*.bak", "*~"]);
	for (const name of ["link-paper", "mineru", "zotero-mcp"]) {
		cpSync("toolkit/.agents/skills/" + name, join(stage, name), {
			recursive: true,
			filter: path => includeSource(path)
				&& (!extname(path) || /\.(md|py|yaml)$/.test(path))
		});
		cpSync("LICENSE", join(stage, name, "LICENSE"));
		archive(name + "-" + version + ".zip", ["-r", name, "-x", "*/.*", "*/__pycache__/*", "*.pyc", "*.bak", "*~"]);
	}
	const server = "zotero-mcp-server";
	for (const part of ["src", "LICENSE", "README.md", "pyproject.toml"]) {
		cpSync(join(".agents/mcp/zotero-mcp", part), join(stage, server, part), {
			recursive: true,
			filter: includeSource
		});
	}
	const source = readFileSync(join(stage, server, "src/zotero_mcp/_version.py"), "utf8");
	const [, serverVersion] = source.match(/^__version__ = "(\d+\.\d+\.\d+)"$/m);
	archive(server + "-" + serverVersion + ".zip", ["-r", server, "-x", "*.pyc", "*.bak", "*~"]);
	const sums = files.map(name => createHash("sha256").update(readFileSync(join(stage, name))).digest("hex") + "  " + name);
	writeFileSync(join(stage, "SHA256SUMS"), sums.join("\n") + "\n");
	for (const name of [...files, "SHA256SUMS"]) renameSync(join(stage, name), join("build", name));
	console.log(sums.join("\n"));
}
finally {
	rmSync(stage, { recursive: true, force: true });
}
