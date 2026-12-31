/* global window, document, ParallelReader */
const assert = require("node:assert/strict");

module.exports = async function parallelReading(browser) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
	page.setDefaultTimeout(4000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setContent(`<style>body{margin:0} main{display:flex;overflow:hidden;position:relative;height:740px}iframe{width:100%;height:100%;border:none}</style>
		<header></header><main><iframe></iframe></main>`);
	await page.addScriptTag({ path: "src/parallel-layout.js" });
	await page.addScriptTag({ path: "src/parallel-translation.js" });
	await page.addScriptTag({ path: "src/parallel-reader.js" });
	await page.evaluate(() => {
		const frame = document.querySelector("iframe");
		const doc = frame.contentDocument;
		doc.body.style.margin = "0";
		doc.body.innerHTML = '<div id="viewerContainer" style="position:absolute;inset:0;overflow:auto"></div>';
		const container = doc.querySelector("#viewerContainer");
		const pages = Array.from({ length: 40 }, (_, index) => {
			const div = doc.createElement("div");
			div.className = "page";
			div.dataset.pageNumber = index + 1;
			div.style.cssText = "position:relative;width:500px;height:800px;margin:auto";
			container.append(div);
			const viewport = {
				width: 500, height: 800, scale: 1,
				convertToViewportPoint: (x, y) => [x, 800 - y],
				convertToPdfPoint: (x, y) => [x, 800 - y],
				convertToViewportRectangle: ([a,b,c,d]) => [a,800-b,c,800-d]
			};
			return { div, viewport };
		});
		const pdfViewer = {
			get currentPageNumber() { return Math.floor(container.scrollTop / 800) + 1; },
			pagesCount: pages.length, getPageView: index => pages[index]
		};
		const pdfDocument = { numPages: pages.length };
		frame.contentWindow.PDFViewerApplication = { pdfViewer, pdfDocument };
		const view = { _iframe: frame, _iframeWindow: frame.contentWindow, _pdfPages: [], _annotations: [] };
		const attachment = { id: 2, key: "FICTION2", libraryID: 1, isPDFAttachment: () => true };
		const prefs = new Map();
		window.Components = { utils: { cloneInto: value => structuredClone(value) } };
		view.getAnnotationMeta = () => ({ pageLabel: "1" });
		view._onAddAnnotation = mark => {
			const item = { ...mark, id: "SOURCE01" };
			view._annotations.push(item);
			return item;
		};
		window.NativeNotes = { add(win, pdf, html) { window.note = html; return "已添加"; } };
		window.Zotero = { Libraries: { userLibraryID: 1 }, Items: { get: () => attachment }, Prefs: prefs, logError: error => { throw error; } };
		window.reader = { itemID: 2, type: "pdf", _internalReader: { _primaryView: view }, _primaryView: view };
		view._ensureBasicPageData = async pageIndex => {
			view._pdfPages[pageIndex] = {
				viewBox: [0, 0, 500, 800],
				chars: Array.from({ length: 8 }, (_, row) => ({
					c: "Fictional study " + pageIndex + "." + row,
					rect: [20, 740-row*95, 470, 760-row*95], paragraphBreakAfter: true
				}))
			};
		};
		attachment.attachmentHash = "fictional";
		const cache = new Map();
		window.Zotero.getMainWindow = () => ({
			PathUtils: { profileDir: "profile", join: (...parts) => parts.join("/") },
			IOUtils: {
				makeDirectory() {}, exists: path => cache.has(path),
				readJSON: path => cache.get(path), writeJSON: (path, data) => cache.set(path, data)
			}
		});
		window.requests = [];
		window.CodexClient = class {
			async ask({ prompt }) {
				const { passages } = JSON.parse(prompt.split("\n").at(-1));
				return JSON.stringify(passages.map(({ id }) => {
					window.requests.push(id);
					return { id, text: "译文 " + id + " " + "研究发现。".repeat(1 + parseInt(id) % 5) };
				}));
			}
			close() {}
		};
		ParallelReader.renderToolbar({ reader: window.reader, doc: document, append: el => document.querySelector("header").append(el) });
	});
	await page.getByRole("button", { name: "双语", exact: true }).click();
	const panel = page.locator(".parallel-reader");
	const button = name => panel.getByRole("button", { name, exact: true });
	await panel.waitFor();
	assert.deepEqual(await page.evaluate(() => window.requests), []);
	await button("开始翻译").click();
	await panel.getByText("译文 0-0", { exact: false }).first().waitFor();
	await panel.getByText("译文 39-7", { exact: false }).waitFor();
	const original = page.frameLocator("iframe");
	const source = original.locator("#viewerContainer");
	const pages = panel.locator(".parallel-pages");
	const grip = page.getByRole("separator");
	const width = (await panel.boundingBox()).width;
	await grip.press("ArrowLeft");
	assert.ok((await panel.boundingBox()).width > width);
	await panel.locator('[data-block="0-2"]').hover();
	await original.locator(".page").first().locator(".parallel-highlight").waitFor();
	await original.locator(".page").first().click({ position: { x: 120, y: 145 } });
	await panel.locator('[data-block="0-1"][data-current]').waitFor();
	await button("高亮原段").click();
	await button("高亮并添加笔记").click();
	const marks = await page.evaluate(() => window.reader._primaryView._annotations);
	assert.equal(marks.length, 1);
	assert.deepEqual(marks[0].position, { pageIndex: 0, rects: [[20, 645, 470, 665]] });
	assert.match(marks[0].comment, /译文 0-1/);
	assert.match(await page.evaluate(() => window.note), /FICTION2\?page=1&amp;annotation=SOURCE01/);
	await source.hover();
	await page.mouse.wheel(0, 3300);
	await page.waitForFunction(() => document.querySelector(".parallel-pages").scrollTop > 1000);
	const scrollTop = node => node.evaluate(el => el.scrollTop);
	await button("同步滚动").click();
	const fixed = await scrollTop(source);
	await pages.hover();
	await page.mouse.wheel(0, 2400);
	await page.waitForFunction(() => document.querySelector(".parallel-pages").scrollTop > 3000);
	assert.equal(await scrollTop(source), fixed);
	await button("同步滚动").click();
	await page.waitForFunction(y => document.querySelector("iframe").contentDocument
		.querySelector("#viewerContainer").scrollTop > y + 800, fixed);
	await button("仅译文").click();
	await page.setViewportSize({ width: 800, height: 600 });
	await button("双栏").click();
	await button("同步滚动").click();
	const position = await scrollTop(pages);
	await button("关闭").click();
	assert.equal(await panel.count(), 0);
	assert.equal(await original.locator(".parallel-highlight").count(), 0);
	await page.getByRole("button", { name: "双语", exact: true }).click();
	await panel.getByText("译文 39-7", { exact: false }).waitFor();
	assert.equal(await page.evaluate(() => window.requests.length), 320);
	assert.equal(await button("同步滚动").getAttribute("aria-pressed"), "false");
	assert.ok(Math.abs(await scrollTop(pages) - position) < 50, "restore within a paragraph");
	await button("关闭").click();
	assert.deepEqual(errors, []);
};
