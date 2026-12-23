const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const rules = vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../content/reading.js"), "utf8"), {}, { filename: path.resolve(__dirname, "../content/reading.js") });
const item = {
	getTags: () => [{ tag: "正在阅读" }, { tag: "已读" }],
	getCollections: () => [1],
	getField: field => field === "extra" ? "主题：图谱" : "",
	getAttachments: () => [2]
};
const zotero = {
	Collections: { get: () => ({ name: "论文" }) },
	Items: { get: () => ({ isFileAttachment: () => true, getAttachmentLastPageIndex: () => 0 }) }
};
test("first match follows user order and empty conditions only serve as fallback", () => {
	const config = rules.validate(rules.defaults());
	assert.equal(rules.resolve(config, item).name, "已读");
	config.states.reverse();
	assert.equal(rules.resolve(config, item).name, "正在阅读");
	assert.equal(rules.resolve(config, { getTags: () => [] }).display, "none");
});
test("custom all/any rules use direct collections, fields and saved page zero", () => {
	const config = rules.defaults();
	const state = config.states[0];
	state.name = "复查";
	state.conditions = [
		{ source: "collection", operator: "equals", field: "", value: "论文" },
		{ source: "field", operator: "contains", field: "extra", value: "图谱" },
		{ source: "lastPage", operator: "exists", field: "", value: "" }
	];
	const result = () => rules.resolve(rules.validate(config), item, zotero).name;
	assert.equal(result(), "复查");
	state.conditions[2].operator = "missing";
	assert.equal(result(), "正在阅读");
	state.match = "any";
	assert.equal(result(), "复查");
});
test("multiple states match titles or tags in priority order and fall back only when none match", () => {
	const config = rules.defaults();
	config.multiple = true;
	const [first, second] = config.states;
	first.match = "any";
	first.conditions.push({ source: "field", field: "title", operator: "contains", value: "★" });
	second.soloFilter = true;
	const paper = { getField: () => "★ Paper", getTags: () => [{ tag: second.name }] };
	const result = rules.resolve(rules.validate(config), paper);
	assert.equal(result.name, first.name);
	assert.deepEqual(Array.from(result.matches, s => [s.name, s.soloFilter]), [[first.name, false], [second.name, true]]);
	paper.getField = () => "";
	assert.equal(rules.resolve(config, paper).matches[0].soloFilter, true);
	paper.getTags = () => [];
	assert.deepEqual(Array.from(rules.resolve(config, paper).matches, s => s.name), ["未读"]);
});
test("legacy configurations return the first match without evaluating later rules", () => {
	const config = rules.defaults();
	delete config.multiple;
	config.states[1].conditions[0].source = "collection";
	const result = rules.resolve(rules.validate(config), { getTags: () => [{ tag: "已读" }] });
	assert.equal(result.name, "已读");
	assert.equal(result.matches, undefined);
});
test("import rejects invalid options, bad colors, duplicate IDs, missing defaults and unknown operators", () => {
	for (const mutate of [
		c => c.multiple = "false",
		c => c.states[0].soloFilter = 1,
		c => c.states[0].color = "url(example)",
		c => c.states[0].id = c.states[1].id,
		c => c.fallback = "unknown",
		c => c.states[0].conditions[0].operator = "unknown"
	]) {
		const config = rules.defaults();
		mutate(config);
		assert.throws(() => rules.validate(config));
	}
});
