const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const search = { id: 7, libraryID: 1, name: "Topic", search: async () => [1, 2, 3, 4] };
const empty = { ...search, id: 8, name: "Empty", search: async () => [] };
const searches = [search, empty, { ...search, id: 9, deleted: true }];
const items = [1, 2, 3, 4].map(id => ({ id, libraryID: 1, deleted: id === 4, isRegularItem: () => id !== 3 }));
const child = { id: 3, name: "Child", libraryID: 1, getChildItems: () => [2], getChildCollections: () => [] };
const parent = { ...child, id: 7, name: "Parent", getChildItems: () => [1], getChildCollections: () => [child] };
const Zotero = {
	getActiveZoteroPane: () => ({ getSelectedSavedSearch: () => search }),
	Libraries: { get: () => ({ name: "Library" }) },
	Searches: { getAll: async () => searches, get: id => searches.find(s => s.id === id) },
	Collections: { getByLibrary: () => [parent], get: id => id === child.id ? child : parent },
	Items: {
		get: ids => ids.map(id => items[id - 1]),
		getAsync: async ids => Zotero.Items.get(ids),
		getAll: async () => items,
		loadDataTypes: async () => {}
	},
	Prefs: { get: () => undefined, set: () => {} }
};
const PaperChat = { open() { return true; } };
const Notices = { show() {} };
const PaperDiscovery = { session() {} };
const pluginSources = ["content/reading.js", "src/plugin.js"].map(file => fs.readFileSync(path.join(__dirname, "..", file), "utf8"));
const plugin = vm.runInNewContext(pluginSources.join("\n") + "\nCitationGraph", {
	Zotero, PaperChat, Notices, ParallelReader: { selection() {} }, PaperDiscovery, CitationGraphResolver: { buildEdges: () => [] }
});
plugin.nodeOf = (item, group) => ({ id: item.id, group });

test("use saved searches for both the context menu and Tools", async () => {
	const scope = plugin.scopeForRows([{ ref: search, isSearch: () => true }]);
	assert.equal(scope.type, "search");
	assert.deepEqual(scope, plugin.scopeForSelection());
	const result = await plugin.collectScope(scope);
	assert.deepEqual(result.items.map(i => i.id), [1, 2]);
	assert.equal(result.groupOf.get(1), search.name);
});

test("switching scope updates the tab and refreshes the chosen scope", async () => {
	let title;
	const host = plugin.makeHost({ scope: { type: "items", itemIDs: [1], libraryID: 1 }, libraryID: 1, rename: value => { title = value; } });
	const read = async key => JSON.parse(await host.getGraph(key));
	assert.deepEqual((await read()).choices.map(c => c.key), ["library", "items", "search:7", "search:8", "collection:7", "collection:3"]);
	assert.equal((await read("search:7")).nodes.length, 2);
	assert.equal(title, "Topic");
	assert.equal((await read("search:8")).nodes.length, 0);
	await assert.rejects(read("search:9"));
	assert.equal((await read()).current, "search:8");
	assert.equal((await read("collection:7")).nodes.length, 2);
	await read("collection:3");
	assert.deepEqual((await read()).nodes.map(node => node.id), [2]);
	assert.equal((await read("items")).nodes.length, 1);
	assert.equal((await read("library")).nodes.length, 2);
});

test("translate recent searches without changing custom names", () => {
	assert.equal(plugin.searchLabel("Recent Modified"), "最近修改");
	assert.equal(plugin.searchLabel("Rencent Added"), "最近添加");
	assert.equal(plugin.searchLabel("Research"), "Research");
});

test("all Zotero menus and item pane strings have Chinese translations", () => {
	const entries = locale => fs.readFileSync(path.join(__dirname, "../locale", locale, "citation-graph.ftl"), "utf8")
		.split("\n").filter(line => line.trim() && !line.startsWith("#"));
	const zh = entries("zh-CN");
	const keys = lines => lines.map(line => line.split("=")[0].trim());
	assert.deepEqual(keys(zh), keys(entries("en-US")));
	for (const line of zh.filter(line => line.trim().startsWith("."))) assert.match(line, /\p{Script=Han}/u);
});

test("full and ego hosts expose local graphs without citation fetching or cache deletion", async () => {
	const instance = Object.create(plugin);
	instance.log = () => {};
	instance.ensureEgoFrame = () => ({});
	let ego;
	instance.attachHost = (_, host) => { ego = host; };
	await instance.renderEgo({}, items[0]);
	const full = instance.makeHost({ scope: { type: "library", libraryID: 1 }, libraryID: 1 });
	for (const host of [full, ego]) {
		assert.equal(typeof host.getGraph, "function");
		assert.equal("openURL" in host, false);
		assert.equal("fetch" in host, false);
		assert.equal("fetchItem" in host, false);
	}
	for (const method of ["fetchScope", "fetchForSelection", "fetchItems", "clearCache"]) {
		assert.equal(method in plugin, false);
	}
});

test("display settings survive opening a new graph and do not change the graph data", async t => {
	const prefs = new Map();
	t.mock.method(Zotero.Prefs, "get", name => prefs.get(name));
	t.mock.method(Zotero.Prefs, "set", (name, value) => prefs.set(name, value));
	const open = () => plugin.makeHost({ scope: { type: "library", libraryID: 1 }, libraryID: 1 });
	const host = open();
	const before = JSON.parse(await host.getGraph());
	const settings = { layout: "timeline", arrows: false, size: 1.75, distance: 255, center: 0, opacity: 100 };
	host.saveDisplay({ ...settings, layout: "force" });
	open().saveDisplay({ shared: false });
	host.saveDisplay({ layout: "timeline" });
	settings.shared = false;
	const after = JSON.parse(await open().getGraph());
	assert.deepEqual(JSON.parse(after.display), settings);
	assert.deepEqual(after, { ...before, generated: after.generated, display: JSON.stringify(settings) });
	assert.deepEqual([...prefs.keys()], ["citationgraph.display"]);
});

test("open only an available PDF of a paper in the current graph, in Zotero reader order", async t => {
	const paper = { ...items[0], getBestAttachments: async () => attachments };
	const pdf = (id, exists) => ({ id, isPDFAttachment: () => true, fileExists: async () => exists });
	const attachments = [{ isPDFAttachment: () => false }, pdf(10, false)];
	const opened = [];
	const instance = Object.create(plugin);
	instance.buildGraph = async () => ({ nodes: [{ id: "1" }] });
	t.mock.method(Zotero.Items, "getAsync", async id => {
		assert.equal(id, 1);
		return paper;
	});
	const host = instance.makeHost({ scope: { type: "library", libraryID: 1 }, libraryID: 1 });
	const chat = t.mock.method(PaperChat, "open");
	const win = {};
	Zotero.getMainWindow = () => win;
	t.after(() => { delete Zotero.getMainWindow; });
	await host.getGraph();
	assert.equal(await host.openPDF("1"), false);
	assert.equal(await host.openChat("1"), false);
	attachments.push(pdf(11, true), pdf(12, true));
	Zotero.Reader = { open: async id => opened.push(id) };
	t.after(() => { delete Zotero.Reader; });
	assert.equal(await host.openPDF("1"), true);
	assert.equal(await host.openChat("1"), true);
	paper.deleted = true;
	assert.equal(await host.openPDF("1"), false);
	paper.deleted = false;
	paper.libraryID = 2;
	assert.equal(await host.openPDF("1"), false);
	assert.equal(await host.openChat("1"), false);
	paper.libraryID = 1;
	instance.buildGraph = async () => ({ nodes: [] });
	await host.getGraph();
	assert.equal(await host.openPDF("1"), false);
	assert.deepEqual(opened, [11]);
	assert.equal(await host.openChat("1"), false);
	assert.deepEqual(chat.mock.calls.map(call => [...call.arguments]), [[win, attachments[2], ""]]);
});

test("reader chat only appears for selected text in the displayed PDF", async t => {
	const attachment = { isPDFAttachment: () => true, fileExists: async () => true };
	t.mock.method(Zotero.Items, "get", id => id === 42 ? attachment : null);
	const win = {};
	const notice = t.mock.method(Notices, "show");
	Zotero.getMainWindow = () => win;
	t.after(() => { delete Zotero.getMainWindow; });
	const chat = t.mock.method(PaperChat, "open");
	const buttons = [];
	const element = tag => ({
		tag, style: {},
		setAttribute(name, value) { this[name] = value; },
		addEventListener(type, fn) { this[type] = fn; },
		prepend(node) { this.firstChild = node; },
		append(node) { this.lastChild = node; }
	});
	const doc = { createElement: element, createElementNS: (_, tag) => element(tag) };
	const event = {
		doc, reader: { itemID: 42 },
		append(button) {
			buttons.push(button);
			assert.equal(button["data-tabstop"], "1");
			assert.equal(button.className, "toolbar-button wide-button");
			assert.equal(button.style.width, "100%");
		}
	};
	plugin.renderSelectionPopup(event);
	const annotation = { text: "  Selected text  ", position: { pageIndex: 7 } };
	plugin.renderSelectionPopup({ ...event, params: { annotation } });
	plugin.renderSelectionPopup({ ...event, params: { annotation: { text: "  " } } });
	plugin.renderSelectionPopup({ ...event, reader: {}, params: { annotation: { text: "Selected text" } } });
	assert.deepEqual(buttons.map(button => button.textContent), ["询问 Codex"]);
	assert.equal(buttons[0].firstChild.tag, "svg");
	assert.equal(buttons[0].firstChild["aria-hidden"], "true");
	await buttons[0].click();
	attachment.deleted = true;
	await buttons[0].click();
	assert.deepEqual([...notice.mock.calls[0].arguments], [win, "本地未找到这篇论文的 PDF。"]);
	assert.deepEqual(chat.mock.calls.map(call => [...call.arguments]), [[win, attachment, "Selected text"]]);
});

test("PDF comments require confirmation and remain bound to their original session and rectangles", async t => {
	const attachment = { id: 42, isPDFAttachment: () => true, fileExists: async () => true };
	t.mock.method(Zotero.Items, "get", () => attachment);
	const win = {};
	Zotero.getMainWindow = () => win;
	PaperChat.panel = { attachment, active: "one" };
	t.after(() => { delete Zotero.getMainWindow; delete PaperChat.panel; });
	const chat = t.mock.method(PaperChat, "open");
	const notice = t.mock.method(Notices, "show");
	let popup;
	function append(node) {
		popup = node;
		node.isConnected = true;
	}
	function element() {
		return {
			style: {}, children: [], value: "",
			setAttribute() {}, prepend() {},
			append(node) { this.children.push(node); },
			addEventListener(name, fn) { this[name] = fn; },
			replaceWith(node) { this.isConnected = false; append(node); }
		};
	}
	const doc = { createElement: element, createElementNS: element };
	const position = { pageIndex: 2, rects: [[1, 3, 4, 7]], nextPageRects: [[2, 3, 4, 8]] };
	const reader = { itemID: 42, _internalReader: { _lastView: { clearSelection: t.mock.fn() } } };
	plugin.renderSelectionPopup({ reader, doc, params: { annotation: { text: "exact words", position } }, append });
	const ask = popup;
	ask.click();
	const [input, cancel] = popup.children;
	assert.equal(input.placeholder, "添加可选评论…");
	input.keydown({ key: "Enter", isComposing: true });
	cancel.click();
	assert.equal(popup, ask);
	assert.equal(chat.mock.callCount(), 0);
	ask.click();
	PaperChat.panel.active = "two";
	await popup.children[2].click();
	assert.equal(chat.mock.callCount(), 0);
	assert.match(notice.mock.calls[0].arguments[1], /切换/);
	ask.click();
	popup.children[0].value = " Per passage? ";
	position.rects[0][0] = 100;
	await popup.children[2].click();
	assert.deepEqual(structuredClone(chat.mock.calls[0].arguments[2]), {
		kind: "pdf", text: "exact words", comment: "Per passage?",
		position: { pageIndex: 2, rects: [[1, 3, 4, 7]], nextPageRects: [[2, 3, 4, 8]] }
	});
	assert.equal(reader._internalReader._lastView.clearSelection.mock.callCount(), 1);
	ask.click();
	await popup.children[2].click();
	assert.equal(chat.mock.calls[1].arguments[2].comment, "");
});

test("opening a saved search runs it once and refreshing runs it again", async () => {
	const instance = Object.create(plugin);
	const scope = { type: "search", id: 7 };
	let reads = 0;
	instance.collectScope = async selected => {
		reads++;
		return plugin.collectScope(selected);
	};
	instance._tabs = new Map();
	instance.createFrame = () => ({ setAttribute() {} });
	instance.whenLoaded = async () => {};
	instance.attachHost = () => {};
	await instance.openGraph(scope, {
		Zotero_Tabs: { add: () => ({ id: 1, container: { appendChild() {} } }) }
	});
	const host = instance._tabs.get(1).host;
	await host.getGraph();
	assert.equal(reads, 1);
	await host.getGraph();
	assert.equal(reads, 2);
});

test("only the active graph selection owns chat and changing it clears the previous paper", async t => {
	const instance = Object.create(plugin);
	instance._tabs = new Map();
	instance.buildGraph = async () => ({ nodes: [{ id: "1" }, { id: "2" }] });
	const host = instance.makeHost({ scope: { type: "library", libraryID: 1 }, libraryID: 1 });
	await host.getGraph();
	host.focusChatItem("999");
	assert.equal(host.chatItemID, null);
	host.focusChatItem("1");
	assert.equal(host.chatItemID, "1");
	instance._tabs.set("graph", { host });
	const win = { Zotero_Tabs: { selectedID: "graph" } };
	PaperChat.panel = { frame: { ownerGlobal: win } };
	PaperChat.panel.close = t.mock.fn();
	t.after(() => {
		delete PaperChat.panel;
	});
	host.focusChatItem("1");
	assert.equal(PaperChat.panel.close.mock.callCount(), 0);
	host.focusChatItem("2");
	assert.equal(PaperChat.panel.close.mock.callCount(), 1);
	assert.equal(host.chatItemID, "2");
	win.Zotero_Tabs.selectedID = "reader";
	host.focusChatItem(null);
	assert.equal(host.chatItemID, null);
	assert.equal(PaperChat.panel.close.mock.callCount(), 1);
});

test("research stays within the current graph, uses the first local PDF and rejects stale requests", async t => {
	const instance = Object.create(plugin);
	const win = { Zotero_Tabs: { selectedID: "graph" } };
	Zotero.getMainWindow = () => win;
	t.after(() => { delete Zotero.getMainWindow; });
	instance.buildGraph = async () => ({ nodes: [{ id: "1" }, { id: "2" }] });
	const host = instance.makeHost({ scope: { type: "library", libraryID: 1 }, libraryID: 1 });
	instance._tabs = new Map([["graph", { host }]]);
	const chat = t.mock.method(PaperChat, "open");
	instance.localPDF = async item => item.id === 2 ? { id: 202 } : null;
	await host.getGraph();
	for (const ids of [["1"], ["2", "2"], ["1", "3"], ["1", 2], null]) {
		assert.equal(await host.openResearch("compare", ids), false);
	}
	assert.equal(await host.openResearch("related"), false);
	assert.equal(await host.openResearch("other"), false);
	assert.equal(chat.mock.callCount(), 0);
	assert.equal(await host.openResearch("compare", ["1", "2"]), true);
	assert.equal(await host.openResearch("scope", ["3"]), true);
	host.focusChatItem("2");
	assert.equal(await host.openResearch("related"), true);
	const options = chat.mock.calls.map(call => {
		const [owner, attachment, selection, options] = call.arguments;
		assert.equal(owner, win);
		assert.equal(attachment.id, 202);
		assert.equal(selection, "");
		assert.ok(options.prompt);
		return options;
	});
	assert.deepEqual([...options[0].ids], [1, 2]);
	assert.deepEqual([...options[1].ids], [1, 2]);
	assert.equal(options[2].related, true);
	instance.localPDF = async () => {
		await host.getGraph();
		return { id: 202 };
	};
	assert.equal(await host.openResearch("scope"), null);
	win.Zotero_Tabs.selectedID = "reader";
	assert.equal(await host.openResearch("scope"), null);
	assert.equal(chat.mock.callCount(), 3);
});

test("collection traversal preserves item order and assigns overlapping papers alphabetically in one pass", async t => {
	const later = { ...child, name: "Z", getChildItems: t.mock.fn(() => [2, 1]) };
	const first = { ...child, name: "A", getChildItems: t.mock.fn(() => [1]) };
	t.mock.method(Zotero.Collections, "get", () => ({
		...parent, getChildItems: () => [], getChildCollections: () => [later, first]
	}));
	const result = await plugin.collectScope({ type: "collection", id: parent.id });
	assert.deepEqual(Array.from(result.items, item => item.id), [2, 1]);
	assert.equal(result.groupOf.get(1), "A");
	assert.equal(result.groupOf.get(2), "Z");
	for (const c of [later, first]) assert.equal(c.getChildItems.mock.callCount(), 1);
	t.mock.method(Zotero.Collections, "getByLibrary", () => [later, first]);
	const ego = await plugin.buildEgoGraph(items[0]);
	assert.deepEqual(Array.from(ego.groups, g => g.name), ["A"]);
	assert.equal(later.getChildItems.mock.callCount(), 1);
});

test("discovery results survive a failed scope switch but expire on success and tab close", async t => {
	const session = Object.assign(() => "results", { cancel: t.mock.fn() });
	t.mock.method(PaperDiscovery, "session", () => session);
	const instance = Object.create(plugin);
	const host = instance.makeHost({ scope: { type: "library", libraryID: 1 }, libraryID: 1, rename() {} });
	instance._tabs = new Map([["graph", { host }]]);
	await host.getGraph();
	assert.equal(host.discover("daily"), "results");
	await assert.rejects(host.getGraph("search:9"));
	assert.equal(session.cancel.mock.callCount(), 0);
	await host.getGraph("search:7");
	assert.equal(session.cancel.mock.callCount(), 1);
	instance.closeGraph("graph");
	assert.equal(session.cancel.mock.callCount(), 2);
	assert.equal(instance._tabs.size, 0);
});

test("full text lookup uses eligible saved records and respects library file permissions", async t => {
	const library = { libraryID: 1, editable: true, filesEditable: false };
	t.mock.method(Zotero.Libraries, "get", () => library);
	const add = t.mock.fn();
	Zotero.Attachments = { addAvailableFiles: add, canFindFileForItem: item => item.id !== 1 };
	t.after(() => { delete Zotero.Attachments; });
	await assert.rejects(plugin.findImportedFiles(items), /不允许添加附件/);
	library.filesEditable = true;
	assert.equal(await plugin.findImportedFiles([items[0]]), false);
	assert.equal(await plugin.findImportedFiles([...items, { ...items[1], libraryID: 2 }]), true);
	assert.equal(add.mock.callCount(), 1);
	assert.deepEqual(add.mock.calls[0].arguments[0], [items[1]]);
});

test("reading a saved batch keeps all selected sources and seeds an editable full-text prompt", async t => {
	const instance = Object.create(plugin);
	const win = {};
	const chat = t.mock.method(PaperChat, "open");
	instance.localPDF = async () => null;
	assert.equal(await instance.readImported(win, items.slice(0, 2)), false);
	instance.localPDF = async item => item.id === 2 ? { id: 88 } : null;
	assert.equal(await instance.readImported(win, [items[0], { ...items[1], libraryID: 2 }]), false);
	assert.equal(await instance.readImported(win, items.slice(0, 2)), true);
	assert.equal(await instance.readImported(win, [items[1]]), true);
	assert.equal(chat.mock.callCount(), 2);
	const [, pdf, , seed] = chat.mock.calls[0].arguments;
	assert.equal(pdf.id, 88);
	assert.deepEqual([...seed.ids], [1, 2]);
	assert.equal(seed.task, undefined);
	assert.match(seed.prompt, /逐篇/);
	assert.match(chat.mock.calls[1].arguments[3].prompt, /精读/);
});

test("import waits for an actual comparison draft and can retry after a busy main or side turn", async () => {
	const script = ["src/paper-chat.js", "src/plugin.js"].map(f => fs.readFileSync(f, "utf8")).join("\n");
	const { chat, graph } = vm.runInNewContext(script + "\n({ chat: PaperChat, graph: CitationGraph })", { Zotero });
	graph.localPDF = async () => ({ id: 17 });
	const prior = { draft: { text: "keep this" } };
	const panel = {
		frame: { ownerGlobal: { focus() {} } }, selection: "previous", current: prior, sideTurns: new Map(),
		fail(error) { this.error = error.message; }, render() {},
		async seed(seed) { this.current = { draft: { text: seed.prompt } }; }
	};
	chat.windows.set(17, panel);
	const open = () => graph.readImported({}, items.slice(0, 2));
	panel.turn = {};
	await assert.rejects(open(), /回答结束/);
	panel.turn = null;
	panel.sideTurns.set("branch", {});
	await assert.rejects(open(), /回答结束/);
	assert.equal(panel.selection, "previous");
	assert.equal(panel.current, prior);
	panel.sideTurns.clear();
	assert.equal(await open(), true);
	assert.match(panel.current.draft.text, /逐篇/);
	assert.equal(prior.draft.text, "keep this");
	panel.seed = async () => { panel.closed = true; };
	assert.equal(await open(), null);
});

test("comparison with no local files opens an abstract draft only for records containing abstracts", async t => {
	const instance = Object.create(plugin);
	const records = items.slice(0, 2).map(i => ({ ...i, getField: () => "" }));
	instance.localPDF = async () => null;
	const chat = t.mock.method(PaperChat, "open");
	const compare = () => instance.openResearch({}, "compare", records, () => true);
	assert.equal(await compare(), false);
	records[1].getField = key => key === "abstractNote" ? "A field study." : "";
	assert.equal(await compare(), true);
	const [, primary, , seed] = chat.mock.calls[0].arguments;
	assert.equal(primary, records[0]);
	assert.equal(seed.task, undefined);
	assert.match(seed.prompt, /仅根据摘要/);
	assert.deepEqual([...seed.ids], [1, 2]);
	assert.equal(await instance.readImported({}, records), false);
});
