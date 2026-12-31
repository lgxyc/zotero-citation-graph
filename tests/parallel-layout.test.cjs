const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const layout = vm.runInNewContext(readFileSync("src/parallel-layout.js", "utf8") + "\nParallelLayout");

function line(text, x, y, size = 10) {
	return Array.from(text, (c, i) => ({
		c, inlineRect: [x + 5 * i, y, x + 5 * (i + 1), y + size], lineBreakAfter: i === text.length - 1
	}));
}

function extract(rows, pageIndex = 0) {
	const data = { chars: rows.flat(), viewBox: [0, 0, 500, 700] };
	const view = {
		_pdfPages: {},
		async _ensureBasicPageData(index) { this._pdfPages[index] = data; }
	};
	return layout.page(view, pageIndex).then(structuredClone);
}

test("reading order follows columns between spanning lines and identifies the exact source line", async () => {
	const blocks = await extract([
		line("Study of snowfall", 210, 650, 16),
		line("First", 20, 610), line("Second", 290, 610),
		line("column.", 20, 598), line("column.", 290, 598),
		line("Conclusions", 220, 560, 16)
	]);
	assert.deepEqual(blocks.map(b => b.text), ["Study of snowfall", "First column.", "Second column.", "Conclusions"]);
	assert.equal(blocks[0].kind, "heading");
	assert.deepEqual(blocks[1].rects, [[20, 610, 45, 620], [20, 598, 55, 608]]);
	assert.equal(layout.nearest(blocks, 300, 603), blocks[2]);
	assert.equal(layout.nearest(blocks, 30, 603), blocks[1]);
	assert.equal(layout.nearest([], 0, 0), null);
});

test("native hyphenation, Chinese lines and page-local repeated text retain separate anchors", async () => {
	const first = line("inter-", 20, 630);
	first.at(-1).ignorable = true;
	const rows = [first, line("action.", 20, 618), line("参数", 20, 560), line("估计。", 20, 548)];
	const blocks = await extract(rows, 1);
	assert.deepEqual(blocks.map(b => b.text), ["interaction.", "参数估计。"]);
	assert.equal(blocks[0].continues, true);
	assert.notEqual((await extract(rows, 0))[0].id, blocks[0].id);
	assert.equal((await extract(rows, 1))[0].id, blocks[0].id);
	assert.deepEqual(await extract([]), []);
});

test("display math and caption-adjacent artwork stay separate from translatable prose", async () => {
	const blocks = await extract([
		line("We obtain", 20, 600), line("F = ma (1)", 30, 588), line("where m = mass.", 20, 576),
		line("Figure 1: The system.", 20, 420)
	]);
	assert.deepEqual(blocks.map(b => b.kind), ["text", "formula", "text", "figure", "text"]);
	assert.deepEqual(blocks[3].rects, [[0, 430, 250, 576]]);
	assert.equal(layout.nearest(blocks, 45, 590).text, "F = ma (1)");
	assert.equal(new Set(blocks.map(b => b.id)).size, blocks.length);
});

test("a centered continuation keeps its word boundary despite a native paragraph break", async () => {
	const start = line("A result for this area or", 20, 620);
	start.at(-1).paragraphBreakAfter = true;
	const blocks = await extract([start, line("other fields.", 50, 606)]);
	assert.deepEqual(blocks.map(b => b.text), ["A result for this area or other fields."]);
});

test("rotated labels preserve separate plots and never absorb a margin identifier", async () => {
	function label(text, x, y) {
		return line(text, x, y).map((char, i) => ({
			...char, rotation: 90, inlineRect: [x, y + i * 5, x + 8, y + i * 5 + 5]
		}));
	}
	const blocks = await extract([
		label("blue", 25, 600), label("green", 38, 600),
		label("red", 25, 300), label("yellow", 38, 300),
		label("arXiv:0000", 10, 220), line("arXiv:1234", 90, 100)
	]);
	assert.deepEqual(blocks.map(b => b.text), ["blue green", "red yellow", "arXiv:1234"]);
	assert.deepEqual(blocks.slice(0, 2).map(b => b.kind), ["figure", "figure"]);
	assert.deepEqual(blocks[0].rects, [[25, 600, 46, 625]]);
});

test("numeric table cells remain one crop without taking the caption or prose", async () => {
	const blocks = await extract([
		line("Table 1: Scores", 20, 650),
		...["Group A B", "July 2 3", "June 4 5"].flatMap((row, r) =>
			row.split(" ").map((word, c) => line(word, 20 + c * 100, 615 - r * 14))),
		line("We compare these scores.", 20, 540)
	]);
	assert.deepEqual(blocks.map(b => b.kind), ["text", "figure", "text"]);
	assert.deepEqual(blocks[1].rects, [[20, 587, 225, 625]]);
});

test("numbered display equations retain displaced denominators and equation numbers", async () => {
	const formula = line("Average(x) = x", 90, 610).map(char => ({ ...char, fontName: "CMMI" }));
	const blocks = await extract([formula, line("n", 150, 603), line("(2)", 300, 610), line("Next paragraph.", 20, 570)]);
	assert.deepEqual(blocks.map(b => b.kind), ["formula", "text"]);
	assert.deepEqual(blocks[0].rects, [[90, 603, 315, 620]]);
});

test("a symbolic table keeps its split header and aligned columns apart from caption and following prose", async () => {
	const blocks = await extract([
		line("Table 2: Growth rates", 20, 640), line("by task.", 20, 628),
		line("Task", 20, 604), line("Time and required", 140, 604), line("storage", 200, 592),
		...["Query O(n) O(m)", "Update O(m) O(n)", "Read O(k) O(k)"].flatMap((row, r) =>
			row.split(" ").map((word, c) => line(word, 20 + c * 120, 580 - r * 12))),
		line("Next section", 20, 520), line("Here we discuss the results.", 20, 490)
	]);
	assert.deepEqual(blocks.map(b => b.kind), ["text", "figure", "text", "text"]);
	assert.equal(blocks[0].text, "Table 2: Growth rates by task.");
	assert.equal(blocks[1].text, "Task Time and required storage Query O(n) O(m) Update O(m) O(n) Read O(k) O(k)");
	assert.equal(blocks[2].text, "Next section");
});

test("a caption alone cannot turn adjacent prose columns into a symbolic table", async () => {
	const blocks = await extract([
		line("Table 9: Summary.", 20, 650),
		...["An", "example", "paragraph", "continues"].flatMap((word, i) =>
			[line(word, 20, 600 - 12 * i), line(word, 300, 600 - 12 * i)])
	]);
	assert.deepEqual(blocks.map(b => b.kind), ["text", "text", "text"]);
});
