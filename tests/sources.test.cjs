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

async function readAll(api, main, query = "", options = {}) {
	const result = await api.context(main, query, options);
	const parts = [result.paper];
	for (let i = 1; i <= result.sources.length; i++) {
		parts.push(await result.tool.call({ source: i, action: "read", mineru: options.mineru }));
	}
	return { ...result, paper: parts.join("\n") };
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
	const result = await readAll(api, main, "", { keys: ["FILE1", "MISSING"],
		sources: [{ key: "MISSING", title: "Clouds" }] });
	assert.equal(result.sources[1].totalPages, 4);
	assert.deepEqual([...result.sources[1].pages], [1, 3, 4]);
	assert.deepEqual([...result.unavailable], ["Clouds"]);
	assert.match(result.warnings.join("\n"), /Clouds 已跳过/);
	assert.match(result.warnings.join(" "), /1 页未提取到文字/);
	result.checkQuotes("[p. 1]⟦Cover⟧ [S2 p. 2] [S2 p. 1]⟦Cover⟧");
	assert.match(result.warnings.at(-1), /^2 处/);
	assert.equal(result.sources[0].quotes, undefined);
	assert.equal(result.sources[1].quotes.length, 1);
});

test("a failed primary extraction does not attribute the second paper to the first", async () => {
	const { api, main, Zotero } = fixture();
	Zotero.PDFWorker.getFullText = async id => ({ text: id === main.id ? "" : "Alpine snow", totalPages: 1 });
	const result = await api.context(main, "", { keys: ["FILE1"] });
	await assert.rejects(result.tool.call({ source: 1, action: "read" }), /OCR/);
	assert.match(await result.tool.call({ source: 2, action: "read" }), /S2 p\. 1/);
	assert.equal(result.sources[1].title, "Mountains");
	assert.equal(result.sources[1].key, "FILE1");
	result.checkQuotes("[S2 p. 1]⟦Alpine snow⟧");
	assert.equal(result.sources[1].quotes[0].text, "Alpine snow");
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
	const mixed = await api.context(main, "", { keys: ["FILE1"] });
	await assert.rejects(mixed.tool.call({ source: 1, action: "read" }), /无本地 PDF/);
	assert.match(mixed.warnings.join(" "), /Rivers 无本地 PDF/);
	assert.equal(await mixed.tool.call({ source: 1, action: "abstract" }), "Abstract for Rivers");
	assert.match(await mixed.tool.call({ source: 2, action: "read" }), /S2 p\. 1/);
	Zotero.CitationGraph.localPDF = async item => pdfs[item.id - 1];
	const restored = await readAll(api, main, "", { keys: ["FILE1"] });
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
	const result = await readAll(api, main, "Methods", { keys: ["FILE1", "FILE1", "FILE2"] });
	assert.match(result.paper, /S1 Rivers[\s\S]*\[S2 p\. 3\]/);
	assert.equal(result.sources.length, 2);
	assert.equal(result.warnings.length, 1);
	assert.match(result.sources[1].excerpts[2].text, /algorithm/);
	assert.match((await readAll(api, main, "", { keys: ["FILE2"] })).paper, /\[p\. 1\]/);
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
	assert.equal(result.tool, undefined);
	await assert.rejects(api.context(main, "", { range: "selection", keys: ["FILE1"] }), /单篇/);
	await assert.rejects(api.context(main, "", { turn: { cancelled: true } }), /停止/);
});

test("MinerU uses read-only all-page CLI, preserves uncovered pages and rejects stale or malformed output", async () => {
	const { api, main, data, calls } = fixture();
	const read = () => readAll(api, main, "", { mineru: true });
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

test("long documents reach the agent intact while UI excerpts remain bounded", async () => {
	const { api, main, pages } = fixture();
	pages.splice(0, pages.length, "Introduction ".repeat(9000) + "distinctKeyword");
	const result = await readAll(api, main, "distinctKeyword", { keys: ["FILE1"] });
	assert.equal(result.sources.length, 2);
	assert.equal(result.paper.split(pages[0]).length, 3);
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
	const read = async query => (await readAll(api, main, query)).sources[0].excerpts[0].text;
	assert.match(await read("river basin"), /first river basin/);
	assert.equal(await read(""), pages[0].slice(0, 240));
});

test("quoted evidence must occur on the retrieved page of the named source", async () => {
	const { api, main } = fixture();
	const result = await readAll(api, main, "", { keys: ["FILE1"] });
	result.checkQuotes("[S2 p. 3]⟦Methods A new algorithm⟧ [S1 p. 2]⟦algorithm⟧ [S4 p. 1]⟦Cover⟧");
	assert.equal(result.sources[1].quotes[0].text, "Methods A new algorithm");
	assert.equal(result.sources[0].quotes, undefined);
	assert.match(result.warnings.at(-1), /^2 处/);
});

test("annotations alone remain question context, never page evidence, excerpts or verified quotations", async () => {
	const { api, main, pages } = fixture();
	pages[2] = "";
	for (const range of ["pages", undefined]) {
		const result = await api.context(main, "Follow up", range ? { range, pages: "3", annotations: true } : {});
		const text = range ? result.paper : await result.tool.call({ source: 1, action: "annotations", pages: "3" });
		assert.deepEqual([...result.sources[0].annotationPages], [3]);
		assert.match(result.sources[0].kind, /批注/);
		assert.match(text, /划线.*algorithm[\s\S]*用户批注.*Follow up/);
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
	const result = await readAll(api, main, "", { mineru: true });
	assert.match(result.paper, /Optical formula/);
	result.checkQuotes("[p. 3]⟦Optical formula⟧ [p. 3]⟦A new algorithm⟧ [p. 1]⟦Cover⟧");
	assert.deepEqual(Array.from(result.sources[0].quotes, q => q.text), ["Cover"]);
	assert.match(result.warnings.at(-1), /^2 处/);
});

test("paper tool enforces the selected directory, range and image capability, and hides host errors", async () => {
	const { api, main, Zotero } = fixture();
	const turn = {};
	const { tool } = await api.context(main, "", { turn, supportsImages: false });
	for (const args of [{ source: 2 }, { source: "1" }, { pages: "1-7" }, { action: "image", pages: "1" }, { action: "shell" }]) {
		await assert.rejects(tool.call({ action: "read", source: 1, ...args }), /无效|范围/);
	}
	assert.deepEqual(JSON.parse(await tool.call({ action: "search", source: 1, query: "algorithm", pages: "1-2" })).matches, []);
	assert.match(await tool.call({ action: "info", source: 1 }), /4 页/);
	turn.cancelled = true;
	await assert.rejects(tool.call({ action: "read", source: 1 }), /已停止/);
	Zotero.PDFWorker.getFullText = async () => { throw Error("private path /home/user.pdf"); };
	const next = await api.context(main);
	await assert.rejects(next.tool.call({ action: "read", source: 1 }), error => !error.message.includes("private"));
});

test("explicit page and chapter scopes expose no tool that can expand the range", async () => {
	const { api, main } = fixture();
	for (const options of [{ range: "pages", pages: "3" }, { range: "section", section: "Methods" }]) {
		const result = await api.context(main, "", options);
		assert.equal(result.tool, undefined);
		assert.match(result.paper, /new algorithm/);
		assert.doesNotMatch(result.paper, /Measurements|Cover/);
	}
});

test("reading notes before or after the paper preserves both kinds of coverage without promoting notes to evidence", async () => {
	const { api, main } = fixture();
	for (const actions of [["read", "annotations"], ["annotations", "read"]]) {
		const result = await api.context(main);
		for (const action of actions) await result.tool.call({ action, source: 1, pages: action === "read" ? "1" : "3" });
		const [source] = result.sources;
		assert.match(source.kind, /批注/);
		assert.match(source.kind, /PDF/);
		assert.deepEqual([...source.pages], [1]);
		assert.deepEqual([...source.annotationPages], [3]);
		result.checkQuotes("[p. 3]⟦Follow up⟧ [p. 1]⟦Cover⟧");
		assert.deepEqual(Array.from(source.quotes, q => q.text), ["Cover"]);
	}
});

test("a selection keeps its verified location without suppressing further PDF retrieval", async () => {
	const { api, main } = fixture();
	const result = await api.context(main, "", { selection: "new algorithm" });
	assert.match(result.paper, /\[p\. 3\]\nnew algorithm/);
	assert.doesNotMatch(result.paper, /Cover|Measurements|Methods/);
	assert.match(await result.tool.call({ action: "read", source: 1, pages: "4" }), /Measurements/);
	result.checkQuotes("[p. 3]⟦new algorithm⟧ [p. 4]⟦Measurements⟧ [p. 3]⟦Methods⟧");
	assert.deepEqual(Array.from(result.sources[0].quotes, q => q.text), ["new algorithm", "Measurements"]);
});

test("a supporting phrase is verifiable but substituting typeset math for raw PDF text is not", async () => {
	const { api, main, pages } = fixture();
	const phrase = "We divide the rainfall total by";
	pages[3] = phrase + " √n to obtain the index.";
	const result = await api.context(main);
	assert.match(await result.tool.call({ action: "read", source: 1, pages: "4" }), /√n/);
	result.checkQuotes("[p. 4]⟦" + phrase + " \\sqrt{n} to obtain the index.⟧ [p. 4]⟦" + phrase + "⟧ [p. 4]⟦" + pages[3] + "⟧");
	assert.deepEqual(Array.from(result.sources[0].quotes, q => q.text), [phrase, pages[3]]);
	assert.match(result.warnings.at(-1), /^1 处/);
});

test("numbered PDF selections restrict evidence to their original pages, even with repeated words", async () => {
	const { api, main, pages } = fixture();
	pages[0] = "A new algorithm";
	const result = await api.context(main, "", { passages: [
		{ page: 3, text: "new algorithm" }, { page: 4, text: "Measurements" },
		{ page: 2, text: "Methods" }, { page: 1, endPage: 2, text: "algorithm I. Introduction" }
	] });
	assert.deepEqual([...result.sources[0].pages], [3, 4]);
	result.checkQuotes("[p. 1]⟦new algorithm⟧ [p. 3]⟦new algorithm⟧ [p. 3]⟦Methods⟧ [p. 4]⟦Measurements⟧");
	assert.deepEqual(Array.from(result.sources[0].quotes, q => [q.page, q.text]), [[3, "new algorithm"], [4, "Measurements"]]);
});
