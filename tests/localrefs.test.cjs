const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function paper(id, key, date, relatedItems, libraryID = 1) {
	return Object.freeze({
		id, key, libraryID, relatedItems: Object.freeze(relatedItems),
		isRegularItem: () => true, getTags: () => [], getNotes: () => [], getCreators: () => [],
		getField: field => field === "date" ? date : ""
	});
}

function fixture(items) {
	const Zotero = {
		Prefs: { get: () => undefined },
		Date: { strToDate: year => ({ year }) },
		Items: { get: () => ({ getNote: () => "<p>其他内容</p><p>摘要：示例摘要</p><p>其他段落</p>" }), getAll: async () => items, loadDataTypes: async () => {} },
		Collections: { getByLibrary: () => [] },
		CreatorTypes: { getPrimaryIDForType: () => 1 }
	};
	const context = vm.createContext({ Zotero });
	for (const file of ["../content/reading", "resolver", "plugin"]) {
		vm.runInContext(fs.readFileSync(path.join(__dirname, "../src/", file + ".js"), "utf8"), context);
	}
	const plugin = context.CitationGraph;
	plugin.collectScope = async () => ({ items, groupOf: new Map() });
	return plugin;
}

const edges = graph => JSON.parse(JSON.stringify(graph.edges));

test("only in-scope same-library pairs survive, once, even with repeated or reciprocal records", async () => {
	const items = [paper(1, "a", 2025, ["b", "b", "a", "outside", "c"]), paper(2, "b", 2020, ["a"]),
		paper(3, "b", 2018, [], 2), paper(4, "c", 2000, [], 2)];
	for (const order of [items, items.slice().reverse()]) {
		assert.deepEqual(edges(await fixture(order).buildGraph()), [{ source: "2", target: "1", directed: true }]);
	}
});

test("same, absent or invalid years have no arrow in either input order", async () => {
	for (const year of ["2024", "", "unknown", "0", null]) {
		for (const dates of [[year, 2024], [2024, year]]) {
			const plugin = fixture([paper(1, "a", dates[0], []), paper(2, "b", dates[1], ["a"])]);
			assert.deepEqual(edges(await plugin.buildGraph()), [{ source: "1", target: "2", directed: false }]);
		}
	}
});

test("ego reads current links in both directions and omits non-neighbours' links", async () => {
	const items = [paper(1, "a", 2024, ["b"]), paper(2, "b", 2025, ["c"]), paper(3, "c", 2021, ["a"])];
	const plugin = fixture(items);
	const full = await plugin.buildGraph();
	assert.deepEqual(edges(await plugin.buildEgoGraph(items[0])), edges(full).filter(e => [e.source, e.target].includes("1")));
	items[2] = paper(3, "c", 2021, []);
	assert.deepEqual(edges(await plugin.buildEgoGraph(items[0])), [{ source: "1", target: "2", directed: true }]);
});

test("graph data carries the original abstract, tag names and item type for preview and facets", async () => {
	const item = {
		...paper(1, "a", 2025, []),
		itemType: "conferencePaper",
		getTags: () => [{ tag: "语义检索", type: 1 }],
		getField: field => field === "abstractNote" ? "文本 <A> & B" : ""
	};
	const { nodes: [node] } = await fixture([item]).buildGraph();
	assert.equal(node.abstract, "文本 <A> & B");
	assert.equal(node.itemType, "conferencePaper");
	assert.deepEqual(node.tags, ["语义检索"]);
});

test("use only a labeled note summary when the original abstract is missing", async () => {
	const item = { ...paper(1, "a", 2025, []), getNotes: () => [2] };
	const plugin = fixture([item]);
	const node = (await plugin.buildGraph()).nodes[0];
	assert.equal(node.abstract, "");
	assert.equal(node.noteSummary, "示例摘要");
});
