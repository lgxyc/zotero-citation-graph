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
