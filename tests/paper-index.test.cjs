const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const source = ["resolver", "paper-index", "sources"]
	.map(name => readFileSync(join(__dirname, "../src/" + name + ".js"), "utf8")).join("\n");

function fixture(pages) {
	const attachment = { id: 3, libraryID: 1, key: "SAMPLE01", attachmentHash: "original", getField: () => "" };
	const cache = new Map();
	const IOUtils = {
		exists: async path => cache.has(path),
		readJSON: async path => JSON.parse(cache.get(path)),
		makeDirectory: async () => {},
		writeJSON: async (path, data) => cache.set(path, JSON.stringify(data))
	};
	const Zotero = {
		getMainWindow: () => ({ IOUtils, PathUtils: { join, profileDir: "profile" } }),
		debug() {},
		Date: { strToDate: () => ({}) },
		PDFWorker: {
			async getFullText(id, order) {
				assert.equal(id, attachment.id);
				const selected = order ? order.map(i => pages[i]) : pages;
				return {
					text: selected.join("\n\n\f").trim(),
					totalPages: pages.length,
					extractedPages: selected.length
				};
			}
		}
	};
	const start = () => vm.runInNewContext(source + "\n({ Sources, PaperIndex })", { Zotero });
	return { attachment, cache, start, worker: Zotero.PDFWorker };
}

async function read(Sources, attachment) {
	const { tool } = await Sources.context(attachment);
	return tool.call({ source: 1, action: "read" });
}

test("the agent can search every page and continue past the first match without preloading the PDF", async () => {
	const pages = [...Array(7).fill("intro"), "Kernel method", "数据分析", "conclusion"];
	const { attachment, start, cache } = fixture(pages);
	const result = await start().Sources.context(attachment, "KERNEL 和数据分析");
	assert.equal(cache.size, 0);
	assert.doesNotMatch(result.paper, /intro|Kernel|数据分析|conclusion/);
	const call = args => result.tool.call({ source: 1, ...args });
	assert.deepEqual(JSON.parse(await call({ action: "search", query: "intro" })).matches, [1, 2, 3, 4, 5, 6, 7]);
	assert.deepEqual(JSON.parse(await call({ action: "search", query: "KERNEL" })).matches, [8]);
	assert.deepEqual(JSON.parse(await call({ action: "search", query: "数据分析" })).matches, [9]);
	assert.match(await call({ action: "read", pages: "8-9" }), /\[p\. 8\]\nKernel method\n\n\[p\. 9\]\n数据分析/);
	assert.match(await call({ action: "read", pages: "10" }), /\[p\. 10\]\nconclusion/);
	assert.deepEqual([...result.sources[0].pages], [8, 9, 10]);
	result.checkQuotes("[p. 8]⟦Kernel method⟧ [p. 10]⟦conclusion⟧ [p. 2]⟦intro⟧");
	assert.equal(result.sources[0].quotes.length, 2);
	assert.match(result.warnings.at(-1), /^1 处/);
});

test("blank covers and trailing pages survive PDFWorker trimming", async () => {
	const { attachment, start } = fixture(["", "", "A", "", "B", ""]);
	const { Sources, PaperIndex } = start();
	assert.equal(await read(Sources, attachment), "[p. 3]\nA\n\n[p. 5]\nB");
	assert.equal(await PaperIndex.pageCount(attachment), 6);
});

test("the profile cache survives reloads and rebuilds on damaged JSON or replaced PDF", async () => {
	const pages = ["first"];
	const { attachment, start, cache, worker } = fixture(pages);
	await read(start().Sources, attachment);
	const extract = worker.getFullText;
	worker.getFullText = () => assert.fail("unexpected extraction");
	assert.match(await read(start().Sources, attachment), /first/);
	worker.getFullText = extract;
	cache.set([...cache.keys()][0], "{");
	assert.equal(await start().PaperIndex.pageCount(attachment), 1);
	pages[0] = "replacement";
	attachment.attachmentHash = "changed";
	assert.match(await read(start().Sources, attachment), /replacement/);
});

test("missing or scanned PDFs fail clearly without caching failed work", async () => {
	const pages = [""];
	const { attachment, start, cache } = fixture(pages);
	const { Sources } = start();
	await assert.rejects(read(Sources, attachment), /OCR/);
	attachment.attachmentHash = null;
	await assert.rejects(read(Sources, attachment), /无法读取/);
	assert.equal(cache.size, 0);
});

test("screenshot pages do not restrict retrieval and scan images remain usable without extracted text", async () => {
	const { attachment, start } = fixture([...Array(8).fill("intro"), "chart"]);
	const { tool } = await start().Sources.context(attachment, "intro", { imagePages: [9, null] });
	assert.match(await tool.call({ source: 1, action: "read" }), /p\. 6[\s\S]*p\. 9\]\nchart/);
	const scan = fixture(["", ""]);
	const { Sources, PaperIndex } = scan.start();
	const context = await Sources.context(scan.attachment, "chart", { imagePages: [null] });
	assert.equal(await context.tool.call({ source: 1, action: "read" }), "");
	assert.equal(await PaperIndex.pageCount(scan.attachment), 2);
	await assert.rejects(read(Sources, scan.attachment), /OCR/);
});

test("the agent can examine a scanned physical page without turning image-only content into verified text", async () => {
	const { attachment, start } = fixture(["", "", ""]);
	const { Sources, PaperIndex } = start();
	const win = {};
	const context = await Sources.context(attachment, "", { win });
	PaperIndex.pageImage = async (pdf, page, host) => {
		assert.equal(pdf, attachment);
		assert.equal(page, 3);
		assert.equal(host, win);
		return "data:image/png;base64,AAAA";
	};
	const image = pages => context.tool.call({ source: 1, action: "image", pages });
	await assert.rejects(image("2-3"), /一个 PDF 页码/);
	const result = await image("3");
	assert.equal(result[1].type, "inputImage");
	assert.equal(result[1].imageUrl, "data:image/png;base64,AAAA");
	assert.deepEqual([...context.sources[0].pages], [3]);
	assert.doesNotMatch(JSON.stringify(context.sources), /base64/);
	context.checkQuotes("[p. 3] [p. 3]⟦unverified⟧");
	assert.match(context.warnings.at(-1), /^1 处/);
	attachment.attachmentHash = "new";
	await assert.rejects(image("3"), /已更改/);
});

function imageFixture(active) {
	const events = [];
	const canvas = {
		getContext: () => ({}),
		toDataURL(type) {
			assert.equal(canvas.height, 2048);
			assert.equal(canvas.width, 1024);
			return "data:" + type + ";base64,AA==";
		}
	};
	const pdf = {
		async getPage(number) {
			events.push(number);
			return {
				getViewport: ({ scale }) => ({ width: 300 * scale, height: 600 * scale }),
				render: () => ({ promise: Promise.resolve() })
			};
		}
	};
	const view = {
		document: { createElement: () => canvas },
		PDFViewerApplication: { pdfDocument: pdf },
		pdfjsLib: {
			GlobalWorkerOptions: {},
			getDocument({ data }) {
				assert.equal(data[0], 37);
				return { promise: Promise.resolve(pdf) };
			}
		}
	};
	const reader = { itemID: active, _internalReader: { _lastView: { _iframeWindow: view } } };
	const frame = {
		contentDocument: {}, contentWindow: { wrappedJSObject: view },
		setAttribute(name, value) {
			if (name === "src") this.contentDocument.documentURI = value;
		},
		addEventListener(type, handler) { this.load = handler; },
		remove() { events.push("removed"); }
	};
	const win = {
		setTimeout, clearTimeout, Zotero_Tabs: { selectedID: "reader" },
		IOUtils: { read: async () => new Uint8Array([37]) },
		document: {
			createXULElement: () => frame,
			documentElement: {
				append(browser) {
					assert.equal(browser.hidden, true);
					assert.equal(browser.contentDocument.documentURI, "resource://zotero/reader/pdf/web/viewer.html?file=");
					browser.load({ target: browser.contentDocument });
				}
			}
		}
	};
	const Zotero = { getMainWindow: () => win, Reader: { getByTabID: () => reader } };
	const Components = { utils: { cloneInto: value => value } };
	const index = vm.runInNewContext(source + "\nPaperIndex", { Zotero, Components });
	const attachment = { id: 3, getFilePathAsync: async () => "/fictional/document.pdf" };
	return { events, win, image: number => index.pageImage(attachment, number) };
}

test("page images use the requested attachment and physical page without navigating the reader", async () => {
	const open = imageFixture(3);
	await assert.rejects(open.image(0), /页码/);
	assert.match(await open.image(88), /^data:image\/jpeg/);
	assert.deepEqual(open.events, [88]);
	const other = imageFixture(7);
	assert.match(await other.image(91), /^data:image\/jpeg/);
	assert.deepEqual(other.events, [91, "removed"]);
});

test("a failed or stalled background page image leaves no hidden browser", async () => {
	const failed = imageFixture(7);
	failed.win.IOUtils.read = async () => { throw Error("missing"); };
	await assert.rejects(failed.image(2), /missing/);
	assert.deepEqual(failed.events, ["removed"]);
	const stalled = imageFixture(7);
	stalled.win.document.documentElement.append = () => {};
	stalled.win.setTimeout = callback => setTimeout(callback, 0);
	await assert.rejects(stalled.image(2), /超时/);
	assert.deepEqual(stalled.events, ["removed"]);
});
