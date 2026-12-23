const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = path.resolve(__dirname, "../content/labels.js");
const paperLabel = vm.runInNewContext(fs.readFileSync(script, "utf8") + "\npaperLabel", {}, { filename: path.resolve(__dirname, "../content/labels.js") });

test("only an explicit Zotero short title supplies the paper name", () => {
	const paper = {
		title: "06-014(✅)-Flamingo: Multi-Round Single-Server Secure Aggregation",
		first_author: "Ma", authors: ["Ma", "Woods"],
		venue: "IEEE Symposium on Security and Privacy", year: 2023
	};
	assert.equal(paperLabel(paper), "Ma等(sp'2023,06-014)");
	assert.equal(paperLabel({ ...paper, shortTitle: "  " }), "Ma等(sp'2023,06-014)");
	assert.equal(paperLabel({ ...paper, shortTitle: " Flamingo " }), "Ma等(Flamingo, sp'2023,06-014)");
	assert.equal(paperLabel({ ...paper, shortTitle: "A: User-chosen short title" }), "Ma等(A: User-chosen short title, sp'2023,06-014)");
	assert.equal(paperLabel({ ...paper, first_author: "Rathee", title: "Private Analytics via Streaming, Sketching, and Silently Verifiable Proofs", year: 2024 }), "Rathee等(sp'2024)");
});

test("short titles and journal abbreviations", () => {
	assert.equal(paperLabel({ first_author: "Li", authors: ["Li"], shortTitle: "Demo", title: "Long title",
		venue: "IEEE Transactions on Information Forensics and Security", year: 2019 }), "Li(Demo, tifs'2019)");
	assert.equal(paperLabel({ title: "01-21-标题：副标题", journalAbbreviation: "ABC" }), "abc,01-21");
});

test("missing metadata leaves no empty parentheses or separators", () => {
	assert.equal(paperLabel({ title: "A short title", year: 2024 }), "2024");
	assert.equal(paperLabel({ first_author: "Lee", conferenceName: "CCS 2022", year: 2022 }), "Lee(ccs'2022)");
	assert.equal(paperLabel({ title: "A full title", first_author: "Lee" }), "Lee");
	assert.equal(paperLabel({}), "未命名");
});

test("recognize preprint repositories only for known URLs without a venue", () => {
	assert.equal(paperLabel({ title: "Demo", year: 2024, url: "https://arxiv.org/abs/example" }), "arxiv'2024");
	assert.equal(paperLabel({ title: "Demo", year: 2024, url: "https://eprint.iacr.org/example" }), "eprint'2024");
	assert.equal(paperLabel({ title: "Demo", year: 2024, venue: "ICML", url: "https://arxiv.org/abs/example" }), "icml'2024");
});

test("append only a leading paper number and preserve its zero padding", () => {
	const paper = { first_author: "Lee", authors: ["Lee", "Lin"], venue: "SP", year: 2024 };
	assert.equal(paperLabel({ ...paper, title: "06-023(✅,🥵)-Example" }), "Lee等(sp'2024,06-023)");
	assert.equal(paperLabel({ ...paper, title: "06-023 — Example" }), "Lee等(sp'2024,06-023)");
	assert.equal(paperLabel({ ...paper, title: "Analysis of 06-023-Example" }), "Lee等(sp'2024)");
	assert.equal(paperLabel({ title: "06-023-Example" }), "06-023");
	assert.equal(paperLabel({ title: "06-023-Example", first_author: "Lee" }), "Lee(06-023)");
});
