const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join, resolve } = require("node:path");
const { ESLint } = require("eslint");

test("graph scripts use the host bridge instead of privileged globals", async () => {
	const eslint = new ESLint();
	const code = "/* global Zotero */\nZotero.Items.get(1); window.Zotero.Prefs.get('demo'); globalThis.ChromeUtils.importESModule('demo');";
	const [graph] = await eslint.lintText(code, { filePath: "content/graph.js" });
	assert.equal(graph.messages.filter(m => m.ruleId === "no-restricted-globals").length, 3);
	const [prefs] = await eslint.lintText("/* global Zotero */\nZotero.Prefs.get('demo');", { filePath: "content/preferences.js" });
	assert.deepEqual(prefs.messages, []);
});

test("forced additions of ignored library, profile and build files fail the project check", t => {
	const cwd = mkdtempSync(join(tmpdir(), "citation-graph-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	execFileSync("git", ["init", "-q"], { cwd });
	copyFileSync(".gitignore", join(cwd, ".gitignore"));
	mkdirSync(join(cwd, "sample"));
	const localFiles = [".agents/skills/example/SKILL.md", ".agents/mcp/local/module.py", ".codex/config.toml"];
	for (const file of localFiles) mkdirSync(dirname(join(cwd, file)), { recursive: true });
	const files = [...localFiles, "zotero.sqlite", "zotero.sqlite-wal", "sample/prefs.js", "profiles.ini", "extensions.json", ".env.local", "demo.xpi", "zotero-mcp-1.0.0.zip"];
	for (const file of [...files, "prefs.js"]) writeFileSync(join(cwd, file), "");
	execFileSync("git", ["add", "-f", "."], { cwd });
	const result = spawnSync(process.execPath, [resolve("scripts/check-project.mjs")], { cwd, encoding: "utf8" });
	assert.notEqual(result.status, 0);
	for (const file of files) assert.ok(result.stderr.includes(file), result.stderr);
	assert.doesNotMatch(result.stderr, /^prefs\.js$/m);
});

test("duplicated implementations and unused variables fail lint", async () => {
	const code = "const unused = 1;\n" + ["left", "right"].map(name =>
		`export function ${name}(value) {
			const square = value * value;
			const doubled = square + square;
			return doubled - value;
		}`).join("\n");
	const [result] = await new ESLint().lintText(code, { filePath: "scripts/example.mjs" });
	const rules = result.messages.map(m => m.ruleId);
	assert.ok(rules.includes("no-unused-vars"));
	assert.ok(rules.includes("sonarjs/no-identical-functions"));
});
