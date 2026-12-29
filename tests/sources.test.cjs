const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const scripts = ["resolver", "paper-index", "mineru", "sources"]
	.map(name => readFileSync(join(__dirname, "../src/" + name + ".js"), "utf8")).join("\n");

function fixture() {
	const pages = ["Cover", "I. Introduction\nPrevious work", "II. Methods\nA new algorithm", "Procedure\nIII. Results\nMeasurements"];
	const papers = ["Rivers", "Mountains", "Forests"].map((title, i) => ({
		id: i + 1, key: "ITEM" + i, libraryID: i === 2 ? 2 : 1,
		getField: field => ({ title, firstCreator: "Lee", date: "2025" })[field],
		relatedItems: i === 1 ? ["ITEM0"] : []
	}));
	const pdfs = papers.map((item, i) => ({
		key: "FILE" + i, id: i + 10, libraryID: item.libraryID, parentItem: item, parentID: item.id,
		isPDFAttachment: () => true, fileExists: async () => true, getFilePathAsync: async () => "/fictional.pdf",
		attachmentHash: "abc", getAnnotations: () => [
			{ annotationPosition: '{"pageIndex":2}', annotationText: "algorithm", annotationComment: "Follow up" },
			{ annotationPosition: "broken", annotationComment: "Unmapped" }
		]
	}));
	const entries = [{ id: 4, libraryID: 1, name: "Science" }, { id: 5, libraryID: 2, name: "Other" }];
	const hash = "a".repeat(64), calls = [];
	const data = { sha256: hash, format: "markdown", content: "<!-- page 3 of 4 -->\nOptical formula" };
	const Subprocess = {
		getEnvironment: () => ({ HOME: "/fictional" }),
		pathSearch: async () => "/bin/mineru",
		async call({ arguments: args }) {
			calls.push(args);
			let output = JSON.stringify(args[0] === "show" ? { sha256: hash, short_id: "abc", page_count: 4 } : data);
			return {
				stdout: { async readString() { const value = output; output = ""; return value; } },
				kill: async () => {}, wait: async () => ({ exitCode: 0 })
			};
		}
	};
	const reader = { itemID: 10, _internalReader: { _primaryView: {
		_iframeWindow: { PDFViewerApplication: { pdfViewer: { currentPageNumber: 3 } } }
	} } };
	const win = {
		setTimeout, clearTimeout, Zotero_Tabs: { selectedID: "test" }, PathUtils: { profileDir: "profile", join },
		IOUtils: {
			exists: async () => false, makeDirectory: async () => {}, writeJSON: async () => {},
			computeHexDigest: async (path, algo) => {
				assert.equal(path, "/fictional.pdf");
				assert.equal(algo, "sha256");
				return hash;
			}
		}
	};
	const Zotero = {
		getMainWindow: () => win, Reader: { getByTabID: () => reader },
		PDFWorker: { getFullText: async () => ({ text: pages.join("\f"), totalPages: pages.length }) },
		Date: { strToDate: date => ({ year: date }) },
		Items: {
			getAll: async () => papers, getAsync: async ids => papers.filter(p => ids.includes(p.id)),
			getByLibraryAndKeyAsync: async (_, key) => pdfs.find(p => p.key === key), loadDataTypes: async () => {}
		},
		Collections: { get: id => entries.find(c => c.id === id), getByLibrary: () => entries },
		CitationGraph: { regular: items => items, localPDF: async item => pdfs[item.id - 1], descendantItemIDs: () => [1, 2, 3] }
	};
	const api = vm.runInNewContext(scripts + "\nSources", { Zotero, ChromeUtils: { importESModule: () => ({ Subprocess }) } });
	return { api, main: pdfs[0], data, calls, win, reader, pages, papers, pdfs, Zotero };
}

test("abstract screening resolves library metadata without reading files and never assigns page evidence", async () => {
	const { api, main, papers, Zotero } = fixture();
	Zotero.CitationGraph.localPDF = async () => null;
	papers[1].isRegularItem = () => true;
	Zotero.Items.getByLibraryAndKeyAsync = async (_, key) => papers.find(p => p.key === key);
	Zotero.PDFWorker.getFullText = () => assert.fail("unexpected PDF extraction");
	const sources = await api.resolve(main, { ids: [1, 2, 3] });
	assert.equal(sources.length, 1);
	assert.equal(sources[0].missingPDF, true);
	const options = { sources, keys: [sources[0].key], range: "abstract", annotations: true, mineru: true };
	await assert.rejects(api.context(main, "", options), /均无摘要/);
	const original = papers[1].getField;
	papers[1].getField = name => name === "abstractNote" ? "Cloud observations" : original(name);
	const result = await api.context(main, "", options);
	assert.match(result.paper, /S1 Rivers[\s\S]*无摘要[\s\S]*S2 Mountains[\s\S]*Cloud observations/);
	assert.doesNotMatch(result.paper, /p\.|Follow up|Forests/);
	assert.equal(result.sources[1].pages.length, 0);
	result.checkQuotes("[S2 p. 3]⟦Cloud observations⟧");
	assert.equal(result.sources[1].quotes, undefined);
	assert.match(result.warnings.at(-1), /未在本轮/);
});

test("coverage distinguishes unavailable papers, blank pages and ambiguous citations", async () => {
	const { api, main, pages } = fixture();
	pages[1] = "";
	const result = await api.context(main, "", { keys: ["FILE1", "MISSING"], range: "full",
		sources: [{ key: "MISSING", title: "Clouds" }] });
	assert.equal(result.sources[1].totalPages, 4);
	assert.deepEqual([...result.sources[1].pages], [1, 3, 4]);
	assert.deepEqual([...result.unavailable], ["Clouds"]);
	assert.match(result.warnings.join("\n"), /Clouds 已跳过/);
	assert.match(result.warnings[0], /1 页未提取到文字/);
	result.checkQuotes("[p. 1]⟦Cover⟧ [S2 p. 2] [S2 p. 1]⟦Cover⟧");
	assert.match(result.warnings.at(-1), /^2 处/);
	assert.equal(result.sources[0].quotes, undefined);
	assert.equal(result.sources[1].quotes.length, 1);
});

test("a failed primary extraction does not attribute the second paper to the first", async () => {
	const { api, main, Zotero } = fixture();
	Zotero.PDFWorker.getFullText = async id => ({ text: id === main.id ? "" : "Alpine snow", totalPages: 1 });
	const result = await api.context(main, "", { keys: ["FILE1"], range: "full" });
	assert.deepEqual([...result.unavailable], ["Rivers"]);
	assert.equal(result.sources[0].title, "Mountains");
	assert.equal(result.sources[0].key, "FILE1");
	result.checkQuotes("[p. 1]⟦Alpine snow⟧");
	assert.equal(result.sources[0].quotes[0].text, "Alpine snow");
	await assert.rejects(api.context(main, "", { keys: ["MISSING"] }), /OCR/);
});

test("a library item can anchor an abstract conversation before its PDF is available", async () => {
	const { api, papers, pdfs, Zotero } = fixture();
	const main = papers[0];
	for (const paper of papers) {
		const original = paper.getField;
		paper.isRegularItem = () => true;
		paper.getField = name => name === "abstractNote" ? "Abstract for " + original("title") : original(name);
	}
	Zotero.Items.getByLibraryAndKeyAsync = async (_, key) => [...papers, ...pdfs].find(p => p.key === key);
	Zotero.CitationGraph.localPDF = async item => item === main ? null : pdfs[item.id - 1];
	assert.equal((await api.search(main, "Rivers")).length, 0);
	for (const request of [{ ids: [1, 2] }, { collection: 4 }, { related: true }]) {
		assert.deepEqual(Array.from(await api.resolve(main, request), s => s.key), ["FILE1"]);
	}
	const abstracts = await api.context(main, "", { range: "abstract", keys: ["FILE1"] });
	assert.match(abstracts.paper, /Abstract for Rivers[\s\S]*Abstract for Mountains/);
	const mixed = await api.context(main, "", { range: "full", keys: ["FILE1"] });
	assert.deepEqual([...mixed.unavailable], ["Rivers"]);
	assert.equal(mixed.sources[0].key, "FILE1");
	await assert.rejects(api.context(main, "", { range: "full" }), /无本地 PDF/);
	Zotero.CitationGraph.localPDF = async item => pdfs[item.id - 1];
	const restored = await api.context(main, "", { range: "full", keys: ["FILE1"] });
	assert.deepEqual(Array.from(restored.sources, s => s.key), ["FILE0", "FILE1"]);
});

test("only same-library local papers can enter the comparison, including incoming relations and descendants", async () => {
	const { api, main } = fixture();
	assert.equal((await api.search(main, "Lee mountains 2025"))[0].id, 2);
	assert.equal((await api.search(main, "Forests")).length, 0);
	assert.equal((await api.collections(main)).length, 1);
	for (const request of [{ ids: [1, 2, 3] }, { related: true }, { collection: 4 }]) {
		const result = await api.resolve(main, request);
		assert.equal(result.length, 1);
		assert.equal(result[0].key, "FILE1");
	}
	await assert.rejects(api.resolve(main, { collection: 5 }), /分类/);
	await assert.rejects(api.attachment(main, "FILE2"), /附件/);
	const result = await api.context(main, "Methods", { keys: ["FILE1", "FILE1", "FILE2"] });
	assert.match(result.paper, /S1 Rivers[\s\S]*\[S2 p\. 3\]/);
	assert.equal(result.sources.length, 2);
	assert.equal(result.warnings.length, 1);
	assert.match(result.sources[1].excerpts[2].text, /algorithm/);
	assert.match((await api.context(main, "", { keys: ["FILE2"] })).paper, /^\[p\. 1\]/);
});

test("chapters stop at the next heading even on the same page, and annotations are opt-in", async () => {
	const { api, main } = fixture();
	for (const section of ["Methods", "II"]) {
		const { paper } = await api.context(main, "", { range: "section", section });
		assert.match(paper, /A new algorithm[\s\S]*\[p\. 4\]\nProcedure/);
		assert.doesNotMatch(paper, /Previous|Measurements|Follow up/);
	}
	await assert.rejects(api.context(main, "", { range: "section", section: "Missing" }), /章节/);
	const { paper } = await api.context(main, "", { range: "pages", pages: "1,3-4", annotations: true });
	assert.match(paper, /Follow up/);
	assert.doesNotMatch(paper, /Unmapped|Previous/);
	await assert.rejects(api.context(main, "", { range: "pages", pages: "3-8" }), /页码/);
});

test("current page requires the matching reader, selections never include surrounding text", async () => {
	const { api, main, win, reader } = fixture();
	const { paper } = await api.context(main, "", { range: "current", win });
	assert.equal(paper, "[p. 3]\nII. Methods\nA new algorithm");
	reader.itemID = 11;
	await assert.rejects(api.context(main, "", { range: "current", win }), /阅读器/);
	const result = await api.context(main, "", { range: "selection", selection: "new algorithm" });
	assert.equal(result.paper, "[p. 3]\nnew algorithm");
	await assert.rejects(api.context(main, "", { range: "selection", keys: ["FILE1"] }), /单篇/);
	await assert.rejects(api.context(main, "", { turn: { cancelled: true } }), /停止/);
});

test("MinerU uses read-only all-page CLI, preserves uncovered pages and rejects stale or malformed output", async () => {
	const { api, main, data, calls } = fixture();
	const read = () => api.context(main, "", { range: "full", mineru: true });
	const result = await read();
	assert.equal(calls[0][0], "show");
	assert.equal(calls[1][1], "doc:abc/tier:advanced/page:all");
	assert.match(result.paper, /Cover[\s\S]*\[p\. 3\]\nOptical formula/);
	assert.doesNotMatch(result.paper, /algorithm/);
	for (const patch of [{ truncated: true }, { content: "<!-- page 5 of 4 -->\nwrong" }, { sha256: "stale" }]) {
		Object.assign(data, { truncated: false }, patch);
		const fallback = await read();
		assert.match(fallback.paper, /algorithm/);
		assert.equal(fallback.warnings.length, 1);
	}
	assert.ok(calls.every(args => ["show", "read"].includes(args[0])));
});

test("section numbering retains subordinate headings and cuts the next peer", async () => {
	const { api, main, pages } = fixture();
	pages[1] = "2 Design\n2.1 Subsystem\nDetails";
	pages[2] = "2.2 Evaluation\nMore details\n3 Discussion\nExclude";
	const result = await api.context(main, "", { range: "section", section: "2" });
	assert.match(result.paper, /Subsystem[\s\S]*More details/);
	assert.doesNotMatch(result.paper, /Discussion|Exclude/);
	const sub = await api.context(main, "", { range: "section", section: "2.1" });
	assert.doesNotMatch(sub.paper, /Evaluation/);
});

test("long documents get a bounded query-specific excerpt for each paper", async () => {
	const { api, main, pages } = fixture();
	pages.splice(0, pages.length, "Introduction ".repeat(9000) + "distinctKeyword");
	const result = await api.context(main, "distinctKeyword", { keys: ["FILE1"] });
	assert.equal(result.sources.length, 2);
	assert.ok(result.paper.length < 121000);
	for (const source of result.sources) {
		assert.match(source.excerpts[0].text, /distinctKeyword/);
		assert.ok(source.excerpts[0].text.length <= 240);
	}
});

test("selections cite only a unique page after normalization", async () => {
	const { api, main, pages } = fixture();
	pages[0] = "Ｎｅｗ  algorithm and new algorithm";
	const read = () => api.context(main, "", { range: "selection", selection: "new algorithm" });
	assert.equal((await read()).paper, "[选文]\nnew algorithm");
	pages[2] = "Methods";
	assert.equal((await read()).paper, "[p. 1]\nnew algorithm");
	pages[0] = "Cover";
	assert.equal((await read()).paper, "[选文]\nnew algorithm");
});

test("excerpts keep the earliest best window, including empty queries", async () => {
	const { api, main, pages } = fixture();
	pages[0] = "river " + "x ".repeat(130) + "first river basin " + "y ".repeat(130) + "second river basin";
	const read = async query => (await api.context(main, query)).sources[0].excerpts[0].text;
	assert.match(await read("river basin"), /first river basin/);
	assert.equal(await read(""), pages[0].slice(0, 240));
});

test("quoted evidence must occur on the retrieved page of the named source", async () => {
	const { api, main } = fixture();
	const result = await api.context(main, "", { keys: ["FILE1"], range: "full" });
	result.checkQuotes("[S2 p. 3]⟦Methods A new algorithm⟧ [S1 p. 2]⟦algorithm⟧ [S4 p. 1]⟦Cover⟧");
	assert.equal(result.sources[1].quotes[0].text, "Methods A new algorithm");
	assert.equal(result.sources[0].quotes, undefined);
	assert.match(result.warnings.at(-1), /^2 处/);
});

test("annotations alone remain question context, never page evidence, excerpts or verified quotations", async () => {
	const { api, main, pages } = fixture();
	pages[2] = "";
	for (const range of ["pages", "auto", "full"]) {
		const result = await api.context(main, "Follow up", { range, pages: "3", annotations: true });
		assert.match(result.paper, /划线.*algorithm[\s\S]*用户批注.*Follow up/);
		result.checkQuotes("[p. 3]⟦Follow up⟧ [p. 3]⟦algorithm⟧ [p. 3]");
		assert.equal(result.sources[0].quotes, undefined);
		assert.ok(!result.sources[0].pages.includes(3));
		assert.doesNotMatch(JSON.stringify(result.sources[0]), /Follow up|algorithm/);
		assert.match(result.warnings.at(-1), /^3 处/);
	}
});

test("mixed pages verify only the corresponding original text within the supplied range", async () => {
	const { api, main } = fixture();
	const result = await api.context(main, "Follow up", { range: "section", section: "Methods", annotations: true });
	assert.match(result.paper, /Follow up/);
	result.checkQuotes("[p. 3]⟦Follow up⟧ [p. 3]⟦algorithm [划线] algorithm⟧ [p. 4]⟦Measurements⟧ [p. 3]⟦A new algorithm⟧");
	assert.deepEqual(Array.from(result.sources[0].quotes, q => q.text), ["A new algorithm"]);
	assert.doesNotMatch(JSON.stringify(result.sources[0].excerpts), /Follow up|划线/);
	assert.match(result.warnings.at(-1), /^3 处/);
});

test("a parser-only phrase cannot be verified as a verbatim PDF quotation", async () => {
	const { api, main } = fixture();
	const result = await api.context(main, "", { range: "full", mineru: true });
	assert.match(result.paper, /Optical formula/);
	result.checkQuotes("[p. 3]⟦Optical formula⟧ [p. 3]⟦A new algorithm⟧ [p. 1]⟦Cover⟧");
	assert.deepEqual(Array.from(result.sources[0].quotes, q => q.text), ["Cover"]);
	assert.match(result.warnings.at(-1), /^2 处/);
});
