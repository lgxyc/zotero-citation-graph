const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function importer(overrides = {}) {
	const Zotero = {
		getMainWindow: () => ({ URL }),
		Utilities: { cleanDOI: text => text.match(/10\.\d{4,9}\/\S+/)?.[0] },
		Items: { getAll: async () => [] },
		ItemFields: { getID: name => name, isValidForType: () => true },
		Libraries: { get: () => ({ editable: true, name: "Fictional" }) },
		DB: { executeTransaction: callback => callback() },
		...overrides
	};
	return vm.runInNewContext(fs.readFileSync("src/import.js", "utf8") + "\nPaperImport", { Zotero });
}

test("extract mixed identifiers and preserve case-sensitive URL paths without sharing unrelated lines", () => {
	const api = importer();
	const text = "请看 10.9999/Fictional，arXiv:2301.12345v2 https://doi.org/10.9999/fictional\n"
		+ "https://arxiv.org/pdf/2301.12345.pdf https://example.invalid/Path https://example.invalid/path\nA Fictional Title";
	assert.deepEqual(JSON.parse(JSON.stringify(api.parse(text, false))), [
		{ DOI: "10.9999/fictional" }, { arXiv: "2301.12345" },
		{ url: "https://example.invalid/Path" }, { url: "https://example.invalid/path" }
	]);
	assert.equal(api.parse(text, true).at(-1).title, "A Fictional Title");
	assert.throws(() => api.parse("https://reader:password@example.invalid/"), /登录/);
	assert.throws(() => api.parse(Array.from({ length: 101 }, (_, i) => "title " + i).join("\n"), true), /100/);
});

test("title lookup sends only the encoded query and keeps ambiguous results for review", async () => {
	const api = importer({ HTTP: { request: async (method, url) => {
		assert.equal(method, "GET");
		assert.equal(new URL(url).searchParams.get("query.title"), "Ice & Wind");
		return { response: { message: { items: [
			{ type: "journal-article", title: ["Fictional A"], DOI: "10.9999/a", author: [{ family: "Sample" }] },
			{ type: "proceedings-article", title: ["Fictional B"], DOI: "10.9999/b", "container-title": ["Workshop"] }
		] } } };
	} } });
	const options = await api.lookup({ title: "Ice & Wind" });
	assert.equal(options.length, 2);
	assert.equal(options[0].creators[0].lastName, "Sample");
	assert.equal(options[1].proceedingsTitle, "Workshop");
});

test("only an unambiguous DOI permits filling missing fields and existing values are protected", async () => {
	const api = importer();
	const db = await api.index(1);
	const data = { DOI: "10.9999/sample", title: "Changed", date: "2025", url: "https://example.invalid/test" };
	const item = { id: 20, getField: field => ({ DOI: "10.9999/Sample", title: "Original" })[field] || "" };
	db.add({ DOI: "10.9999/Sample", title: "Original" }, item);
	assert.deepEqual([...api.plan(db, data).fill], ["date", "url"]);
	assert.equal(api.plan(db, { title: "Original!" }).action, "同名，另行新增");
	db.add({ url: data.url }, { id: 23 });
	assert.equal(api.plan(db, data).skip, true);
	db.add({ url: "https://arxiv.org/abs/2301.12345v3" }, item);
	assert.equal(api.plan(db, { url: "https://arxiv.org/pdf/2301.12345.pdf" }).skip, true);
});

test("a new duplicate, revoked write permission or conflicting batch stops the whole import before writes", async () => {
	const data = { title: "Fictional", DOI: "10.9999/test" };
	const row = { data, preview: { action: "新增" } };
	const target = { libraryID: 1 };
	const item = { isRegularItem: () => true, getField: field => data[field] || "" };
	const changed = importer({ Items: { getAll: async () => [item] } });
	await assert.rejects(changed.save(target, [row]), /重新预览/);
	await assert.rejects(importer().save(target, [row, row]), /重新预览/);
	const locked = importer({ Libraries: { get: () => ({ editable: false }) } });
	await assert.rejects(locked.save(target, [row]), /只读/);
});
