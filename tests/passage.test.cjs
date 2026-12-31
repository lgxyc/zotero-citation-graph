const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

function fixture(lines) {
	const calls = [], moves = [], timers = [], errors = [];
	const chars = lines.flatMap(({ text, x, y }) => Array.from(text, (c, i) => ({
		c, inlineRect: [x + i, y, x + i + 1, y + 4], lineBreakAfter: i === text.length - 1
	})));
	const doc = {
		createElement: () => ({
			ownerDocument: doc, style: {}, children: [],
			append(child) { this.children.push(child); },
			get firstChild() { return this.children[0]; },
			setAttribute(name, value) { this[name] = String(value); },
			remove() { this.removed = true; },
			animate(frames, timing) { this.timing = timing; }
		})
	};
	const div = doc.createElement();
	const target = {
		div, pdfPage: {}, viewport: {
			width: 100, height: 100, convertToViewportRectangle: ([x, y, r, b]) => [x, 100 - y, r, 100 - b]
		}
	};
	const view = {
		_pdfPages: { 1: { chars } },
		_ensureBasicPageData: async () => {},
		_iframeWindow: { PDFViewerApplication: { pdfViewer: { getPageView: i => i === 1 && target } } },
		navigateToPosition: (position, options) => moves.push(structuredClone({ position, options }))
	};
	const Zotero = {
		Reader: { open: async (id, { pageIndex }) => {
			calls.push([id, pageIndex]);
			return { _internalReader: { _lastView: view } };
		} },
		debug: text => errors.push(text)
	};
	const context = {
		Zotero, Components: { utils: { cloneInto: v => v } },
		setTimeout: (fn, delay) => timers.push({ fn, delay })
	};
	const passage = vm.runInNewContext(readFileSync("src/passage.js", "utf8") + "\nPassage", context);
	return { passage, Zotero, view, target, moves, timers, calls, errors, layers: div.children,
		open: quote => passage.open({ id: 37 }, 2, quote) };
}

test("quoted text spans line-end hyphenation and columns without bridging the gutter", async () => {
	const f = fixture([{ text: "A conﬁ-", x: 3, y: 8 }, { text: "dence interval.", x: 56, y: 90 }]);
	await f.open("confidence interval");
	assert.deepEqual(f.errors, []);
	assert.deepEqual(f.calls, [[37, 1]]);
	assert.deepEqual(f.moves, [{
		position: { pageIndex: 1, rects: [[5, 8, 10, 12], [56, 90, 70, 94]] },
		options: { block: "center", behavior: "instant" }
	}]);
	const [layer] = f.layers;
	assert.equal(layer.children.length, 2);
	assert.equal(layer.children[0].style.top, "88%");
	assert.equal(layer.timing.delay + layer.timing.duration, 3000);
	assert.equal(f.timers[0].delay, 3000);
	f.timers[0].fn();
	assert.ok(layer.removed);
});

test("old citations, ambiguous excerpts, absent text and unavailable reader internals only open the page", async () => {
	const f = fixture([{ text: "Northern star. Northern star.", x: 4, y: 30 }]);
	for (const quote of [undefined, "Northern star", "Western star", "star"]) await f.open(quote);
	assert.deepEqual(f.errors, []);
	delete f.view._ensureBasicPageData;
	await f.open("Northern star. Northern star.");
	assert.equal(f.calls.length, 5);
	assert.equal(f.errors.length, 1);
	assert.equal(f.moves.length, 0);
	assert.equal(f.layers.length, 0);
});

test("an older lookup and its timer cannot overwrite the latest click", async () => {
	const f = fixture([{ text: "Northern star and southern moon", x: 1, y: 10 }]);
	const pending = Promise.withResolvers();
	const started = Promise.withResolvers();
	f.view._ensureBasicPageData = () => { started.resolve(); return pending.promise; };
	const slow = f.open("Northern star");
	await started.promise;
	f.view._ensureBasicPageData = async () => {};
	await f.open("southern moon");
	pending.resolve();
	await slow;
	assert.equal(f.moves.length, 1);
	assert.equal(f.moves[0].position.rects[0][0], 19);
	await f.open("Northern star");
	assert.ok(f.layers[0].removed);
	f.timers[0].fn();
	assert.ok(!f.layers[1].removed);
});

test("draft markers use the selected rectangles, survive page recycling and disappear with the draft", async () => {
	const f = fixture([{ text: "same line same line", x: 1, y: 25 }]);
	const attachment = { id: 37 };
	const pdf = f.view._iframeWindow;
	const events = new Map();
	const on = (name, listener) => events.set(name, listener);
	const off = (name, listener) => {
		assert.equal(events.get(name), listener);
		events.delete(name);
	};
	pdf.addEventListener = on;
	pdf.removeEventListener = off;
	pdf.PDFViewerApplication.eventBus = { on, off };
	const next = { ...f.target, div: f.target.div.ownerDocument.createElement() };
	pdf.PDFViewerApplication.pdfViewer.getPageView = i => [null, f.target, next][i];
	f.Zotero.Reader._readers = [{ itemID: 37, _internalReader: { _primaryView: f.view } }];
	const first = { kind: "pdf", text: "same line", position: { pageIndex: 1, rects: [[1, 25, 10, 29]] } };
	const second = { kind: "pdf", text: "same line", position: {
		pageIndex: 1, rects: [[11, 25, 20, 29]], nextPageRects: [[8, 67, 19, 71]]
	} };
	const mark = (...quotes) => f.passage.markDraft(attachment, quotes);
	const numbers = div => div.children.filter(layer => !layer.removed && layer.className === "citation-graph-draft")
		.map(layer => layer.children.at(-1)["data-quote-number"]);
	mark(first, { kind: "answer" }, second);
	assert.deepEqual(numbers(f.target.div), ["1", "3"]);
	assert.deepEqual(numbers(next.div), ["3"]);
	assert.equal(f.layers[1].firstChild.style.left, "11%");
	const badges = f.layers.slice(0, 2).map(layer => layer.children.at(-1).style);
	assert.equal(badges[0].top, "71%");
	assert.notEqual(badges[0].left, badges[1].left);
	assert.ok(badges.every(badge => parseFloat(badge.left) >= 20));
	f.target.viewport = { ...f.target.viewport, width: 200 };
	events.get("pagerendered")({ pageNumber: 2 });
	assert.deepEqual(numbers(f.target.div), ["1", "3"]);
	assert.equal(f.layers.at(-1).firstChild.style.left, "5.5%");
	mark(second);
	assert.deepEqual(numbers(f.target.div), ["1"]);
	assert.deepEqual(numbers(next.div), ["1"]);
	f.view._ensureBasicPageData = () => assert.fail("duplicate text must not be searched");
	await f.passage.openDraft(attachment, second);
	assert.deepEqual(f.moves[0].position, { pageIndex: 1, rects: second.position.rects });
	mark();
	assert.deepEqual(numbers(f.target.div), []);
	assert.deepEqual(numbers(next.div), []);
	assert.equal(events.size, 0);
	mark(first);
	events.get("pagehide")();
	assert.deepEqual(numbers(f.target.div), []);
	assert.equal(events.size, 0);
});

test("the live selection driver maps text offsets to glyphs relative to the reader page", async () => {
	const events = [];
	const select = vm.runInNewContext(readFileSync("scripts/zotero/real-passage.js", "utf8") + "\nselectPassage",
		{ Zotero: { Promise: { delay: async () => {} } } });
	const box = left => ({ getBoundingClientRect: () => ({ left, top: 0 }), scrollTop: 0, scrollLeft: 0 });
	const chars = ["ff", ..."the river,"].map((c, i) => ({ c, rect: [i * 10, 20, i * 10 + 10, 40] }));
	const page = { div: box(50), canvas: box(52), viewport: { convertToViewportPoint: (x, y) => [x, y] } };
	await select({
		win: { windowUtils: { sendMouseEvent: (type, x, y) => events.push([type, x, y]) } },
		reader: { _iframe: box(1) }, view: { _iframe: box(3), _pdfPages: [{ chars }] },
		viewer: { getPageView: () => page, currentPageNumber: 1, container: box(0) },
		wait: async find => assert.ok(find()), shot: async () => {}, scroll: async () => {}
	}, 1, "the river");
	assert.deepEqual(events, [["mousedown", 64, 30], ["mousemove", 154, 30], ["mouseup", 154, 30]]);
});
