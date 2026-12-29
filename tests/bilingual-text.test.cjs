const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

function load(pages) {
	const src = readFileSync("src/bilingual-text.js", "utf8");
	return vm.runInNewContext(src + "\nBilingualText", { MinerU: { pages } });
}
const api = load();
const viewBox = [0, 0, 600, 800];
function line(c, x, y, height = 10, end = true) {
	return { c, rect: [x, y, x + c.length * 5, y + height], lineBreakAfter: true, paragraphBreakAfter: end };
}
function parse(chars, markdown) {
	return structuredClone(api.page(chars, { viewBox, markdown }));
}

test("join an oversized drop cap and keep columns together below a spanning title", () => {
	const parts = parse([
		line("Winter temperatures in the mountain forest", 150, 720, 18),
		line("I", 50, 660, 24), line("N the northern", 58, 670, 10, false), line("Right one.", 320, 670),
		line("forest.", 50, 658), line("Right two.", 320, 650),
		line("Lower left.", 50, 640)
	]);
	assert.deepEqual(parts.map(p => p.text), ["Winter temperatures in the mountain forest", "IN the northern forest.", "Lower left.", "Right one.", "Right two."]);
	assert.deepEqual(parts.map(p => p.heading), [true, false, false, false, false]);
	assert.deepEqual(parts[1].points, [[52.5, 672], [93, 675], [67.5, 663]]);
});

test("omit IEEE publication notices only at the margins without filtering related body text", () => {
	const phrase = "Authorized licensed use limited to: Winter University.";
	const texts = parse([
		line("This article has been accepted for publication in IEEE Transactions on Snow.", 50, 764),
		line("content may change prior to final publication. Citation information: DOI 10.test", 50, 752),
		line("Copyright in field research", 50, 679),
		line(phrase, 50, 500),
		line("We downloaded the observations.", 50, 95),
		line(phrase, 50, 84),
		line("© 2026 IEEE. Personal use is permitted.", 50, 71),
		line("See https://www.ieee.org/publications/rights/index.html for more information.", 50, 60)
	]).map(p => p.text);
	assert.deepEqual(texts, ["Copyright in field research", phrase, "We downloaded the observations."]);
});

test("reuse read-only MinerU pages only while the PDF matches the cache", async () => {
	const pdf = { attachmentHash: "a" };
	const cache = ["# Snow", ""];
	assert.equal(await load(async (item, count) => {
		assert.equal(item, pdf);
		assert.equal(count, 2);
		return cache;
	}).discover(pdf, 2), cache);
	assert.equal(await load(async () => { pdf.attachmentHash = "b"; return cache; }).discover(pdf, 2), null);
	assert.equal(await api.discover(pdf, 2), null);
});

test("match verified Markdown structure to original coordinates and fall back on missing text", () => {
	const chars = [line("Snow", 50, 712), line("Observing", 50, 690), line("winter.", 50, 677)];
	const parts = parse(chars, "# Snow\nObserving winter.");
	assert.equal(parts.length, 2);
	assert.equal(parts[0].heading, true);
	assert.deepEqual(parts[1].points, [[72.5, 695], [67.5, 682]]);
	assert.deepEqual(parse(chars, "# Snow"), parse(chars));
	assert.deepEqual(parse(chars, "Unrelated OCR."), parse(chars));
	assert.deepEqual(parse([], "# Weather\n\n![chart](images/test.png)\n\nCold weather.").map(p => p.text), ["Weather", "Cold weather."]);
});

test("keep non-overlapping text in place and join a dropped capital without explicit line flags", () => {
	const initial = line("F", 50, 580, 22, false);
	initial.lineBreakAfter = false;
	initial.spaceAfter = true;
	const result = parse([line("Letter", 350, 730), line("October", 348, 700),
		initial, line("orest boundaries", 58, 590), line("Other observations.", 50, 510)]);
	assert.deepEqual(result.map(p => p.text), ["Letter", "October", "Forest boundaries", "Other observations."]);
});

test("never replace omitted source blocks with duplicates or change a math operator", () => {
	const chars = [line("x = y", 50, 620), line("y = z", 50, 590)];
	assert.deepEqual(parse(chars, "x = y\n\nx = y"), parse(chars));
	assert.deepEqual(parse(chars, "x ≠ y\n\ny = z"), parse(chars));
});

test("join lower-case continuations after a spurious paragraph break in a styled lead", () => {
	const parts = parse([line("Abstract. We observe", 50, 620), line("winter snow.", 50, 606)]);
	assert.deepEqual(parts.map(p => p.text), ["Abstract. We observe winter snow."]);
});
