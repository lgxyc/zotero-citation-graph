const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("PDF selections offer only Ask Codex without reading pages, opening URLs or sending text", async t => {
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
	assert.deepEqual(listeners.get("renderToolbar"), [context.ParallelReader.renderToolbar]);
	assert.deepEqual(listeners.get("renderTextSelectionPopup"), [context.CitationGraph.renderSelectionPopup]);
	const ask = t.mock.method(context.CodexClient.prototype, "ask", async () => "");
	const element = () => ({ style: {}, setAttribute() {}, append() {}, prepend() {}, addEventListener() {} });
	const doc = { createElement: element, createElementNS: element };
	const reader = { itemID: pdf.id, get _internalReader() { throw Error("Unexpected PDF access"); } };
	for (const text of ["baseline", "neural network", "词条", "[4]–[6]", "Fig. 2", "表 3", "Algorithm 2", "(4)", "<script>"]) {
		const buttons = [];
		const params = { annotation: { text, position: { pageIndex: 4, rects: [[12, 22, 72, 80]] } } };
		for (const handler of listeners.get("renderTextSelectionPopup")) {
			await handler({ doc, reader, params, append: button => buttons.push(button.textContent) });
		}
		assert.deepEqual(buttons, ["询问 Codex"]);
	}
	assert.deepEqual(urls, []);
	assert.equal(ask.mock.callCount(), 0);
	context.shutdown();
	assert.equal(Zotero.CitationGraph, undefined);
	assert.deepEqual(errors, []);
});

test("the offline graph probe waits for the collection to bind and load its item tree", async () => {
	const collectionsView = { itemTreeView: null };
	const itemsView = { async waitForLoad() {
		assert.equal(collectionsView.itemTreeView, this);
		throw Error("Item tree load failed");
	} };
	const win = { Zotero_Tabs: {}, ZoteroPane: { itemsView, collectionsView } };
	const Zotero = {
		CitationGraph: {}, getMainWindow: () => win,
		Promise: { delay() { collectionsView.itemTreeView = itemsView; } }
	};
	const checkGraph = vm.runInNewContext(fs.readFileSync("scripts/zotero/probe.js", "utf8") + "\ncheckGraph", { Zotero });
	await assert.rejects(checkGraph(), /Item tree load failed/);
});
