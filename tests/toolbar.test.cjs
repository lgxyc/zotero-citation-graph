const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("toolbar opens the current scope, reuses matching tabs and unloads cleanly", async () => {
	const buttons = [], opened = [], selected = [];
	const spacer = { before: button => buttons.push(button) };
	const document = {
		getElementById: id => buttons.find(button => button.id === id),
		querySelector: selector => selector === "#zotero-items-toolbar > spacer"
			? spacer : document.getElementById(selector.slice(1)),
		createXULElement(tag) {
			assert.equal(tag, "toolbarbutton");
			return {
				style: { setProperty() {} },
				setAttribute(name, value) { this[name] = value; },
				addEventListener(name, handler) { this[name] = handler; },
				remove() { buttons.splice(buttons.indexOf(this), 1); }
			};
		}
	};
	let search = { id: 7 }, collection = null;
	const win = {
		document, MozXULElement: { insertFTLIfNeeded() {} },
		ZoteroPane: {
			getSelectedSavedSearch: () => search,
			getSelectedCollection: () => collection,
			getSelectedLibraryID: () => 1
		},
		Zotero_Tabs: { select: id => selected.push(id) }
	};
	const Zotero = { logError(e) { throw e; }, getMainWindow: () => win, getActiveZoteroPane: () => win.ZoteroPane };
	const src = ["import", "plugin"].map(file => fs.readFileSync(path.join(__dirname, "../src/" + file + ".js"), "utf8")).join("\n");
	const plugin = vm.runInNewContext(src + "\nCitationGraph", { Zotero, ChatDock: { register() {}, unregister() {} } });
	plugin.openGraph = async (scope, window) => {
		assert.equal(window, win);
		opened.push({ ...scope });
	};
	plugin.onMainWindowLoad(win);
	plugin.onMainWindowLoad(win);
	assert.equal(buttons.length, 1);
	assert.equal(buttons[0].id, "citation-graph-toolbar");
	await buttons[0].command();
	plugin._tabs.set("other", { win: {}, host: { scope: opened[0], cancelDiscovery() {} } });
	plugin._tabs.set("same", { win, host: { scope: opened[0], cancelDiscovery() {} } });
	await buttons[0].command();
	assert.deepEqual(selected, ["same"]);
	search = null;
	collection = { id: 7 };
	await buttons[0].command();
	collection = null;
	await buttons[0].command();
	assert.deepEqual(opened, [{ type: "search", id: 7 }, { type: "collection", id: 7 }, { type: "library", libraryID: 1 }]);
	plugin.onMainWindowUnload(win);
	assert.equal(buttons.length, 0);
	plugin.onMainWindowLoad(win);
	assert.equal(buttons.length, 1);
});
