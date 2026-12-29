const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const elements = vm.runInNewContext(["src/bilingual-text.js", "src/reader-elements.js"].map(path =>
	readFileSync(path, "utf8")).join("\n") + "\nReaderElements");

function page(lines, state = {}, page = 1) {
	const chars = lines.flatMap(([text, x, y, end = true]) => Array.from(text, (c, i) => ({
		c, rect: [x + 5 * i, y, x + 5 * (i + 1), y + 10],
		lineBreakAfter: i === text.length - 1, paragraphBreakAfter: end && i === text.length - 1
	})));
	return JSON.parse(JSON.stringify(elements.scan(chars, [0, 0, 600, 800], page, state)));
}

test("recognizes English and Chinese captions while excluding references in prose", () => {
	const items = page([
		["Fig. 1. Temperature", 20, 700], ["TABLE IV", 20, 670], ["算法 2：夜间采样", 20, 640],
		["Algorithm 2 describes our work.", 20, 610], ["图 4 展示了温度曲线。", 20, 580],
		["As shown in (4)", 20, 550], ["x² + y = z (A.3)", 20, 520]
	]);
	assert.deepEqual(items.map(i => i.type), ["插图", "表格", "算法", "段落", "段落", "段落", "公式"]);
	assert.equal(items[6].text, "x² + y = z (A.3)");
	assert.deepEqual(items[0].rect, [20, 700, 115, 710]);
});

test("separate equation tags and interleaved two-column captions retain their physical coordinates", () => {
	const items = page([
		["Figure 1: Trees", 20, 690, false], ["Table 2: Snow", 330, 690, false],
		["at dusk", 20, 676], ["in winter", 330, 676],
		["a = b + c", 320, 640], ["(2b)", 560, 640]
	]);
	assert.deepEqual(items.map(i => i.text), ["Figure 1: Trees at dusk", "Table 2: Snow in winter", "a = b + c (2b)"]);
	assert.equal(items[2].type, "公式");
	assert.deepEqual(items[2].rect, [320, 640, 580, 650]);
});

test("references retain numbers across pages, stop at appendices and ignore earlier in-text citations", () => {
	const state = {};
	const first = page([["[1] Winter.", 50, 740], ["VII. REFERENCES", 50, 650], ["[1]", 50, 620],
		["Snow.", 78, 620], ["Dew. 2023.", 78, 607]], state);
	assert.deepEqual(first.map(i => i.number), [null, 1]);
	assert.equal(first[1].text, "[1] Snow. Dew. 2023.");
	const last = page([["2. Frozen water.", 50, 710], ["Appendix A", 50, 630], ["图1：传感器", 50, 580]], state, 2);
	assert.equal(last[0].number, 2);
	assert.equal(last[0].page, 2);
	assert.equal(last[2].type, "插图");
	assert.deepEqual(page([]), []);
});

test("the preview action appears only for a numeric selection in a PDF", () => {
	const buttons = [];
	const source = readFileSync("src/reader-elements.js", "utf8");
	const api = vm.runInNewContext(source + "\nReaderElements", {
		Zotero: { Items: { get: id => ({ isPDFAttachment: () => id === 1 }) } }
	});
	function select(itemID, text) {
		api.preview({ reader: { itemID }, doc: { createElement: () => ({ setAttribute() {}, addEventListener() {} }) },
			params: { annotation: { text } }, append: node => buttons.push(node.textContent) });
	}
	select(2, "[4]");
	select(1, "as seen in [4]");
	select(1, "[4]");
	select(1, "12");
	assert.deepEqual(buttons, ["预览参考文献 [4]", "预览参考文献 [12]"]);
});

test("cached scan text can navigate to the page but never invents a rectangle", () => {
	const entries = elements.scan([], undefined, 4, {}, "![image](images/1.png)\nFigure 4. Spectrum\n$$x² = 4$$\n## References\n[3] Winter.");
	assert.deepEqual(Array.from(entries, e => e.type), ["插图", "公式", "参考文献"]);
	assert.equal(entries[2].number, 3);
	assert.ok(entries.every(e => e.page === 4 && !e.rect));
});

test("expand grouped numeric citations without treating prose, reversed or excessive ranges as groups", () => {
	const api = vm.runInNewContext(readFileSync("src/reader-elements.js", "utf8") + "\nReaderElements", {
		Zotero: { Items: { get: () => ({ isPDFAttachment: () => true }) } }
	});
	const labels = [];
	for (const text of ["[4–7, 9, 7]", "［４、８］", "[4][5]", "[4], [5]", "[4]–[6]", "［４］，［５］—［７］", "[4], [", "[4]]–[6]", "[5-1]", "[1-99999]", "p. 6", "[]"]) {
		api.preview({ reader: { itemID: 1 }, doc: { createElement: () => ({ setAttribute() {}, addEventListener() {} }) },
			params: { annotation: { text } }, append: node => labels.push(node.textContent) });
	}
	assert.deepEqual(labels, ["预览参考文献 [4, 5, 6, 7, 9]", "预览参考文献 [4, 8]", "预览参考文献 [4, 5]",
		"预览参考文献 [4, 5]", "预览参考文献 [4, 5, 6]", "预览参考文献 [4, 5, 6, 7]"]);
});

test("offer direct macOS dictionary access without translation or clipboard use", () => {
	const urls = [];
	const api = vm.runInNewContext(readFileSync("src/reader-elements.js", "utf8") + "\nReaderElements", {
		Zotero: { isMac: true, Items: { get: () => ({ isPDFAttachment: () => true }) }, launchURL: url => urls.push(url) }
	});
	const buttons = [];
	for (const text of ["neural network", "<script>", "Fig. 2", "(4)", "表 3"]) {
		api.preview({ reader: { itemID: 1 }, doc: { createElement: () => ({ setAttribute() {}, addEventListener(type, fn) { this[type] = fn; } }) },
			params: { annotation: { text } }, append: node => buttons.push(node) });
	}
	assert.deepEqual(buttons.map(button => button.textContent), ["系统词典", "预览插图 Fig. 2", "预览公式 (4)", "预览表格 表 3"]);
	assert.deepEqual(urls, []);
	buttons[0].click();
	assert.deepEqual(urls, ["dict://neural%20network"]);
});
