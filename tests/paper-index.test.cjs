const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../src/paper-index.js"), "utf8");

function fixture(pages) {
	const attachment = { id: 3, libraryID: 1, key: "SAMPLE01", attachmentHash: "original" };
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
	const start = () => vm.runInNewContext(source + "\nPaperIndex", { Zotero });
	return { attachment, cache, start, worker: Zotero.PDFWorker };
}

test("retrieval ranks English and Chinese pages and preserves physical page numbers", async () => {
	const pages = [...Array(7).fill("intro"), "Kernel method", "数据分析", "conclusion"];
	const { attachment, start } = fixture(pages);
	const index = start();
	const result = await index.context(attachment, "KERNEL 和数据分析", false);
	assert.match(result, /\[p\. 8\]\nKernel method\n\n\[p\. 9\]\n数据分析/);
	assert.doesNotMatch(result, /conclusion/);
	assert.match(await index.context(attachment, "", true), /\[p\. 10\]\nconclusion/);
});

test("blank covers and trailing pages survive PDFWorker trimming", async () => {
	const { attachment, start } = fixture(["", "", "A", "", "B", ""]);
	const index = start();
	assert.equal(await index.context(attachment, "", true), "[p. 3]\nA\n\n[p. 5]\nB");
	assert.equal(await index.pageCount(attachment), 6);
});

test("the profile cache survives reloads and rebuilds on damaged JSON or replaced PDF", async () => {
	const pages = ["first"];
	const { attachment, start, cache, worker } = fixture(pages);
	await start().context(attachment, "", true);
	const extract = worker.getFullText;
	worker.getFullText = () => assert.fail("unexpected extraction");
	assert.match(await start().context(attachment, "", true), /first/);
	worker.getFullText = extract;
	cache.set([...cache.keys()][0], "{");
	assert.equal(await start().pageCount(attachment), 1);
	pages[0] = "replacement";
	attachment.attachmentHash = "changed";
	assert.match(await start().context(attachment, "", true), /replacement/);
});

test("missing or scanned PDFs fail clearly without caching failed work", async () => {
	const pages = [""];
	const { attachment, start, cache } = fixture(pages);
	const index = start();
	await assert.rejects(index.context(attachment, "", true), /OCR/);
	attachment.attachmentHash = null;
	await assert.rejects(index.context(attachment, "", true), /下载/);
	assert.equal(cache.size, 0);
});

test("screenshot pages take priority within the six-page budget and scans allow image questions", async () => {
	const { attachment, start } = fixture([...Array(8).fill("intro"), "chart"]);
	const context = await start().context(attachment, "intro", false, [9, null]);
	assert.match(context, /\[p\. 9\]\nchart/);
	assert.doesNotMatch(context, /\[p\. 6\]/);
	const scan = fixture(["", ""]);
	const index = scan.start();
	assert.equal(await index.context(scan.attachment, "chart", false, [null]), "");
	assert.equal(await index.pageCount(scan.attachment), 2);
	await assert.rejects(index.context(scan.attachment, "chart", true), /OCR/);
});
