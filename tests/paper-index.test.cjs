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

test("retrieval ranks English and Chinese pages and preserves physical page numbers", async () => {
	const pages = [...Array(7).fill("intro"), "Kernel method", "数据分析", "conclusion"];
	const { attachment, start } = fixture(pages);
	const { Sources } = start();
	const result = (await Sources.context(attachment, "KERNEL 和数据分析")).paper;
	assert.match(result, /\[p\. 8\]\nKernel method\n\n\[p\. 9\]\n数据分析/);
	assert.doesNotMatch(result, /conclusion/);
	assert.match((await Sources.context(attachment, "", { range: "full" })).paper, /\[p\. 10\]\nconclusion/);
});

test("blank covers and trailing pages survive PDFWorker trimming", async () => {
	const { attachment, start } = fixture(["", "", "A", "", "B", ""]);
	const { Sources, PaperIndex } = start();
	assert.equal((await Sources.context(attachment, "", { range: "full" })).paper, "[p. 3]\nA\n\n[p. 5]\nB");
	assert.equal(await PaperIndex.pageCount(attachment), 6);
});

test("the profile cache survives reloads and rebuilds on damaged JSON or replaced PDF", async () => {
	const pages = ["first"];
	const { attachment, start, cache, worker } = fixture(pages);
	await start().Sources.context(attachment, "", { range: "full" });
	const extract = worker.getFullText;
	worker.getFullText = () => assert.fail("unexpected extraction");
	assert.match((await start().Sources.context(attachment, "", { range: "full" })).paper, /first/);
	worker.getFullText = extract;
	cache.set([...cache.keys()][0], "{");
	assert.equal(await start().PaperIndex.pageCount(attachment), 1);
	pages[0] = "replacement";
	attachment.attachmentHash = "changed";
	assert.match((await start().Sources.context(attachment, "", { range: "full" })).paper, /replacement/);
});

test("missing or scanned PDFs fail clearly without caching failed work", async () => {
	const pages = [""];
	const { attachment, start, cache } = fixture(pages);
	const { Sources } = start();
	await assert.rejects(Sources.context(attachment, "", { range: "full" }), /OCR/);
	attachment.attachmentHash = null;
	await assert.rejects(Sources.context(attachment, "", { range: "full" }), /下载/);
	assert.equal(cache.size, 0);
});

test("screenshot pages take priority within the six-page budget and scans allow image questions", async () => {
	const { attachment, start } = fixture([...Array(8).fill("intro"), "chart"]);
	const context = (await start().Sources.context(attachment, "intro", { imagePages: [9, null] })).paper;
	assert.match(context, /\[p\. 9\]\nchart/);
	assert.doesNotMatch(context, /\[p\. 6\]/);
	const scan = fixture(["", ""]);
	const { Sources, PaperIndex } = scan.start();
	assert.equal((await Sources.context(scan.attachment, "chart", { imagePages: [null] })).paper, "");
	assert.equal(await PaperIndex.pageCount(scan.attachment), 2);
	await assert.rejects(Sources.context(scan.attachment, "chart", { range: "full" }), /OCR/);
});
