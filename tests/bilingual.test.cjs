const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const tick = () => new Promise(resolve => setImmediate(resolve));

async function setup({ texts = ["Snow", "Tree", ""], current = 1, manual = false, respond } = {}) {
	const calls = [], moves = [], cache = new Map(), annotations = [], errors = [];
	const pdf = { libraryID: 1, id: 9, key: "SAMPLE", isPDFAttachment: () => true, getAnnotations: () => annotations };
	const events = {};
	function element() {
		return {
			style: {}, isConnected: true, classList: { toggle() {}, add() {}, remove() {} },
			addEventListener(key, fn) { events[key] = fn; },
			removeEventListener(key) { delete events[key]; },
			setAttribute() {}, append() {}, remove() {}, getBoundingClientRect: () => ({ top: 0, height: 200, bottom: 200 })
		};
	}
	const viewer = {
		pagesCount: texts.length, currentPageNumber: current, container: element(),
		getPageView(index) {
			const top = (index + 1 - this.currentPageNumber) * 400;
			return { div: { getBoundingClientRect: () => ({ top, bottom: top + 400, height: 400 }) } };
		}
	};
	const view = {
		_iframeWindow: { ...element(), PDFViewerApplication: { pdfViewer: viewer } },
		_ensureBasicPageData: async () => {},
		_pdfPages: texts.map(c => ({
			chars: c ? [
				{ c, rect: [0, 90, 10, 100], spaceAfter: true },
				{ c: "depth", rect: [11, 90, 20, 100], paragraphBreakAfter: true },
				{ c: "Forest", rect: [0, 10, 30, 30] }
			] : []
		})),
		navigateToPosition(position) { moves.push(structuredClone(position)); }
	};
	const doc = {
		createElement: element, createElementNS: element, body: element(),
		defaultView: {
			...element(), requestAnimationFrame: setImmediate, cancelAnimationFrame: clearImmediate }
	};
	const f = {
		calls, annotations, errors, events, viewer, cache, moves, view,
		select(text) { f.plugin.selection(doc, pdf, text, () => {}); events.click(); },
		respond, prefs: {},
		get page() { return f.state.pages.find(p => p.index === f.state.pageIndex); },
		async settle() {
			await tick();
			await tick();
		},
		async open() {
			f.plugin.toolbar({ doc, reader: { itemID: 9, _internalReader: { _primaryView: view } }, append() {} });
			await events.click({ shiftKey: manual });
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
			get: key => f.prefs[key],
			set(key, value) { f.prefs[key] = value; if (key.endsWith("glossary")) events.pref(); },
			registerObserver(key, onChange) { events.pref = onChange; },
			unregisterObserver() { delete events.pref; }
		},
		Notifier: {
			registerObserver({ notify }) { events.notify = notify; },
			unregisterObserver() { delete events.notify; }
		}
	};
	const BilingualView = {
		selection(doc, text, languages, language, translate, close) {
			f.popup = { text, language, translate, close, remove() { this.removed = true; }, show(result) { this.result = result; } };
			return f.popup;
		},
		mount(container, actions) {
			f.actions = actions;
			return { render: state => { f.state = structuredClone(state); }, dispose() { f.closed = true; } };
		}
	};
	class CodexClient {
		cancel() {}
		close() { f.stopped = true; }
		async ask({ prompt }, onDelta) {
			calls.push(prompt);
			const { texts } = JSON.parse(prompt.split("\n").at(-1));
			return f.respond ? f.respond(texts, onDelta) : JSON.stringify(texts.map(text => "译文 " + text));
		}
	}
	const sources = ["passage", "bilingual-text", "bilingual-translation", "bilingual"].map(name => readFileSync("src/" + name + ".js", "utf8"));
	f.plugin = vm.runInNewContext(sources.join("\n") + "\nBilingualReader", {
		Zotero, BilingualView, BilingualLayout: { mount: () => () => {} }, setTimeout, clearTimeout, CodexClient, Components: { utils: { cloneInto: x => x } }
	});
	await f.open();
	return f;
}

test("start with the reading position and finish the document without a scroll", async () => {
	const f = await setup({ texts: ["Snow", "Tree", "Rain", "Sky", "Fog"] });
	assert.equal(f.calls.length, 3);
	assert.match(f.calls[0], /Snow depth/);
	assert.doesNotMatch(f.calls[0], /Tree/);
	assert.match(f.calls[1], /Tree depth.*Rain depth.*Sky depth/);
	assert.equal(f.state.completed, 5);
	assert.equal(f.cache.size, 5);
	assert.equal(f.state.pages.length, 2);
	f.viewer.currentPageNumber = 5;
	f.events.scroll();
	await f.settle();
	assert.equal(f.page.paragraphs[0].translation, "译文 Fog depth");
	assert.equal(f.calls.length, 3);
});

test("reuse matching translations across restarts and isolate languages, glossary and source changes", async () => {
	const f = await setup({ texts: ["Snow", ""] });
	assert.equal(f.actions.saveGlossary("forest = 森林"), true);
	await f.settle();
	assert.match(f.calls.at(-1), /forest = 森林/);
	assert.equal(f.actions.setLanguage("../other"), false);
	assert.equal(f.actions.setLanguage("日本語"), true);
	f.respond = () => '["積雪深","森林"]';
	await f.settle();
	assert.match(f.calls.at(-1), /日本語/);
	assert.equal(f.page.paragraphs[0].translation, "積雪深");
	assert.equal(f.cache.size, 2);
	f.actions.setLanguage("简体中文");
	await f.settle();
	assert.equal(f.page.paragraphs[0].translation, "译文 Snow depth");
	f.plugin.shutdown();
	delete f.cache.values().next().value.language;
	await f.open();
	assert.equal(f.calls.length, 3);
	f.view._pdfPages[0].chars[0].c = "Rain";
	f.actions.saveGlossary("forest = 森林");
	await f.settle();
	assert.match(f.calls.at(-1), /Rain/);
	f.actions.saveGlossary("forest = 林地");
	await f.settle();
	assert.match(f.calls.at(-1), /林地/);
	assert.equal(f.actions.saveGlossary("a".repeat(2001)), false);
	f.viewer.currentPageNumber = 2;
	f.events.scroll();
	await f.settle();
	assert.match(f.page.error, /OCR/);
	assert.equal(f.calls.length, 5);
});

test("link native highlights across pages and release all observers on close", async () => {
	const f = await setup();
	delete f.view._pdfPages[0].chars[1].paragraphBreakAfter;
	await f.settle();
	assert.deepEqual(f.page.paragraphs.map(p => p.text), ["Snow depth", "Forest"]);
	f.annotations.push(
		{ annotationType: "underline", annotationPosition: "bad" },
		{ annotationType: "highlight", annotationColor: "#ffd400",
			annotationPosition: JSON.stringify({ pageIndex: 0, rects: [[0, 80, 11, 100]], nextPageRects: [[0, 10, 30, 30]] }) }
	);
	f.events.notify("add", "item", [10]);
	await f.settle();
	assert.deepEqual(f.page.paragraphs.map(p => p.colors), [["#ffd400"], []]);
	f.viewer.currentPageNumber = 2;
	f.events.scroll();
	await f.settle();
	assert.equal(f.state.progress, 0.25);
	assert.deepEqual(f.page.paragraphs.map(p => p.colors), [[], ["#ffd400"]]);
	f.actions.locate(1, 1);
	assert.deepEqual(f.moves, [{ pageIndex: 1, rects: [[15, 20, 16, 21]] }]);
	f.viewer.container.scrollTop = 400;
	f.actions.scroll(1, 0.5);
	assert.equal(f.viewer.container.scrollTop, 500);
	f.annotations.pop();
	f.events.notify("delete", "item", [10]);
	await f.settle();
	assert.deepEqual(f.page.paragraphs[1].colors, []);
	await f.events.click();
	assert.ok(f.closed && f.stopped);
	for (const key of ["scroll", "notify", "pref", "resize", "timer"]) assert.equal(f.events[key], undefined);
});

test("bilingual previews draw temporary source highlights and clear them on blur and close", async () => {
	const f = await setup({ texts: ["Snow"] });
	const marks = [];
	const div = { ownerDocument: { createElement: () => ({ style: {}, remove() { this.removed = true; } }) },
		append: mark => marks.push(mark) };
	const viewport = { width: 100, height: 100, convertToViewportRectangle: ([x, y, r, t]) => [x, 100 - y, r, 100 - t] };
	f.viewer.getPageView = () => ({ div, viewport });
	f.actions.preview(0, 0);
	assert.equal(marks.length, 1);
	assert.equal(marks[0].style.background, "#5898ff40");
	assert.equal(marks[0].style.pointerEvents, "none");
	assert.equal(marks[0].style.left, "2%");
	f.actions.preview();
	assert.ok(marks[0].removed);
	f.actions.preview(0, 1);
	f.plugin.shutdown();
	assert.ok(marks[1].removed);
});

test("show complete strings as they arrive but never cache partial or obsolete translations", async () => {
	const pending = Promise.withResolvers();
	const f = await setup({ texts: ["Snow"], respond(texts, delta) {
		delta('["积雪,深度",');
		delta('"森');
		return pending.promise;
	} });
	assert.ok(f.page.busy);
	assert.equal(f.page.paragraphs[0].translation, "积雪,深度");
	assert.equal(f.cache.size, 0);
	f.respond = () => '["错位"]';
	f.actions.setLanguage("English");
	pending.resolve('["旧译文","错误"]');
	await f.settle();
	assert.equal(f.state.language, "English");
	assert.equal(f.cache.size, 0);
	assert.match(f.page.error, /未对齐/);
	f.respond = null;
	f.actions.retry(0);
	await f.settle();
	assert.equal(f.state.completed, 1);
	assert.equal(f.cache.size, 1);
});

test("limit concurrent requests and resume only the untranslated pages after closing", async () => {
	const pending = Promise.withResolvers();
	const f = await setup({ texts: ["Snow", "Tree", "Rain", "Sky", "Fog", "Lake", "Hill", "Ice"], respond: () => pending.promise });
	assert.equal(f.calls.length, 2);
	f.plugin.shutdown();
	pending.resolve('["过期","无效"]');
	await f.settle();
	assert.equal(f.cache.size, 0);
	f.respond = null;
	await f.open();
	assert.equal(f.cache.size, 8);
	f.plugin.shutdown();
	f.cache.delete([...f.cache.keys()].find(key => key.endsWith("-2.json")));
	const count = f.calls.length;
	await f.open();
	assert.equal(f.calls.length, count + 1);
	assert.match(f.calls.at(-1), /Rain depth/);
	assert.doesNotMatch(f.calls.at(-1), /Sky depth/);
});

test("pause after network failures, then retry failed pages without reloading the reader", async () => {
	const f = await setup({ texts: ["Snow", "Tree", "Rain", "Sky", "Fog"], respond() { throw Error("offline"); } });
	assert.equal(f.state.failed, 5);
	assert.ok(f.calls.length <= 2);
	f.respond = null;
	f.actions.retryFailed();
	await f.settle();
	assert.equal(f.state.failed, 0);
	assert.equal(f.state.completed, 5);
});

test("use the source paragraph coordinates for both scroll directions", async () => {
	const f = await setup({ texts: ["Snow", "Tree"] });
	f.viewer.getPageView = index => ({
		viewport: { height: 100, convertToViewportPoint: (x, y) => [x, 100 - y] },
		div: { getBoundingClientRect: () => ({ top: 400 * index - 220, bottom: 400 * index + 180, height: 400 }) }
	});
	f.viewer.container.scrollTop = 220;
	f.viewer.container.getBoundingClientRect = () => ({ top: 0, height: 200, bottom: 200 });
	f.events.scroll();
	await f.settle();
	assert.equal(f.state.anchor.index, 1);
	f.actions.scroll(0, .5, { index: 0, progress: .5 });
	assert.equal(f.viewer.container.scrollTop, -80);
});

test("prioritize a mid-document start and recover from a malformed multi-page response", async () => {
	const texts = Array.from({ length: 18 }, (_, i) => "Page " + (i + 1));
	let malformed = false;
	const f = await setup({ texts, current: 7, respond(items) {
		if (!malformed && items.length > 2) {
			malformed = true;
			return "[]";
		}
		return JSON.stringify(items.map(text => "译 " + text));
	} });
	assert.match(f.calls[0], /Page 7 depth/);
	assert.ok(malformed);
	assert.equal(f.state.completed, 18);
	assert.equal(f.state.failed, 0);
	assert.equal(f.page.paragraphs[0].translation, "译 Page 7 depth");
	for (const entry of f.cache.values()) {
		assert.deepEqual(entry.lines, entry.texts.map(text => "译 " + text));
	}
});

test("manual translation never submits another page until explicitly requested", async () => {
	const f = await setup({ texts: ["Snow", "Tree", "Rain"], current: 2, manual: true });
	assert.equal(f.calls.length, 1);
	assert.match(f.calls[0], /Tree depth/);
	assert.doesNotMatch(f.calls[0], /Rain|Snow/);
	f.viewer.currentPageNumber = 1;
	f.events.scroll();
	await f.settle();
	assert.ok(f.page.deferred);
	assert.equal(f.calls.length, 1);
	f.actions.saveGlossary("forest = 森林");
	await f.settle();
	assert.ok(f.page.deferred);
	assert.doesNotMatch(f.calls.at(-1), /Rain|Snow/);
	f.actions.retry(0);
	await f.settle();
	assert.equal(f.calls.length, 3);
	assert.match(f.calls[2], /Snow/);
	assert.doesNotMatch(f.calls[2], /Tree|Rain/);
	f.actions.translateAll();
	await f.settle();
	assert.equal(f.state.completed, 3);
	assert.equal(f.calls.length, 4);
});

test("repair only blank paragraphs, never write a page with holes", async () => {
	const f = await setup({ texts: ["Snow"], respond(items) {
		return JSON.stringify(items.map(text => text === "Forest" ? "" : "积雪深度"));
	} });
	assert.equal(f.calls.length, 2);
	assert.doesNotMatch(f.calls[1], /Snow depth/);
	assert.match(f.page.error, /未翻译/);
	assert.equal(f.cache.size, 0);
	f.respond = () => '["森林"]';
	f.actions.retryFailed();
	await f.settle();
	assert.deepEqual(f.page.paragraphs.map(p => p.translation), ["积雪深度", "森林"]);
	assert.equal(f.cache.size, 1);
	f.plugin.shutdown();
	f.cache.values().next().value.lines[1] = " ";
	await f.open();
	assert.equal(f.calls.length, 4);
	assert.doesNotMatch(f.calls.at(-1), /Snow depth/);
	assert.equal(f.state.completed, 1);
});

test("reuse source paragraphs only within the same language and glossary, cancel stale selection results", async () => {
	const f = await setup({ texts: ["Snow"] });
	f.select("Snow depth");
	assert.equal(f.popup.result, "译文 Snow depth");
	assert.equal(f.calls.length, 1);
	const pending = Promise.withResolvers();
	f.respond = () => pending.promise;
	f.select("window");
	assert.doesNotMatch(f.calls.at(-1), /Snow|Forest/);
	const old = f.popup;
	f.respond = () => '["树木"]';
	f.select("Tree");
	pending.resolve('["过期"]');
	await f.settle();
	assert.ok(old.removed);
	assert.equal(f.popup.result, "树木");
	assert.equal(f.cache.size, 1);
	f.plugin.shutdown();
	assert.ok(f.popup.removed);
});

test("look up research terms locally, prefer custom glossary entries and allow an explicit online translation", async () => {
	const f = await setup({ texts: ["Leaf"] });
	const calls = f.calls.length;
	f.select("Baseline");
	assert.match(f.popup.result, /基线/);
	f.prefs["citationgraph.glossary"] = "baseline = 参比组";
	f.select("BASELINE");
	assert.equal(f.popup.result, "参比组");
	assert.equal(f.calls.length, calls);
	await f.popup.translate("简体中文", true);
	assert.equal(f.calls.length, calls + 1);
	assert.equal(f.popup.result, "译文 BASELINE");
	f.plugin.shutdown();
});
