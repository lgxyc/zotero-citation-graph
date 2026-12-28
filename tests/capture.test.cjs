const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

function fixture() {
	const calls = [], draws = [];
	const canvas = {
		width: 1000, height: 1200, isConnected: true,
		getBoundingClientRect: () => ({ left: 20, top: -60, right: 520, bottom: 540, width: 500, height: 600 })
	};
	const pdf = Object.assign(new EventTarget(), {
		document: { elementFromPoint: () => ({ closest: () => ({ dataset: { pageNumber: "4" } }) }) },
		PDFViewerApplication: { pdfViewer: { getPageView: index => index === 3 && { canvas } } }
	});
	const crop = {
		getContext: () => ({ drawImage: (...args) => draws.push(args) }),
		toDataURL: () => "data:image/png;base64,AAAA"
	};
	let layer;
	const doc = {
		createElement: tag => tag === "canvas" ? crop : Object.assign(new EventTarget(), {
			style: {}, append() {}, focus() {}, replaceWith() {}, remove() { this.removed = true; }
		}),
		body: { append(el) { layer = el; } }
	};
	const frame = { ownerDocument: doc, getBoundingClientRect: () => ({ top: 100, left: 50, width: 800, height: 700 }) };
	const reader = { itemID: 6, _internalReader: { _lastView: { _iframe: frame, _iframeWindow: pdf } } };
	const win = { Zotero_Tabs: { selectedID: "paper" } };
	const Zotero = { Reader: { getByTabID: id => id === "paper" && reader } };
	const capture = vm.runInNewContext(readFileSync("src/capture.js", "utf8") + "\nCapture", { Zotero });
	const start = (id = 6) => capture.start(win, { id }, image => calls.push(structuredClone(image)));
	function event(type, clientX, clientY) {
		layer.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, button: 0, clientX, clientY, key: "Escape" }));
	}
	return { start, calls, draws, canvas, crop, event, pdf, win, get layer() { return layer; } };
}

test("reverse selection crops only the starting page in backing pixels", () => {
	const f = fixture();
	const cancel = f.start();
	f.event("pointerdown", 250, 240);
	f.event("pointermove", 52, 140);
	f.event("pointerup", 52, 140);
	assert.deepEqual(f.draws, [[f.canvas, 0, 200, 360, 200, 0, 0, 360, 200]]);
	assert.equal(f.crop.width, 360);
	assert.equal(f.crop.height, 200);
	assert.ok(f.layer.removed);
	cancel();
	assert.deepEqual(f.calls, [{ page: 4, url: "data:image/png;base64,AAAA" }]);
});

test("capture requires the same active PDF and cancels without attaching on tab change", () => {
	const f = fixture();
	assert.throws(() => f.start(7), /PDF/);
	f.start();
	f.event("pointerdown", 150, 150);
	f.win.Zotero_Tabs.selectedID = "other";
	f.event("pointerup", 250, 250);
	assert.deepEqual(f.calls, [null]);
	assert.equal(f.draws.length, 0);
});

test("Escape, blur and viewer resize remove the selection exactly once", () => {
	for (const type of ["keydown", "blur", "resize"]) {
		const f = fixture();
		const cancel = f.start();
		f.event("pointerdown", 150, 150);
		if (type === "resize") f.pdf.dispatchEvent(new Event(type));
		else f.event(type);
		assert.ok(f.layer.removed);
		cancel();
		assert.deepEqual(f.calls, [null]);
	}
});
