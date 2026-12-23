const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function fixture() {
	const win = {
		ZoteroPane: {
			getSelectedSavedSearch: () => ({ id: 8 }),
			getSelectedCollection: () => ({ id: 9 }),
			getSelectedLibraryID: () => 1
		}
	};
	const source = fs.readFileSync(path.join(__dirname, "../src/plugin.js"), "utf8");
	const plugin = vm.runInNewContext(source + "\nCitationGraph", { Zotero: { getMainWindow: () => win } });
	const item = { id: 42, libraryID: 1, getCollections: () => [4] };
	return { win, plugin, item };
}

test("item pane follows the current saved search, collection or library", async () => {
	const { win, plugin, item } = fixture();
	plugin.openGraph = scope => ({ ...scope });
	assert.deepEqual(await plugin.openGraphForItem(item), { type: "search", id: 8 });
	win.ZoteroPane.getSelectedSavedSearch = () => null;
	assert.deepEqual(await plugin.openGraphForItem(item), { type: "collection", id: 9 });
	win.ZoteroPane.getSelectedCollection = () => null;
	assert.deepEqual(await plugin.openGraphForItem(item), { type: "library", libraryID: 1 });
});
