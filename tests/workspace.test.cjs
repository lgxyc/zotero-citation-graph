const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("rendering the PDF toolbar and selection popup never scans pages or reads profile files", async () => {
	const listeners = new Map(), errors = [], urls = [];
	const pdf = { id: 7, libraryID: 1, key: "FICTION1", isPDFAttachment: () => true };
	const Zotero = {
		debug() {}, logError: error => errors.push(error), initializationPromise: Promise.resolve(),
		MenuManager: { registerMenu: menu => menu.menuID, unregisterMenu() {} },
		PreferencePanes: { register: () => "settings", unregister() {} },
		ItemPaneManager: { registerSection: () => "graph", unregisterSection() {} },
		Reader: { registerEventListener(type, fn) {
			if (!listeners.has(type)) listeners.set(type, []);
			listeners.get(type).push(fn);
		} },
		Items: { get: id => id === pdf.id ? pdf : null },
		isMac: true, launchURL: url => urls.push(url),
		getMainWindows: () => [],
		getMainWindow() { throw Error("Unexpected profile access"); }
	};
	const context = vm.createContext({
		Zotero, Components: { interfaces: {} },
		Services: {
			io: { getProtocolHandler: () => ({ QueryInterface: () => ({ setSubstitution() {} }) }), newURI: url => url },
			scriptloader: { loadSubScript: load }
		}
	});
	function load(filename) {
		return vm.runInContext(fs.readFileSync(filename, "utf8"), context, { filename });
	}
	load("bootstrap.js");
	await context.startup({ id: "test", version: "1", rootURI: "" });
	assert.deepEqual(errors, []);
	assert.deepEqual(listeners.get("renderToolbar"), [context.BilingualReader.toolbar]);
	assert.deepEqual(listeners.get("renderTextSelectionPopup"), [context.CitationGraph.renderSelectionPopup]);
	const element = () => ({ style: {}, setAttribute() {}, append() {}, prepend() {},
		addEventListener(type, fn) { this[type] = fn; } });
	const doc = { createElement: element, createElementNS: element };
	const reader = { itemID: pdf.id, get _internalReader() { throw Error("Unexpected PDF access"); } };
	function render(type, text) {
		const buttons = [];
		const params = { annotation: { text, position: { pageIndex: 4, rects: [[12, 22, 72, 80]] } } };
		for (const handler of listeners.get(type)) handler({ doc, reader, params, append: button => buttons.push(button) });
		return buttons;
	}
	assert.deepEqual(render("renderToolbar").map(b => b.className), ["citation-graph-bilingual"]);
	for (const text of ["[4]–[6]", "Fig. 2", "表 3", "Algorithm 2", "(4)", "<script>"]) {
		assert.deepEqual(render("renderTextSelectionPopup", text).map(b => b.textContent), ["询问 Codex", "翻译选区"]);
	}
	const actions = render("renderTextSelectionPopup", "neural network");
	assert.deepEqual(actions.map(b => b.textContent), ["系统词典", "询问 Codex", "翻译选区"]);
	assert.deepEqual(urls, []);
	actions[0].click();
	assert.deepEqual(urls, ["dict://neural%20network"]);
	context.shutdown();
	assert.equal(Zotero.CitationGraph, undefined);
	assert.deepEqual(errors, []);
});
