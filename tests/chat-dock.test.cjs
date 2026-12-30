const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

function fixture() {
	const opened = [], notices = [];
	const Notices = { show: (_, text) => notices.push(text) };
	const Zotero = { Items: { get: id => ({ id }) }, Reader: { getByTabID: () => ({ itemID: 3 }) } };
	const PaperChat = { open: (_, pdf) => opened.push(pdf.id) };
	const dock = vm.runInNewContext(readFileSync("src/chat-dock.js", "utf8") + "\nChatDock", { Zotero, PaperChat, Notices });
	const win = {
		Zotero_Tabs: { selectedID: "graph", selectedType: "citationgraph" },
		ZoteroPane: { getSelectedItems: () => [{ id: 1 }] }
	};
	const host = { chatItemID: "2" };
	const plugin = { _tabs: new Map([["graph", { host }]]), localPDF: async item => item };
	return { dock, win, host, plugin, opened, notices };
}

test("chat follows the selected graph node, open reader or single library item", async () => {
	const { dock, win, host, plugin, opened, notices } = fixture();
	await dock.open(win, plugin);
	host.chatItemID = null;
	await dock.open(win, plugin);
	assert.equal(notices.length, 1);
	win.Zotero_Tabs = { selectedID: "reader", selectedType: "reader" };
	await dock.open(win, plugin);
	win.Zotero_Tabs = { selectedID: "zotero-pane", selectedType: "library" };
	await dock.open(win, plugin);
	win.ZoteroPane.getSelectedItems = () => [{ id: 1 }, { id: 2 }];
	await dock.open(win, plugin);
	assert.deepEqual(opened, [2, 3, 1]);
	assert.equal(notices.length, 2);
});

test("an attachment arriving after graph selection or tab change cannot open a stale chat", async () => {
	const { dock, win, host, plugin, opened } = fixture();
	const first = dock.open(win, plugin);
	host.chatItemID = "4";
	await first;
	const second = dock.open(win, plugin);
	win.Zotero_Tabs.selectedID = "reader";
	await second;
	assert.deepEqual(opened, []);
});

test("library comparison ignores a stale PDF when the second selected paper changes", async () => {
	const { dock, win, plugin, notices } = fixture();
	win.Zotero_Tabs = { selectedID: "zotero-pane", selectedType: "library" };
	const paper = id => ({ id, libraryID: 1, isRegularItem: () => true });
	let selection = [paper(1), paper(2)];
	win.ZoteroPane.getSelectedItems = () => selection;
	let comparisons = 0;
	plugin.openResearch = async (owner, mode, items, current) => {
		assert.equal(owner, win);
		assert.equal(mode, "compare");
		assert.equal(selection, items);
		await Promise.resolve();
		if (!current()) return false;
		comparisons++;
		return true;
	};
	const first = dock.open(win, plugin);
	selection = [paper(1), paper(3)];
	await first;
	assert.equal(comparisons, 0);
	await dock.open(win, plugin);
	assert.equal(comparisons, 1);
	assert.deepEqual(notices, []);
});

test("only the latest dock request can report an error or open a panel", async () => {
	const { dock, win, host, plugin, opened, notices } = fixture();
	plugin.localPDF = async () => { throw Error("读取失败"); };
	const stale = dock.open(win, plugin);
	host.chatItemID = "4";
	await stale;
	assert.deepEqual(notices, []);
	await assert.rejects(dock.open(win, plugin), /读取失败/);
	plugin.localPDF = async item => item;
	await Promise.all([dock.open(win, plugin), dock.open(win, plugin)]);
	assert.deepEqual(opened, [4]);
});
