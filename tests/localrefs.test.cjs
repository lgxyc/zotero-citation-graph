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

function fixture(items, overrides = {}) {
	const Zotero = {
		Prefs: { get: () => undefined },
		Date: { strToDate: year => ({ year }) },
		Items: { get: () => ({ getNote: () => "<p>其他内容</p><p>摘要：示例摘要</p><p>其他段落</p>" }), getAll: async () => items, loadDataTypes: async () => {} },
		Collections: { getByLibrary: () => [] },
		CreatorTypes: { getPrimaryIDForType: () => 1 }
	};
	const context = vm.createContext({ Zotero: { ...Zotero, ...overrides } });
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

test("use a bounded local PDF index only when no item abstract is available", async () => {
	const reads = [];
	const item = {
		...paper(1, "a", 2024, []),
		getBestAttachments: async () => [
			{ isPDFAttachment: () => false },
			{ isPDFAttachment: () => true, key: "missing" },
			{ isPDFAttachment: () => true, key: "indexed" }
		]
	};
	const items = [item, { ...item, id: 2, key: "b", getNotes: () => [4] },
		{ ...item, id: 3, key: "c", getNotes: () => [4], getField: field => field === "abstractNote" ? "Original" : "" }];
	const plugin = fixture(items, {
		FullText: { getItemCacheFile: attachment => ({ path: attachment.key }) },
		File: { getContentsAsync: async (name, charset, limit) => {
			reads.push(name);
			if (name === "missing") throw new Error("No cache");
			assert.equal(charset, "utf-8");
			assert.ok(limit > 0 && limit <= 16384);
			return "Demo\nAbstract—This is a fictional paper with an indexed abstract.\nIndex Terms—Demo\nI. INTRODUCTION";
		} }
	});
	const { nodes } = await plugin.buildGraph();
	assert.deepEqual(reads.sort(), ["indexed", "indexed", "missing", "missing"]);
	assert.equal(nodes[1].pdfAbstract, nodes[0].pdfAbstract);
	assert.equal(nodes[2].noteSummary, "示例摘要");
	assert.equal(nodes[0].pdfAbstract, "This is a fictional paper with an indexed abstract.");
	assert.equal(nodes[1].noteSummary, "示例摘要");
	assert.equal(nodes[2].abstract, "Original");
});

test("require a recognizable end to the PDF abstract", () => {
	const plugin = fixture([]);
	assert.equal(plugin.indexedAbstract("Demo\nABSTRACT\nFirst line\nsecond line.\n1. Introduction\nBody"), "First line second line.");
	assert.equal(plugin.indexedAbstract("摘　要：示例内容。\n关键词：标签"), "示例内容。");
	assert.equal(plugin.indexedAbstract("Abstract—Example.\nI. I NTRODUCTION\nText"), "Example.");
	assert.equal(plugin.indexedAbstract("Abstract\nNo clear ending"), "");
	assert.equal(plugin.indexedAbstract("This abstract is mentioned in the text.\nKeywords"), "");
});

test("remove IEEE publication footnotes interrupting a two-column abstract", () => {
	const plugin = fixture([]);
	const text = "Abstract—Our fictional\nReceived 1 May 2024; revised 3 June 2024.\nDigital Object Identifier 10.1109/DEMO.2024.123\npaper.\nIndex Terms—Example";
	assert.equal(plugin.indexedAbstract(text), "Our fictional paper.");
	assert.equal(plugin.indexedAbstract("【摘 要】示例。\n【关键词】主题"), "示例。");
});

test("read only the first page of a local unindexed PDF without requesting remote files", async () => {
	const calls = [];
	const item = {
		...paper(1, "a", 2024, []),
		getBestAttachments: async () => [1, 2].map(id => ({
			id, isPDFAttachment: () => true, fileExists: async () => id === 2
		}))
	};
	const plugin = fixture([item], {
		FullText: { getItemCacheFile: () => ({ path: "missing" }) },
		File: { getContentsAsync: async () => { throw new Error("Not indexed"); } },
		PDFWorker: { getFullText: async (...args) => {
			calls.push(args);
			return { text: "Abstract\nA local paper.\n1 A Sample Section\nNot part of the abstract." };
		} }
	});
	assert.equal((await plugin.buildGraph()).nodes[0].pdfAbstract, "A local paper.");
	assert.deepEqual(calls, [[2, 1]]);
});

test("recognize flattened first-page text returned by Zotero PDFWorker", () => {
	const plugin = fixture([]);
	assert.equal(plugin.indexedAbstract("Authors Abstract Example of a local PDF abstract. 1 Introduction"), "Example of a local PDF abstract.");
	assert.equal(plugin.indexedAbstract("Authors Abstract—Sample text. I. I NTRODUCTION Body"), "Sample text.");
	assert.equal(plugin.indexedAbstract("This abstract is mentioned in the text. Keywords"), "");
});

test("reflow PDF lines with evidence from the same paper and preserve paragraphs", () => {
	const plugin = fixture([]);
	const text = "Abstract\nWe study communica\ntion with high-\ndimensional data. Our model\nis stable.\n\nWe use Fern, a method.\nHere,Fernimproves accuracy.Fernworks well.\nKeywords\nCommunication via Fern";
	assert.equal(plugin.indexedAbstract(text), "We study communication with high-dimensional data. Our model is stable.\n\nWe use Fern, a method. Here, Fern improves accuracy. Fern works well.");
	assert.equal(plugin.indexedAbstract("Abstract\nExample. Index Terms—Demo\nIntroduction"), "Example.");
	assert.equal(plugin.indexedAbstract("Abstract\nExample.\n1\n\fContents\n1 Introduction"), "Example.");
	assert.equal(plugin.indexedAbstract("Abstract\nExample.\nManuscript received May 5. Digital Object Identifier 10.1/TEST\nIntroduction"), "Example.");
	assert.equal(plugin.indexedAbstract("Abstract\nThere is a\nway to work.\nKeywords\nAway"), "There is a way to work.");
});

test("item abstracts wrap naturally without changing note text or paragraph boundaries", () => {
	const plugin = fixture([]);
	const item = { ...paper(1, "a", 2024, []), getNotes: () => [4],
		getField: field => field === "abstractNote" ? "Abstract\nFirst line\ncontinued.\n\nSecond paragraph." : "" };
	const node = plugin.nodeOf(item, null, plugin.readingConfig());
	assert.equal(node.abstract, "First line continued.\n\nSecond paragraph.");
	assert.equal(node.noteSummary, "示例摘要");
	assert.equal(plugin.reflowAbstract("多行\n摘要。\n\n下一段。"), "多行摘要。\n\n下一段。");
});
