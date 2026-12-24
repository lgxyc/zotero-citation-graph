import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const files = execFileSync("git", ["ls-files", "-z", ".agents/*.md", "toolkit/.agents/skills/*.md"], { encoding: "utf8" });
for (const file of files.split("\0").filter(Boolean)) {
	const text = readFileSync(file, "utf8");
	const report = (index, message) => {
		console.error(`${file}:${text.slice(0, index).split("\n").length}: ${message}`);
		process.exitCode = 1;
	};
	for (const block of text.matchAll(/^```(bash|sh|json)\r?\n([\s\S]*?)^```\s*$/gm)) {
		const [, language, example] = block;
		if (language === "json") {
			try {
				JSON.parse(example);
			}
			catch (error) {
				report(block.index, "Provide a single valid JSON example. " + error.message);
			}
		}
		else {
			const result = spawnSync(language, ["-n"], { input: example, encoding: "utf8", env: { PATH: process.env.PATH } });
			if (result.status !== 0) report(block.index, result.error?.message || result.stderr);
		}
	}
	const headings = new Set(Array.from(text.matchAll(/^#{1,6} +(.+)$/gm), ([, title]) =>
		title.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, "").replaceAll(" ", "-")));
	for (const link of text.matchAll(/\]\(#([^)]+)\)/g)) {
		if (!headings.has(link[1])) report(link.index, "Link to an existing heading instead of #" + link[1]);
	}
}
