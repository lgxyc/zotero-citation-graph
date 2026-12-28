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
	return { view, target, moves, timers, calls, errors, layers: div.children,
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
