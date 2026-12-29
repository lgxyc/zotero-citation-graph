const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("bootstrap connects the PDF toolbar and selection actions in a single plugin scope", async () => {
	const listeners = new Map(), errors = [];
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
		getMainWindows: () => []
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
	assert.ok(listeners.get("renderToolbar").includes(context.ResearchNotes.toolbar));
	assert.ok(listeners.get("renderToolbar").includes(context.ReaderElements.toolbar));
	assert.ok(listeners.get("renderToolbar").includes(context.BilingualReader.toolbar));
	const buttons = [];
	const element = () => ({ style: {}, setAttribute() {}, append() {}, prepend() {}, addEventListener() {} });
	const event = {
		doc: { createElement: element, createElementNS: element }, reader: { itemID: pdf.id },
		params: { annotation: { text: "Sample result", position: { pageIndex: 4, rects: [[12, 22, 72, 80]] } } },
		append: button => buttons.push(button.textContent)
	};
	for (const handler of listeners.get("renderTextSelectionPopup")) await handler(event);
	assert.deepEqual(buttons, ["询问 Codex", "翻译选区", "摘入笔记"]);
	context.shutdown();
	assert.equal(Zotero.CitationGraph, undefined);
	assert.deepEqual(errors, []);
});
