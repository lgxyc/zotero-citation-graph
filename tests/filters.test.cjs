const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { compile, paperCounts, venueOptions } = vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../content/filters.js"), "utf8") + "\nPaperFilters", { Map }, { filename: path.resolve(__dirname, "../content/filters.js") });
const papers = [
	{ year: 2026, authors: ["A", "A"], title: "One", abstract: "Study", reading: { name: "精读" } },
	{ year: 2026, authors: ["A", "B"], title: "Two", reading: { name: "浏览" } },
	{ year: 2024, authors: ["C"], title: "Three", reading: { name: "精读" } },
	{ year: null, authors: ["A"], title: "Four" }
];

test("each paper contributes once per value, and unknown years have no bar", () => {
	assert.equal(paperCounts(papers, "authors").get("A"), 3);
	assert.deepEqual([...paperCounts(papers, "year")], [[2026, 2], [2024, 1]]);
});

test("counts retain alternatives in the current facet under the other active filters", () => {
	const matches = compile({ min: "2026", max: "2026", progress: new Map([["精读", "include"]]) });
	assert.deepEqual(papers.filter(matches), [papers[0]]);
	assert.deepEqual([...paperCounts(papers, "year", matches)], [[2026, 1], [2024, 1]]);
	assert.deepEqual([...paperCounts(papers, "progress", matches)], [["精读", 1], ["浏览", 1]]);
	assert.deepEqual([...paperCounts(papers, "authors", matches)], [["A", 1]]);
});

test("included values are alternatives, excluded authors override matches, and keywords span the abstract and title", () => {
	const authors = new Map([["A", "include"], ["B", "exclude"], ["C", "include"]]);
	assert.deepEqual(papers.filter(compile({ authors })), [papers[0], papers[2], papers[3]]);
	assert.deepEqual(papers.filter(compile({ authors, keyword: "study ONE" })), [papers[0]]);
});

test("multiple reading marks honor solo-only filters without changing the shown marks", () => {
	const imported = { name: "已归档", soloFilter: true };
	const checked = { name: "已核对" };
	const documents = [
		{ reading: { ...imported, matches: [imported] } },
		{ reading: { ...imported, matches: [imported, checked] } },
		{ reading: { name: "未读", display: "none" } },
		{ title: "已归档", tags: ["已核对"] }
	];
	assert.deepEqual([...paperCounts(documents, "progress")], [["已归档", 1], ["已核对", 1], ["未读", 1], ["未标记", 1]]);
	const match = mode => compile({ progress: new Map([["已归档", mode]]) });
	assert.deepEqual(documents.filter(match("include")), documents.slice(0, 1));
	assert.deepEqual(documents.filter(match("exclude")), documents.slice(1));
	assert.deepEqual(documents[1].reading.matches, [imported, checked]);
});

test("multiple matching states count once per state even with overlapping choices", () => {
	const one = { name: "待复核" }, two = { name: "组会" };
	const doc = { reading: { ...one, matches: [one, two] } };
	const options = new Map([["待复核", "include"], ["组会", "exclude"]]);
	assert.equal(compile({ progress: options })(doc), false);
	assert.deepEqual([...paperCounts([doc], "progress")], [["待复核", 1], ["组会", 1]]);
});

test("date bounds reject unknown years and venue metadata falls back to the conference and journal", () => {
	const docs = [{ venue: "TIFS", year: 2024 }, { conferenceName: "CCS", year: 2025 }, { journalAbbreviation: "TKDE" }, {}];
	assert.deepEqual([...paperCounts(docs, "outlet")], [["TIFS", 1], ["CCS", 1], ["TKDE", 1], ["未知", 1]]);
	assert.deepEqual(docs.filter(compile({ max: "2025" })), docs.slice(0, 2));
});

test("matching abbreviations are searchable without merging distinct venues", () => {
	const papers = ["Journal of Example Systems", "Journal of Example Studies"].map(venue => ({
		venue, venueInfo: { label: "JES", fullName: venue }
	}));
	const documents = [...papers, { venueInfo: { label: "ARXIV", fullName: "ARXIV" } }, {}];
	assert.deepEqual(documents.filter(compile({ keyword: "jes" })), papers);
	assert.deepEqual(documents.filter(compile({ outlet: new Map([[papers[0].venue, "include"]]) })), [papers[0]]);
	assert.deepEqual([...paperCounts(documents, "outlet").keys()], [...papers.map(p => p.venue), "ARXIV", "未知"]);
});

test("keyword filters include the displayed note or PDF fallback", () => {
	const matches = compile({ keyword: "example" });
	assert.ok(matches({ title: "Demo", pdfAbstract: "Example" }));
	assert.ok(matches({ title: "Demo", noteSummary: "Example" }));
});

test("search combines terms across fields and updates year counts", () => {
	const paper = { title: "Atlas", authors: ["Vale, Robin"], abstract: "Glacier", venue: "Quarterly", year: 2022 };
	for (const keyword of ["atlas", "GLACIER", "Robin Vale", "Quarterly", "Vale glacier atlas quarterly"]) {
		const matches = compile({ keyword });
		assert.deepEqual([...paperCounts([...papers, paper], "year", matches)], [[2022, 1]]);
		assert.equal(compile({ keyword, min: "2023" })(paper), false);
	}
	assert.ok(compile({ keyword: "Forum" })({ conferenceName: "Forum" }));
	assert.ok(compile({ keyword: "JXL" })({ journalAbbreviation: "JXL" }));
});

test("conference editions share counts, inclusion and exclusion without absorbing workshops", () => {
	const full = "Conference on Computer and Communications Security";
	const papers = ["2021 ACM SIGSAC " + full, "Proceedings of the 30th ACM " + full + " (CCS)",
		full.replace("and", "&"), "CCS", "ACM CCS", "CCS Workshop on Privacy"].map(venue => ({
		itemType: "conferencePaper", venue, venueInfo: { label: "CCS", fullName: venue }
	}));
	const options = venueOptions(papers);
	assert.equal(options.size, 2);
	const key = papers[0].venueGroup;
	assert.match(options.get(key).search, /30th/);
	assert.equal(paperCounts(papers, "outlet").get(key), 5);
	for (const mode of ["include", "exclude"]) {
		const matches = compile({ outlet: new Map([[key, mode]]) });
		assert.deepEqual(papers.filter(matches), mode === "include" ? papers.slice(0, 5) : papers.slice(5));
	}
});

test("only unambiguous short forms join a journal, independently of input order", () => {
	const record = (fullName, label) => ({ itemType: "journalArticle", venueInfo: { fullName, label } });
	const docs = [record("JES", "JES"), record("Journal of Example Systems", "JES"),
		record("Journal of Example Studies", "JES"), record("JDS", "JDS"), record("Journal of Data Science", "JDS"),
		{ itemType: "conferencePaper", venue: "JDS" }, {}];
	for (const order of [docs, [...docs].reverse()]) {
		const options = venueOptions(order);
		assert.equal(options.size, 6);
		assert.equal(docs[3].venueGroup, docs[4].venueGroup);
		assert.equal(new Set(docs.slice(0, 3).map(n => options.get(n.venueGroup).label)).size, 3);
		assert.equal(options.get("未知").label, "未知");
	}
});
