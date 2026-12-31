/* global window, document */
const assert = require("node:assert/strict");
const { readFileSync, mkdirSync } = require("node:fs");
const { join, dirname } = require("node:path");
const { pathToFileURL } = require("node:url");
const vm = require("node:vm");

async function checkComparison(browser) {
	const page = await browser.newPage({ viewport: { width: 480, height: 780 } });
	page.setDefaultTimeout(4500);
	const errors = [], opened = [], notes = [], prompts = [], files = new Map();
	page.on("pageerror", error => errors.push(error.message));
	const papers = ["河口观测", "山地观测", "湖泊观测"].map((title, i) => ({
		id: i + 1, key: "PAPER" + i, libraryID: 1, isRegularItem: () => true,
		getField: field => ({ title, date: "2025", abstractNote: title + "的季节变化" })[field]
	}));
	const pdfs = papers.slice(0, 2).map((parentItem, i) => ({
		id: i + 10, key: "PDF" + i, libraryID: 1, parentItem, parentID: parentItem.id,
		isRegularItem: () => false, isPDFAttachment: () => true, fileExists: async () => true, attachmentHash: "sample"
	}));
	const win = {
		setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {},
		document: { createXULElement: () => ({ setAttribute() {} }) },
		PathUtils: { profileDir: "offline", join, parent: dirname },
		IOUtils: {
			exists: async key => files.has(key), readJSON: async key => JSON.parse(files.get(key)),
			makeDirectory: async () => {}, writeJSON: async () => {}, writeUTF8: async (key, value) => files.set(key, value)
		}
	};
	let serial = 0;
	const prefs = new Map([["citationgraph.commands", JSON.stringify([{ name: "旧指令", prompt: "原自定义提示词" }])]]);
	const Zotero = {
		getMainWindow: () => win, Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) }, Utilities: { randomString: () => "session" + ++serial },
		Items: {
			getAll: async () => papers, getAsync: async ids => papers.filter(item => ids.includes(item.id)),
			loadDataTypes: async () => {}, getByLibraryAndKeyAsync: async (_, key) => [...pdfs, ...papers].find(item => item.key === key)
		},
		Reader: { open: id => opened.push(id) },
		Collections: { getByLibrary: () => [] },
		CitationGraph: { regular: items => items, localPDF: async item => pdfs.find(pdf => pdf.parentID === item.id) },
		PDFWorker: { getFullText: async id => ({ text: "摘要\f" + (id === 10 ? "河口样点每周记录一次。" : "山地样点每月记录一次。"), totalPages: 2 }) }
	};
	Zotero.Libraries = { userLibraryID: 1, get: () => ({ editable: true }) };
	Zotero.Item = class {
		setNote(html) { this.html = html; }
		async saveTx() { notes.push(this); }
	};
	const code = ["../content/lib/chat/markdown-it.min", "../content/paper-markdown", "native-notes", "chat-notes", "paper-index", "sources", "chat-memory", "paper-chat"].map(name => readFileSync("src/" + name + ".js", "utf8")).join("\n");
	const { PaperPanel, PaperChat } = vm.runInNewContext(code + "\n({PaperPanel, PaperChat})", {
		Zotero, PathUtils: win.PathUtils, IOUtils: win.IOUtils, CitationGraphResolver: { yearOf: () => 2025 },
		ChatDock: { mount() {}, unmount() {} }, Passage: { open: (pdf, page, quote) => opened.push([pdf.id, page, quote]) },
		CodexClient: class {
			models() { return [{ id: "离线测试", efforts: [] }]; }
			async ask({ prompt, tool }) {
				const input = JSON.parse(prompt.split("\n").at(-1));
				prompts.push(input);
				if (input.question.startsWith("仅依据各篇摘要")) {
					for (const source of [1, 2, 3]) assert.match(await tool.call({ source, action: "abstract" }), /季节变化/);
					return "三篇摘要均涉及季节变化。摘要未说明观测频率。";
				}
				for (const source of [1, 2]) {
					await tool.call({ source, action: "read", pages: "1" });
					assert.match(await tool.call({ source, action: "read", pages: "2" }), /样点/);
				}
				await assert.rejects(tool.call({ source: 3, action: "read", pages: "1" }));
				return "河口为每周一次 [S1 p. 2]⟦河口样点每周记录一次。⟧，山地为每月一次 [S2 p. 2]⟦山地样点每月记录一次。⟧。湖泊数据不足。";
			}
			close() {}
		}
	});
	let panel, pending = Promise.resolve();
	await page.exposeFunction("host", data => {
		if (data.action !== "ready") return panel.handle(data).catch(error => errors.push(error.message));
	});
	await page.addInitScript(() => {
		window.completed = [];
		window.addEventListener("message", async ({ data }) => {
			if (data.type !== "chat") return;
			await window.host(data);
			window.completed.push(data.action);
		});
	});
	async function open() {
		await page.goto(pathToFileURL("content/chat.html").href);
		panel = new PaperPanel(win, pdfs[0], "");
		panel.bind = async () => {};
		panel.post = data => {
			pending = pending.then(() => page.evaluate(message => window.postMessage(message, "*"), data));
		};
		await panel.start(PaperChat.pending);
		await pending;
	}
	const input = page.locator("#question");
	const source = page.locator(".sources").last();
	async function add(title) {
		await input.fill("@" + title);
		await page.locator("#sourceResults .highlight").waitFor();
		await input.press("Enter");
		await page.getByRole("button", { name: "移除 " + title, exact: true }).waitFor();
	}
	async function ask(command, count) {
		await input.fill("/" + command);
		await input.press("Enter");
		await page.locator("#send").click();
		await page.locator(".sources").nth(count - 1).waitFor();
	}
	await open();
	const command = name => page.locator("#researchPanel").getByRole("button", { name, exact: true });
	await input.fill("/");
	assert.equal(await command("旧指令").getAttribute("title"), "原自定义提示词");
	await command("编辑 解释公式").click();
	await page.locator("#commandPrompt").fill("修改过的预置提示词");
	await command("保存").click();
	await command("编辑 分析实验").click();
	await command("删除").click();
	await page.waitForFunction(() => window.completed.filter(type => type === "commands").length === 2);
	await input.press("Escape");
	const saved = prefs.get("citationgraph.commands");
	await panel.handle({ action: "commands", commands: [], revision: 1 });
	assert.equal(prefs.get("citationgraph.commands"), saved);
	await add("山地观测");
	await page.getByRole("button", { name: "打开原文 山地观测" }).click();
	await page.waitForFunction(() => window.completed.includes("openSource"));
	assert.equal(opened[0], 11);
	await add("湖泊观测");
	await input.press("Backspace");
	await page.getByText("无本地 PDF", { exact: true }).waitFor({ state: "hidden" });
	await add("湖泊观测");
	await ask("摘要初筛", 1);
	assert.match(prompts[0].paper, /S3 湖泊观测/);
	assert.doesNotMatch(prompts[0].paper, /每月/);
	await ask("论文精读", 2);
	assert.doesNotMatch(prompts[1].paper, /每月/);
	assert.match(prompts[1].question, /逐篇精读全文/);
	await source.locator("summary").click();
	assert.match(await source.innerText(), /湖泊观测 无本地 PDF/);
	assert.match(await source.innerText(), /2 \/ 2 页 · 1 处引文匹配/);
	const evidence = process.env.RESEARCH_EVIDENCE;
	if (evidence) {
		mkdirSync(evidence, { recursive: true });
		await source.scrollIntoViewIfNeeded();
		await page.screenshot({ path: join(evidence, "comparison-coverage.png") });
	}
	await source.locator("section").nth(1).getByTitle("定位原文").click();
	await page.locator("#messages .note").last().click();
	await page.waitForFunction(() => window.completed.includes("note"));
	assert.deepEqual(opened.at(-1), [11, 2, "山地样点每月记录一次。"]);
	assert.equal(notes.length, 1);
	assert.equal(notes[0].parentID, undefined);
	assert.match(notes[0].html, /PDF1\?page=2/);
	assert.match(notes[0].html, /湖泊观测 无本地 PDF/);
	assert.match(notes[0].html, /山地样点每月记录一次/);
	if (evidence) {
		const preview = await browser.newPage({ viewport: { width: 590, height: 630 } });
		await preview.setContent("<h3>Chromium · 笔记 HTML 预览（虚拟数据）</h3>" + notes[0].html);
		await preview.screenshot({ path: join(evidence, "comparison-html.png") });
	}
	panel.close();
	await open();
	await page.setViewportSize({ width: 300, height: 560 });
	await page.locator(".sources").nth(1).waitFor();
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
	await page.getByRole("button", { name: "定位条目 湖泊观测" }).press("Delete");
	await page.getByText("无本地 PDF", { exact: true }).waitFor({ state: "hidden" });
	await input.fill("/");
	assert.equal(await command("解释公式").getAttribute("title"), "修改过的预置提示词");
	assert.equal(await command("分析实验").count(), 0);
	assert.equal(await command("旧指令").getAttribute("title"), "原自定义提示词");
	assert.equal(panel.current.messages.length, 4);
	assert.equal(panel.current.sources.length, 1);
	panel.close();
	prefs.set("citationgraph.commands", "{");
	await open();
	await input.fill("/摘要");
	await page.getByText(/无法读取指令配置/).waitFor();
	assert.equal(prefs.get("citationgraph.commands"), "{");
	await command("恢复默认值").click();
	await command("确认恢复").click();
	await command("编辑 摘要初筛").waitFor();
	assert.deepEqual(errors, []);
	panel.close();
}

module.exports = checkComparison;
if (require.main === module) require("./browser.cjs")(checkComparison);
