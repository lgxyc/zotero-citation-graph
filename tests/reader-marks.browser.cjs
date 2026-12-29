/* global window, document */
const assert = require("node:assert/strict");
const { join } = require("node:path");

async function checkReaderMarks(browser) {
	const page = await browser.newPage({ viewport: { width: 860, height: 640 } });
	page.setDefaultTimeout(3500);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	const shot = async name => {
		if (process.env.RESEARCH_EVIDENCE) await page.screenshot({ path: join(process.env.RESEARCH_EVIDENCE, "reader-" + name + ".png") });
	};
	await page.setContent(`<style>
		body{margin:0;background:#eee;font:14px system-ui}
		header{height:44px;background:white;display:flex;align-items:center;padding:0 12px;gap:12px}
		header button{width:auto!important;border:0;border-radius:4px;padding:6px;background:#f1f3f6}
		main{height:calc(100vh - 44px);overflow:auto}
		article{position:relative;margin:12px auto;background:white;width:680px;height:810px;font:17px Georgia}
		p{position:absolute;margin:0;left:50px}
	</style><header></header><main></main>`);
	for (const script of ["bilingual-text", "reader-marks", "reader-elements", "bilingual-view", "bilingual"]) {
		await page.addScriptTag({ path: "src/" + script + ".js" });
	}
	await page.evaluate(() => {
		const text = [
			["Snow depth across the northern forest", "We propose a baseline for measuring snow depth [4–6].", "Figure 1. Snow depth near the field station."],
			["References", "[4] Cloud Atlas. 10.1234/ice.", "[5] Snow in the Valley. arXiv:2801.12345v2.", "[6] Mountain weather in winter."]
		];
		const container = document.querySelector("main");
		const pages = text.map(lines => {
			const div = document.createElement("article");
			container.append(div);
			const chars = [];
			for (const [index, line] of lines.entries()) {
				const p = document.createElement("p");
				p.style.top = 65 + index * 70 + "px";
				p.textContent = line;
				div.append(p);
				const top = 745 - index * 70;
				chars.push({ c: line, rect: [50, top - 20, 50 + p.offsetWidth, top], paragraphBreakAfter: true });
			}
			return { div, chars, pdfPage: {}, viewport: { width: 680, height: 810, viewBox: [0, 0, 680, 810],
				convertToViewportRectangle: ([x, y, x2, y2]) => [x, 810 - y, x2, 810 - y2] } };
		});
		const viewer = { pagesCount: 2, currentPageNumber: 1, container, getPageView: i => pages[i] };
		const view = { _iframeWindow: { PDFViewerApplication: { pdfViewer: viewer } }, _pdfPages: pages, _ensureBasicPageData: async () => {} };
		const reader = { itemID: 21, _internalReader: { _primaryView: view } };
		const notes = [], files = new Map();
		const pdf = { id: 21, key: "ICE", libraryID: 3, isPDFAttachment: () => true, isEditable: () => true, getAnnotations: () => notes };
		window.Components = { utils: { cloneInto: value => value } };
		window.PathUtils = { profileDir: "test", join: (...parts) => parts.join("/") };
		window.IOUtils = { exists: async key => files.has(key), readJSON: async key => structuredClone(files.get(key)),
			makeDirectory: async () => {}, writeJSON: async (key, data) => files.set(key, structuredClone(data)) };
		window.Zotero = { getMainWindow: () => window, Items: { get: () => pdf }, Prefs: { get: () => "" },
			Promise: { delay: () => Promise.resolve() }, Libraries: { get: () => ({ editable: window.writable }) },
			Item: class { async saveTx() { notes.push(this); } }, logError: error => { throw error; } };
		window.PaperImport = {
			index: async () => ({ keys: new Map([["doi:10.1234/ice", {
				getField: field => field === "title" ? "Cloud Atlas" : "Atmospheric ice measurements."
			}]]) }),
			open: (win, text) => { window.imported = text; } };
		window.ResearchNotes = { open: (win, item, excerpts) => { window.excerpts = excerpts; } };
		window.Passage = { open: (item, page) => { viewer.currentPageNumber = page; container.scrollTop = pages[page - 1].div.offsetTop; } };
		window.notes = notes;
		window.reopen = () => {
			window.ReaderElements.shutdown();
			window.BilingualReader.shutdown();
			const header = document.querySelector("header");
			header.replaceChildren();
			const append = node => header.append(node);
			window.ReaderElements.toolbar({ reader, doc: document, append });
			window.ReaderElements.preview({ reader, doc: document, params: { annotation: { text: "[4–6, 8]" } }, append });
			window.BilingualReader.selection(document, pdf, "baseline", append, { pageIndex: 0, rects: [[146, 655, 200, 675]] });
		};
		window.reopen();
	});
	const button = name => page.getByRole("button", { name, exact: true });
	const panel = page.locator("#citation-graph-elements");
	const group = panel.getByRole("combobox");
	const open = () => page.locator(".citation-graph-elements").click();
	await button("翻译选区").click();
	await page.getByText("本地科研词典").waitFor();
	await button("固定译文").click();
	await button("已固定").waitFor();
	assert.equal(await page.locator(".cg-pinned-text").count(), 1);
	await shot("dictionary");
	await page.evaluate(() => window.reopen());
	await page.locator(".cg-pinned-text").waitFor();
	await open();
	await group.selectOption("固定译文");
	await panel.getByRole("searchbox").fill("基线");
	assert.match(await panel.innerText(), /baseline/);
	await panel.getByRole("checkbox").check();
	await button("摘记").click();
	assert.deepEqual(await page.evaluate(() => window.excerpts[0].rect), [146, 655, 200, 675]);
	await shot("pins");
	await panel.getByRole("searchbox").press("Escape");
	page.once("dialog", dialog => dialog.accept("Field notes"));
	await open();
	await button("添加书签").click();
	await panel.getByText("Field notes").waitFor();
	await page.evaluate(() => window.reopen());
	await button("预览参考文献 [4, 5, 6, 8]").click();
	await panel.getByText(/未匹配 \[8\]/).waitFor();
	assert.equal(await panel.getByRole("checkbox").count(), 3);
	await button("库内摘要").first().click();
	await panel.getByText("Atmospheric ice measurements.").waitFor();
	await button("预览导入").nth(1).click();
	assert.equal(await page.evaluate(() => window.imported), "arXiv:2801.12345");
	await button("预览导入").first().click();
	assert.equal(await page.evaluate(() => window.imported), "10.1234/ice");
	await panel.locator(".jump").filter({ hasText: "Cloud Atlas" }).click();
	await shot("references");
	assert.ok(await page.locator("main").evaluate(el => el.scrollTop > 800));
	await button("返回跳转前位置").click();
	assert.equal(await page.locator("main").evaluate(el => el.scrollTop), 0);
	await panel.getByRole("searchbox").fill("");
	await group.selectOption("书签");
	await panel.getByText("Field notes").waitFor();
	page.once("dialog", dialog => dialog.accept("Measurements"));
	await button("改名").click();
	await panel.getByText("Measurements").waitFor();
	await group.selectOption("插图");
	await panel.getByRole("searchbox").fill("图 1");
	await panel.getByText(/Figure 1/).waitFor();
	await group.selectOption("高亮建议");
	await button("添加高亮").click();
	await panel.getByText(/只读/).waitFor();
	assert.equal(await page.evaluate(() => window.notes.length), 0);
	await page.evaluate(() => { window.writable = true; });
	await button("添加高亮").click();
	await button("已高亮").click();
	assert.equal(await page.evaluate(() => window.notes.length), 1);
	assert.deepEqual(await page.evaluate(() => JSON.parse(window.notes[0].annotationPosition).pageIndex), 0);
	await page.setViewportSize({ width: 300, height: 410 });
	await group.selectOption("固定译文");
	assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
	page.once("dialog", dialog => dialog.accept());
	await button("移除").click();
	await panel.getByText(/选中文字/).waitFor();
	assert.equal(await page.locator(".cg-pinned-text").count(), 0);
	assert.deepEqual(errors, []);
}

module.exports = checkReaderMarks;
if (require.main === module) require("./browser.cjs")(checkReaderMarks);
