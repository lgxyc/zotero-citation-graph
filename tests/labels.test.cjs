const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = path.resolve(__dirname, "../content/labels.js");
const catalog = fs.readFileSync(path.resolve(__dirname, "../content/ccf-venues.js"), "utf8");
const { paperLabel, venueInfo, ccfVenues } = vm.runInNewContext(catalog + fs.readFileSync(script, "utf8") + "\n({ paperLabel, venueInfo, ccfVenues })", {}, { filename: script });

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
	assert.equal(paperLabel({ venue: "IEEE Transactions on Dependable and Secure Computing" }), "tdsc");
	assert.equal(paperLabel({ title: "01-21-标题：副标题", journalAbbreviation: "ABC" }), "abc,01-21");
});

test("graph labels and previews share abbreviations while preserving the full venue", () => {
	for (const [venue, expected] of [
		["IEEE Transactions on Neural Networks and Learning Systems", "TNNLS"],
		["IEEE Transactions on Dependable & Secure Computing", "TDSC"],
		["IEEE Transactions on Knowledge and Data Engineering", "TKDE"],
		["IEEE/ACM Transactions on Networking", "TON"],
		["ACM Transactions on Example Systems", "TES"],
		["Proceedings of the 19th International Conference on Example Systems", "ICES"],
		["2025 IEEE Symposium on Example Systems (SES)", "SES"],
		["Neural Information Processing Systems (NeurIPS)", "NeurIPS"],
		["International Conference on Machine Learning and Applications (ICMLA)", "ICMLA"],
		["Proceedings of Example Systems (EXS '24)", "EXS"],
		["IACR Cryptology ePrint Archive", "EPRINT"],
		["IEEE Symposium on Security & Privacy", "SP"]
	]) {
		assert.equal(venueInfo({ venue }).label, expected);
		assert.equal(venueInfo({ venue }).fullName, venue);
		assert.equal(paperLabel({ venue }), expected.toLowerCase());
	}
});

test("use explicit abbreviations and ignore ordinary words and edition markers", () => {
	const journal = "IEEE Transactions on Information Forensics & Security (TIFS)";
	const proceedings = "Proceedings of the International Conference on Machine Learning";
	const unknown = "Journal of Fast Measurements (Online)";
	assert.equal(venueInfo({ venue: journal }).label, "TIFS");
	assert.equal(venueInfo({ venue: journal }).fullName, journal);
	assert.equal(venueInfo({ conferenceName: "ICML", venue: proceedings }).fullName, proceedings);
	assert.equal(venueInfo({ venue: unknown }).label, "JFM");
	assert.equal(venueInfo({ venue: unknown.toUpperCase() }).label, "JFM");
	assert.equal(venueInfo({ venue: unknown, journalAbbreviation: unknown }).label, "JFM");
	assert.equal(venueInfo({ venue: "IEEE Transactions on Dependable and Secure Computing", journalAbbreviation: "IEEE Trans. Dependable Secure Comput." }).label, "TDSC");
	assert.equal(venueInfo({ venue: "ACM Transactions on Sensor Networks", journalAbbreviation: "TOSN" }).label, "TOSN");
	assert.equal(venueInfo({ outlet: "Proceedings of Example Systems (EXS)", conferenceName: "Example Systems" }).label, "EXS");
	assert.equal(venueInfo({ venue: "计算机学报" }).label, "计算机学报");
	assert.equal(venueInfo({ venue: unknown, journalAbbreviation: "J. Fast Meas." }).label, "J. Fast Meas.");
	assert.equal(venueInfo({}).label, "");
	assert.equal(venueInfo({ url: "https://arxiv.org/abs/example" }).label, "ARXIV");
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

test("each 2026 CCF journal and conference matches its recorded name and type", () => {
	assert.equal(ccfVenues.length, 338);
	for (const [itemType, rank, , venue] of ccfVenues) {
		assert.equal(venueInfo({ itemType, venue }).ccf, rank, venue);
	}
	assert.equal(venueInfo({ venue: "IEEE Transactions on Neural Networks and Learning Systems" }).ccf, "B");
	assert.equal(venueInfo({ venue: "IEEE Transactions on Dependable & Secure Computing" }).ccf, "A");
	assert.equal(venueInfo({ venue: "2025 44th International Symposium on Reliable Distributed Systems (SRDS)" }).ccf, "B");
	assert.equal(venueInfo({ conferenceName: "ICML 2025" }).ccf, "A");
	assert.equal(venueInfo({ venue: "Proceedings of the 2025 IEEE Symposium on Security and Privacy (SP)" }).ccf, "A");
	assert.equal(venueInfo({ venue: "Proceedings of the 2025 ACM SIGSAC Conference on Computer and Communications Security" }).ccf, "A");
	assert.equal(venueInfo({ venue: "IEEE Transactions on Information Forensics & Security (TIFS)" }).ccf, "A");
	assert.equal(venueInfo({ venue: "Fast Software Encryption", conferenceName: "FSE" }).ccf, "B");
	assert.equal(venueInfo({ journalAbbreviation: "TIFS" }).ccf, "A");
	for (const conferenceName of ["USENIX ATC", "ACM SIGOPS ATC", "Neural Information Processing Systems (NeurIPS)"]) {
		assert.equal(venueInfo({ conferenceName }).ccf, "A", conferenceName);
	}
	assert.equal(venueInfo({ venue: "ASE", itemType: "journalArticle" }).ccf, "B");
	assert.equal(venueInfo({ venue: "ASE", itemType: "conferencePaper" }).ccf, "A");
});

test("no CCF badge for collisions, generated initials, workshops or unlisted venues", () => {
	for (const item of [
		{}, { venue: "FSE", itemType: "conferencePaper" }, { venue: "CC", itemType: "journalArticle" },
		{ venue: "ASE" }, { venue: "TCC" }, { venue: "Computational Visual Media" }, { venue: "ICML", itemType: "book" },
		{ venue: "IEEE Transactions on Digital Signal Capture" }, { venue: "Unrelated Journal", journalAbbreviation: "TDSC" },
		{ venue: "IEEE Symposium on Security and Privacy Workshops" }, { venue: "Workshop on Sampling (ICML)" },
		{ venue: "ICML (Workshop)" }, { venue: "IEEE Symposium on Security and Privacy (Workshops)" },
		{ venue: "ICML Workshops", conferenceName: "ICML" }, { venue: "ICML", conferenceName: "INFOCOM" },
		{ venue: "IEEE Transactions on Neural Networks and Learning Systems", journalAbbreviation: "TIFS" },
		{ venue: "Future Generation Computer Systems" }, { venue: "TIFS", itemType: "conferencePaper" }
	]) assert.equal(venueInfo(item).ccf, "", JSON.stringify(item));
});
