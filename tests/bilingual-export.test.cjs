const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const source = readFileSync("src/bilingual-export.js", "utf8");
const pages = [{ index: 2, paragraphs: [{ text: "Original & <img>", translation: "森林 <script>" }] }, { index: 3, paragraphs: [] }];

test("print reflowed text as inert content, keep original page numbers and explicit missing pages", () => {
	const output = vm.runInNewContext(source + "\nBilingualExport");
	const html = output.html("<svg>", pages, true);
	assert.doesNotMatch(html, /<(svg|script|img)>/);
	assert.match(html, /Original &amp; &lt;img&gt;/);
	assert.match(html, /PDF · 3.*森林.*PDF · 4.*本页没有译文/);
	assert.doesNotMatch(output.html("Title", pages, false), /Original/);
});

test("cancel and source-path selection leave the original PDF untouched", async () => {
	let result = 1;
	class FilePicker {
		returnOK = 0;
		returnReplace = 2;
		init() {}
		appendFilter() {}
		show() { return result; }
		get file() { return "/sample.pdf"; }
	}
	const file = { exists: () => true, normalize() {}, equals: other => other === file };
	const output = vm.runInNewContext(source + "\nBilingualExport", {
		Zotero: { getMainWindow: () => ({}), File: { pathToFile: () => file } },
		ChromeUtils: { importESModule: () => ({ FilePicker }) }
	});
	output.print = () => assert.fail("should not print");
	const pdf = { attachmentFilename: "sample.pdf", getFilePathAsync: () => "/sample.pdf" };
	assert.equal(await output.save(pdf, pages, true), "");
	result = 2;
	assert.match(await output.save(pdf, pages, false), /不能覆盖/);
});
