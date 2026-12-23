import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

export function checkMessage(message) {
	const [title, ...body] = message.trimEnd().split("\n");
	const match = /^(?:feat|fix|docs|test|refactor|perf|build|ci|chore)(?:\([\w./-]+\))?(!)?: (\S.*)$/.exec(title);
	if (!match || title.endsWith(".")) throw Error("Use a subject such as fix(graph): preserve the selection");
	const breaking = /^BREAKING CHANGE: \S/m.test(body.join("\n"));
	if (Boolean(match[1]) !== breaking) throw Error("Pair ! with a BREAKING CHANGE: migration footer");
}

export function checkGuides(files) {
	const changed = new Set(files);
	if (changed.has("docs/guide.md") !== changed.has("docs/guide.zh-CN.md")) {
		throw Error("Update both guides in the same change");
	}
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [, , base, head] = process.argv;
	if (![base, head].every(ref => /^[a-f0-9]{40}$/.test(ref))) throw Error("Pass base and head commit SHAs");
	const start = git("merge-base", base, head).trim();
	const range = start + ".." + head;
	for (const id of git("rev-list", range).trim().split("\n").filter(Boolean)) {
		try {
			checkMessage(git("show", "-s", "--format=%B", id));
		}
		catch (error) {
			throw Error(id + ": " + error.message);
		}
	}
	checkGuides(git("diff", "--no-renames", "--name-only", "-z", range).split("\0"));
	execFileSync("git", ["diff", "--check", range], { stdio: "inherit" });
}
