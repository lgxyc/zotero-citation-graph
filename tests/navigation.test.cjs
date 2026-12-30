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

test("item navigation selects the existing tab for the same scope and window", async () => {
	const { win, plugin, item } = fixture();
	const selected = [], messages = [];
	plugin.post = (frame, message) => messages.push({ ...message });
	win.Zotero_Tabs = { select: id => selected.push(id) };
	plugin.openGraph = () => assert.fail("unexpected duplicate tab");
	plugin._tabs.set("library", { win, host: { scope: { type: "library", libraryID: 1 } } });
	plugin._tabs.set("search", { win, host: { scope: { type: "search", id: 8 } } });
	await plugin.openGraphForItem(item);
	assert.deepEqual(selected, ["search"]);
	assert.deepEqual(messages, [{ cg: "focus", focusID: "42" }]);
});

test("an item link pins the latest requested paper when graph loading finishes", async () => {
	const source = fs.readFileSync(path.join(__dirname, "../content/graph.js"), "utf8");
	const graph = vm.runInNewContext(source.replace("const page = mode", "return Full; const page = mode"), {
		location: { hash: "" }
	});
	const pinned = [];
	graph.el = { scopes: {}, panel: {} };
	graph.host = { getGraph: async () => "{}" };
	graph.setGraph = () => { graph.byID = new Map([["42", { id: "42" }], ["43", { id: "43" }]]); };
	graph.pin = node => pinned.push(node.id);
	const loading = graph.load();
	graph.focusPaper("42");
	graph.focusPaper("43");
	await loading;
	graph.focusPaper("42");
	await graph.refresh();
	assert.deepEqual(pinned, ["43", "42"]);
});

test("graph comparison starts from the pinned paper and retains the selection for a retry", async () => {
	const source = fs.readFileSync("content/graph.js", "utf8");
	const graph = vm.runInNewContext(source.replace("const page = mode", "return Full; const page = mode"), {
		location: { hash: "" }, clearTimeout
	});
	const controls = {};
	const research = { querySelector: key => controls[key] ||= { setAttribute() {} } };
	graph.el = { research, sidebar: {}, card: {} };
	graph.nodes = [{ id: "1", title: "Atlas" }, { id: "2", title: "Nova" }];
	graph.byID = new Map(graph.nodes.map(node => [node.id, node]));
	graph.state.pinned = graph.nodes[0];
	graph.paint = () => {};
	let available = false;
	graph.host = {
		openResearch(mode, ids) {
			assert.equal(mode, "compare");
			assert.deepEqual([...ids], ["1", "2"]);
			return available;
		}
	};
	graph.toggleComparison();
	assert.ok(controls["#ask-compare"].disabled);
	graph.toggleComparison(graph.nodes[1]);
	assert.equal(controls["#ask-compare"].disabled, false);
	await graph.askResearch("compare");
	assert.equal(controls["[role=alert]"].hidden, false);
	available = null;
	await graph.askResearch("compare");
	assert.equal(controls["[role=alert]"].hidden, true);
	assert.equal(graph.state.comparison.size, 2);
	graph.toggleComparison(graph.nodes[1]);
	assert.equal(controls["#ask-compare"].disabled, true);
	graph.toggleComparison(graph.nodes[1]);
	available = true;
	await graph.askResearch("compare");
	assert.equal(graph.state.comparison, null);
	assert.equal(graph.state.pinned, graph.nodes[0]);
	assert.equal(controls["#ask-related"].hidden, false);
});
