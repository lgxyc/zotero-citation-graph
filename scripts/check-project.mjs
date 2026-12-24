import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

const ignored = execFileSync("git", ["ls-files", "-ci", "-z", "--exclude-per-directory=.gitignore"], { encoding: "utf8" });
if (ignored) {
	throw Error("Remove ignored files from the index with git rm --cached -- <path>:\n" + ignored.split("\0").join("\n"));
}

for (const name of ["link-paper", "mineru", "zotero-mcp"]) {
	const folder = "toolkit/.agents/skills/" + name;
	const skill = readFileSync(folder + "/SKILL.md", "utf8").split(/^---\s*$/m)[1];
	if (!skill?.includes("name: " + name + "\n") || !/^description: .+/m.test(skill) || !existsSync(folder + "/README.md")) {
		throw Error("Incomplete skill: " + name);
	}
}
function check(dir) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if ([".git", ".serena", "node_modules", "build", ".venv", "__pycache__"].includes(entry.name)) continue;
		const file = join(dir, entry.name);
		if ([join(".agents", "worktrees"), join(".agents", "skills"), join(".agents", "mcp", "local")].includes(file)) continue;
		if (entry.isDirectory()) {
			check(file);
			continue;
		}
		if (!/\.(md|py|js|mjs|cjs|json|yaml|yml|html|xhtml)$/.test(file)) continue;
		const text = readFileSync(file, "utf8");
		if (/(?:[/]Users|[/]home)\/[\w.-]+\/|[A-Z]:\\Users\\/.test(text)) throw Error("Private path in " + file);
		if (file.endsWith(".md")) {
			for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
				if (/^(https?:|mailto:|#)/.test(link)) continue;
				if (!existsSync(join(dirname(file), link.split(/[?#]/)[0]))) throw Error(file + " missing " + link);
			}
		}
	}
}
check(".");
execFileSync("python3", ["-B", "-m", "unittest", "discover", "-s", "toolkit/.agents/skills/link-paper/tests"], { stdio: "inherit" });
execFileSync("python3", ["-B", "toolkit/.agents/skills/link-paper/scripts/link_paper.py", "--help"]);
