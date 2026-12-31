/* global window, CitationGraph, PaperPanel, PaperChat */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { join } = require("node:path");

module.exports = async function readingFlow(browser) {
	const page = await browser.newPage({ viewport: { width: 900, height: 720 } });
	page.setDefaultTimeout(4500);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(pathToFileURL("content/graph.html").href + "#full");
	for (const file of ["import", "discovery", "sources", "chat-dock", "paper-chat", "plugin"]) {
		await page.addScriptTag({ path: "src/" + file + ".js" });
	}
	await page.evaluate(async () => {
		const records = [];
		const articles = ["Fjord", "Lagoon", "Marsh"].map((title, i) => ({
			paper: { id: "2502.0000" + i, title, summary: "Observations from " + title, authors: [{ name: "A. Sample" }] }
		}));
		// Window and persistence adapters stand in for the Zotero desktop, never a real profile.
		window.ZoteroPane = {
			getSelectedLibraryID: () => 1, getSelectedCollection: () => null, getSelectedItems: () => []
		};
		window.openDialog = () => {
			const popup = window.open("about:blank", "_blank");
			return {
				document: popup.document, close: () => popup.close(), focus: () => popup.focus(),
				addEventListener: (type, callback) => {
					if (type === "load") window.setTimeout(callback, 0);
				}
			};
		};
		window.Zotero = {
			CitationGraph, getMainWindow: () => window, Prefs: { get() {} },
			Libraries: { get: () => ({ name: "Coast", libraryID: 1, editable: true, filesEditable: true }) },
			HTTP: { request: async () => ({ responseText: JSON.stringify(articles) }) },
			Collections: { getByLibrary: () => [] }, Utilities: { randomString: () => "SESSION1" },
			Items: { getAll: async () => records, getAsync: async ids => records.filter(item => ids.includes(item.id)) },
			DB: { executeTransaction: callback => callback() },
			Item: class {
				isRegularItem() { return true; }
				getField(name) { return this.data[name] || ""; }
				fromJSON(data) { this.data = data; }
				save() { this.id = records.push(this); this.key = "ITEM" + this.id; }
				getBestAttachments() { return this.pdf ? [this.pdf] : []; }
			},
			Attachments: {
				canFindFileForItem: item => !item.pdf,
				addAvailableFiles(items) {
					for (const item of items) item.pdf = {
						id: item.id + 30, key: "PDF" + item.id, libraryID: 1, parentID: item.id, parentItem: item,
						isPDFAttachment: () => true, fileExists: async () => true
					};
				}
			}
		};
		window.CodexClient = class {
			models() { return [{ id: "offline", efforts: ["low"], defaultEffort: "low" }]; }
			ask({ prompt }) {
				const { papers } = JSON.parse(prompt.split("\n").at(-1));
				return JSON.stringify(papers.map(paper => ({ id: paper.id, assessment: "Local fixture", quote: paper.abstract })));
			}
			close() {}
		};
		window.IOUtils = { exists: async () => false, makeDirectory() {}, writeUTF8(_, data) { window.snapshot = JSON.parse(data); } };
		window.PathUtils = { join: () => "", parent: () => "" };
		window.Zotero_Tabs = { selectedID: "library", selectedType: "library" };
		window.ZoteroPane.getSelectedItems = () => records;
		Object.assign(window.ChatDock, { mount() {}, side() {}, unmount() {} });
		PaperPanel.prototype.dockFrame = () => ({});
		PaperPanel.prototype.bind = async () => {};
		PaperPanel.prototype.post = message => { window.chatState = message; };
		window.saved = () => records.map(item => item.getField("title"));
		CitationGraph.scopeOptions = async () => [];
		CitationGraph.buildGraph = async () => ({ name: "Coast", groups: [], edges: [], nodes: [] });
		await window.CitationGraphPage.start(CitationGraph.makeHost({ scope: { type: "library", libraryID: 1 }, libraryID: 1 }));
	});
	const capture = async (view, name) => {
		if (process.env.RESEARCH_EVIDENCE) await view.screenshot({ path: join(process.env.RESEARCH_EVIDENCE, name + ".png") });
	};
	await page.locator("#discover").click();
	const dialog = page.locator("#discovery");
	await dialog.locator("#kind").selectOption("popular");
	await dialog.locator("#query").click();
	const boxes = dialog.locator("article input[type=checkbox]");
	for (const i of [0, 1, 2]) await boxes.nth(i).check();
	await dialog.locator("#compare").click();
	await dialog.locator("#send").click();
	await dialog.getByText(/Local fixture/).first().waitFor();
	await capture(page, "screen-before-import");
	assert.deepEqual(await page.evaluate(() => window.saved()), []);
	await boxes.nth(1).uncheck();
	const popup = page.waitForEvent("popup");
	await dialog.locator("#collect").click();
	const preview = await popup;
	preview.setDefaultTimeout(4000);
	preview.on("pageerror", error => errors.push(error.message));
	await preview.locator("article").nth(1).waitFor();
	assert.equal(await preview.locator("article").count(), 2);
	assert.equal(await preview.getByRole("button", { name: "继续精读" }).isVisible(), false);
	await capture(preview, "confirm-records");
	await assert.rejects(page.evaluate(() => CitationGraph.openPaperImport("10.9999/example")), /导入窗口/);
	assert.equal(await preview.locator("article").count(), 2);
	await preview.getByText("确认保存").click();
	await preview.getByRole("button", { name: "继续精读" }).click();
	await preview.getByText(/尚无可用的本地 PDF/).waitFor();
	await page.evaluate(() => window.ChatDock.open(window, CitationGraph));
	const initial = await page.evaluate(() => window.chatState);
	assert.equal(initial.draft.task, undefined);
	assert.equal(initial.sources.length, 1);
	assert.equal(initial.sources[0].missingPDF, true);
	const screening = await browser.newPage({ viewport: { width: 400, height: 610 } });
	await screening.goto(pathToFileURL("content/chat.html").href);
	await screening.evaluate(state => window.postMessage(state, "*"), initial);
	await screening.locator("#sourceChips").getByText("Marsh", { exact: true }).waitFor({ timeout: 3000 });
	assert.match(await screening.locator("#question").inputValue(), /仅根据摘要/);
	assert.equal(await screening.getByRole("button", { name: "取消本次任务" }).count(), 0);
	await capture(screening, "library-abstract-draft");
	await preview.getByText("查找可用全文", { exact: true }).click();
	await page.evaluate(() => PaperChat.windows.set(31, { turn: {}, sideTurns: new Map() }) && true);
	await preview.getByRole("button", { name: "继续精读" }).click();
	await preview.getByText(/当前回答结束/).waitFor();
	assert.ok(await preview.getByRole("button", { name: "继续精读" }).isEnabled());
	await capture(preview, "busy-retry");
	await page.evaluate(() => PaperChat.windows.delete(31));
	await preview.getByRole("button", { name: "继续精读" }).click();
	await page.waitForFunction(() => window.chatState?.sources?.[0]?.key === "PDF2");
	const { saved, state, session } = await page.evaluate(() => ({
		saved: window.saved(), state: window.chatState, session: window.snapshot.sessions[0]
	}));
	assert.deepEqual(saved, ["Fjord", "Marsh"]);
	assert.equal(session.draft.task, undefined);
	assert.equal(session.messages.length, 0);
	assert.equal(session.sources[0].key, "PDF2");
	const chat = await browser.newPage({ viewport: { width: 400, height: 610 } });
	chat.setDefaultTimeout(4000);
	await chat.goto(pathToFileURL("content/chat.html").href);
	await chat.evaluate(state => window.postMessage(state, "*"), state);
	await chat.locator("#sourceChips").getByText("Marsh", { exact: true }).waitFor();
	assert.match(await chat.locator("#question").inputValue(), /逐篇/);
	assert.equal(await chat.getByRole("button", { name: "取消本次任务" }).count(), 0);
	await capture(chat, "full-text-draft");
	assert.deepEqual(errors, []);
};
