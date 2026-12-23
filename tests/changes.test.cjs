const { test } = require("node:test");
const assert = require("node:assert/strict");

test("commit subjects and breaking migrations are checked together", async () => {
	const { checkMessage } = await import("../scripts/check-changes.mjs");
	checkMessage("fix(graph): retain focus");
	checkMessage("feat!: change storage\n\nBREAKING CHANGE: migrate the old settings");
	for (const message of ["update graph", "bad: update", "fix: ", "fix: change.", "feat!: change", "feat: change\n\nBREAKING CHANGE: migrate"]) {
		assert.throws(() => checkMessage(message));
	}
});

test("the two user guides change together", async () => {
	const { checkGuides } = await import("../scripts/check-changes.mjs");
	checkGuides(["src/plugin.js"]);
	checkGuides(["docs/guide.md", "docs/guide.zh-CN.md"]);
	for (const file of ["docs/guide.md", "docs/guide.zh-CN.md"]) assert.throws(() => checkGuides([file]));
});
