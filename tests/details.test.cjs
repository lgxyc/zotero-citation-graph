const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function details(fields = {}) {
	const source = fs.readFileSync(path.join(__dirname, "../content/graph.js"), "utf8");
	const box = { getBoundingClientRect: () => ({ width: 800, height: 600, top: 0, left: 0, right: 20 }) };
	const view = {
		...box, parentElement: box, style: {}, querySelector: () => ({ nextElementSibling: {} }),
		querySelectorAll: () => []
	};
	const graph = vm.runInNewContext(source.replace("const page = mode", "return Full; const page = mode"), {
		location: { hash: "" }, neighbors: () => [], compactVenue: () => "Demo", paperPrefix: () => null
	});
	const paper = { title: "Example", authors: [], notes: [], group: "Demo", label: "Lee", ...fields };
	graph.el = { panel: { ...view }, card: { ...view }, paperTab: {} };
	graph.graph = { groups: [] };
	graph.authors = [];
	graph.gNodes = { node: () => ({ querySelector: () => null }) };
	graph.showCard({ querySelector: () => box }, paper);
	graph.renderPanel(paper);
	return [graph.el.card.innerHTML, graph.el.panel.innerHTML];
}

test("preview and details distinguish notes from the original abstract", () => {
	for (const html of details({ noteSummary: "<sample>" })) assert.match(html, /笔记摘要.*&lt;sample&gt;/s);
	for (const html of details({ abstract: "Original", noteSummary: "Fallback" })) {
		assert.match(html, /Original/);
		assert.doesNotMatch(html, /Fallback/);
	}
});

test("both views show all distinct tags as text", () => {
	for (const html of details({ tags: ["A&B", "<tag>", "A&B"] })) {
		assert.equal(html.split("A&amp;B").length, 2);
		assert.match(html, /&lt;tag&gt;/);
	}
	for (const html of details()) assert.doesNotMatch(html, /paper-tags/);
});

test("keep the copyable label accessible without a visible caption", () => {
	assert.match(details()[1], /<label class="short-label"><input aria-label="文献短标签" readonly value="Lee"/);
});

test("mark reference and citing groups as chronological inferences", () => {
	const panel = details()[1];
	assert.match(panel, /data-relation="earlier"><h3>参考文献<small>按年份推断/);
	assert.match(panel, /data-relation="later"><h3>引用本文的文献<small>按年份推断/);
});

test("reserve the preview footer for the same actions as the panel", () => {
	const [card, panel] = details({ reading: { name: "Read" } });
	const footer = card.split("<footer>")[1].split("</footer>")[0];
	assert.doesNotMatch(footer, /reading-marks/);
	assert.match(footer, /data-open-pdf.*data-select/s);
	assert.ok(panel.includes(footer));
});

test("long abstracts are fully expanded in both views", () => {
	const abstract = "Full text. ".repeat(100).trim();
	for (const html of details({ abstract })) {
		assert.ok(html.includes(abstract));
		assert.doesNotMatch(html, /clamped|展开摘要|<details/);
	}
});

test("identify indexed PDF abstracts and preserve the source order", () => {
	for (const html of details({ pdfAbstract: "<indexed>" })) assert.match(html, /PDF 摘要 · &lt;indexed&gt;/);
	for (const html of details({ noteSummary: "Note", pdfAbstract: "Indexed" })) assert.doesNotMatch(html, /Indexed/);
});
