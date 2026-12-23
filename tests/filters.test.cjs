const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { compile, paperCounts } = vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../content/filters.js"), "utf8") + "\nPaperFilters", { Map });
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
