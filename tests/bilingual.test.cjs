const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const tick = () => new Promise(resolve => setImmediate(resolve));

async function setup() {
	const calls = [], moves = [], cache = new Map(), annotations = [], errors = [];
	const pdf = { libraryID: 1, id: 9, key: "SAMPLE", isPDFAttachment: () => true, getAnnotations: () => annotations };
	const events = {};
	function element() {
		return {
			style: {}, isConnected: true, classList: { toggle() {}, add() {}, remove() {} },
			addEventListener(key, fn) { events[key] = fn; },
			removeEventListener(key) { delete events[key]; },
			append() {}, remove() {}, getBoundingClientRect: () => ({ top: 0, height: 200 })
		};
	}
	const viewer = {
		pagesCount: 3, currentPageNumber: 1, container: element(),
		getPageView: () => ({ div: element(), viewport: { convertToViewportPoint: (x, y) => [x, y] } })
	};
	const view = {
		_iframeWindow: { PDFViewerApplication: { pdfViewer: viewer } },
		_ensureBasicPageData: async () => {},
		_pdfPages: ["Snow", "Tree", ""].map(c => ({
			chars: c ? [
				{ c, rect: [0, 90, 10, 100], spaceAfter: true },
				{ c: "depth", rect: [11, 90, 20, 100], paragraphBreakAfter: true },
				{ c: "Forest", rect: [0, 10, 30, 30] }
			] : []
		})),
		navigateToPosition(position) { moves.push(structuredClone(position)); }
	};
	const doc = {
		createElement: element, body: element(),
		defaultView: { ...element(), requestAnimationFrame: setImmediate, cancelAnimationFrame: clearImmediate }
	};
	const f = {
		calls, annotations, errors, events, viewer, cache, moves, view,
		answer: '["积雪深度","森林"]', glossary: "",
		async open() {
			f.plugin.toolbar({ doc, reader: { itemID: 9, _internalReader: { _primaryView: view } }, append() {} });
			await events.click();
			await tick();
			await tick();
		}
	};
	const Zotero = {
		Items: { get: id => id === 9 ? pdf : { parentID: 9 } },
		logError: e => errors.push(e),
		getMainWindow: () => ({
			PathUtils: { profileDir: "profile", join: (...args) => args.join("/") },
			IOUtils: {
				exists: async key => cache.has(key),
				makeDirectory: async () => {},
				readJSON: async key => cache.get(key),
				writeJSON: async (key, data) => cache.set(key, structuredClone(data))
			}
		}),
		Prefs: {
			get: () => f.glossary,
			set(key, value) { f.glossary = value; events.pref(); },
			registerObserver(key, onChange) { events.pref = onChange; },
			unregisterObserver() { delete events.pref; }
		},
		Notifier: {
			registerObserver({ notify }) { events.notify = notify; },
			unregisterObserver() { delete events.notify; }
		}
	};
	const BilingualView = {
		mount(container, actions) {
			f.actions = actions;
			return { render: state => { f.state = structuredClone(state); }, dispose() { f.closed = true; } };
		}
	};
	class CodexClient {
		cancel() {}
		close() { f.stopped = true; }
		async ask({ prompt }) { calls.push(prompt); return f.answer; }
	}
	f.plugin = vm.runInNewContext(readFileSync("src/bilingual.js", "utf8") + "\nBilingualReader", {
		Zotero, BilingualView, CodexClient, Components: { utils: { cloneInto: x => x } }
	});
	await f.open();
	return f;
}

test("only an explicit translation sends the current page and glossary, then restores a validated local translation", async () => {
	const f = await setup();
	assert.equal(f.calls.length, 0);
	assert.equal(f.actions.saveGlossary("forest = 森林"), true);
	await tick();
	assert.equal(f.calls.length, 0);
	await f.actions.translate();
	assert.equal(f.calls.length, 1);
	assert.match(f.calls[0], /Snow depth/);
	assert.match(f.calls[0], /forest = 森林/);
	assert.doesNotMatch(f.calls[0], /Tree/);
	assert.equal(f.state.paragraphs[0].translation, "积雪深度");
	f.actions.close();
	await f.open();
	assert.equal(f.state.paragraphs[1].translation, "森林");
	assert.equal(f.calls.length, 1);
	f.view._pdfPages[0].chars[0].c = "Rain";
	f.actions.go(0);
	await tick();
	assert.equal(f.state.paragraphs[0].translation, "");
	f.view._pdfPages[0].chars[0].c = "Snow";
	f.actions.saveGlossary("forest = 林地");
	await tick();
	assert.equal(f.state.paragraphs[0].translation, "");
	assert.equal(f.actions.saveGlossary("a".repeat(2001)), false);
	f.actions.go(2);
	await tick();
	assert.match(f.state.error, /OCR/);
	await f.actions.translate();
	assert.equal(f.calls.length, 1);
});

test("link native highlight coordinates and reader page changes, releasing all observers on close", async () => {
	const f = await setup();
	delete f.view._pdfPages[0].chars[1].paragraphBreakAfter;
	f.actions.go(0);
	await tick();
	assert.deepEqual(f.state.paragraphs.map(p => p.text), ["Snow depth", "Forest"]);
	f.annotations.push(
		{ annotationType: "underline", annotationPosition: "bad" },
		{ annotationType: "highlight", annotationColor: "#ffd400",
			annotationPosition: JSON.stringify({ pageIndex: 0, rects: [[0, 80, 11, 100]], nextPageRects: [[0, 10, 30, 30]] }) }
	);
	f.events.notify("add", "item", [10]);
	assert.deepEqual(f.state.paragraphs.map(p => p.colors), [["#ffd400"], []]);
	f.viewer.currentPageNumber = 2;
	f.events.scroll();
	await tick();
	await tick();
	assert.deepEqual(f.state.paragraphs.map(p => p.colors), [[], ["#ffd400"]]);
	f.actions.locate(1);
	assert.deepEqual(f.moves, [{ pageIndex: 1, rects: [[15, 20, 16, 21]] }]);
	f.annotations.pop();
	f.events.notify("delete", "item", [10]);
	assert.deepEqual(f.state.paragraphs[1].colors, []);
	f.plugin.shutdown();
	assert.ok(f.closed && f.stopped);
	assert.equal(f.events.scroll, undefined);
	assert.equal(f.events.notify, undefined);
	assert.equal(f.events.pref, undefined);
});

test("reject misaligned translations and discard obsolete responses after navigation", async () => {
	const f = await setup();
	f.answer = '["错位"]';
	await f.actions.translate();
	assert.match(f.state.error, /未对齐/);
	assert.equal(f.cache.size, 0);
	const pending = Promise.withResolvers();
	f.answer = pending.promise;
	const operation = f.actions.translate();
	f.actions.go(1);
	pending.resolve('["旧译文","错误"]');
	await operation;
	await tick();
	assert.equal(f.state.pageIndex, 1);
	assert.equal(f.state.busy, false);
	assert.equal(f.cache.size, 0);
	assert.equal(f.state.paragraphs[0].translation, "");
});
