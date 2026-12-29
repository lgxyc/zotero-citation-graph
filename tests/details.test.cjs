const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function details(fields = {}) {
	const labels = ["ccf-venues", "labels"].map(file =>
		fs.readFileSync(path.join(__dirname, "../content/" + file + ".js"), "utf8")).join("\n");
	const excerpts = fs.readFileSync(path.join(__dirname, "../content/excerpts.js"), "utf8");
	const source = fs.readFileSync(path.join(__dirname, "../content/graph.js"), "utf8");
	const box = { getBoundingClientRect: () => ({ width: 800, height: 600, top: 0, left: 0, right: 20 }) };
	const view = {
		...box, parentElement: box, style: {}, querySelector: () => ({ nextElementSibling: {} }),
		querySelectorAll: () => []
	};
	const graph = vm.runInNewContext("const window = globalThis;\n" + excerpts + labels + source.replace("const page = mode", "return Full; const page = mode"), {
		location: { hash: "" }, neighbors: () => [{ relation: "unknown", other: { id: "2", title: "Other", label: "Lee" } }]
	});
	const paper = { title: "Example", authors: [], notes: [], group: "Demo", label: "Lee", ...fields };
	graph.el = { panel: { ...view }, card: { ...view }, paperTab: {} };
	graph.host = { openChat() {} };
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
		assert.match(html, /原文摘要.*Original.*笔记摘要.*Fallback/s);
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

test("show plain relationship headings", () => {
	const panel = details()[1];
	assert.match(panel, /data-relation="unknown"><h3>其他<\/h3>/);
	assert.match(panel, /data-relation="earlier"><h3>参考文献<\/h3>/);
	assert.match(panel, /data-relation="later"><h3>引用本文<\/h3>/);
});

test("preview actions precede the close button in the header", () => {
	const [card] = details();
	assert.match(card.split("</header>")[0], /data-open-pdf.*data-select.*关闭预览/s);
	assert.doesNotMatch(card, /<footer>/);
});

test("the paper details header offers a dedicated Codex action", () => {
	assert.match(details()[1].split("</header>")[0], /data-open-chat.*Codex/s);
});

test("preview displays the short venue and escapes the full name in its tooltip", () => {
	const venue = "IEEE Transactions on Information Forensics and Security";
	assert.ok(details()[0].includes("未知刊会"));
	assert.ok(details({ venue })[0].includes(`<strong title="${venue}">TIFS</strong>`));
	const [card, panel] = details({ venue, year: 2024 });
	assert.match(card, /TIFS<\/strong><small data-ccf="A"[^>]*>CCF A<\/small><time>2024/);
	assert.ok(panel.includes(`title="${venue}">TIFS · 2024<small data-ccf="A"`));
	for (const html of details({ venue: "FSE" })) assert.doesNotMatch(html, /data-ccf/);
	const journal = { venue: 'Journal of "Examples" & Tests', journalAbbreviation: "J. Examples" };
	assert.ok(details(journal)[0].includes('<strong title="Journal of &quot;Examples&quot; &amp; Tests">J. Examples</strong>'));
});

test("long abstracts are fully expanded in both views", () => {
	const abstract = "Full text. ".repeat(100).trim();
	for (const html of details({ abstract })) {
		assert.ok(html.includes(abstract));
		assert.doesNotMatch(html, /clamped|展开摘要/);
	}
});

test("identify indexed PDF abstracts and preserve the source order", () => {
	for (const html of details({ pdfAbstract: "<indexed>" })) assert.match(html, /原文摘要.*&lt;indexed&gt;/);
	for (const html of details({ noteSummary: "Note", pdfAbstract: "Indexed" })) assert.match(html, /<details open>.*Indexed.*<details open>.*Note/s);
});
