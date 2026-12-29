const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function setup(fetch, options = {}) {
	const calls = [], actions = [], prefs = new Map();
	const Zotero = {
		HTTP: { async request(method, url) {
			assert.equal(method, "GET");
			calls.push(url);
			return { responseText: JSON.stringify(await fetch(url)) };
		} },
		Items: { get: id => ({ getField: () => "10.1234/sample." + id }) },
		Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) },
		launchURL: url => actions.push(url),
		Utilities: { Internal: { copyTextToClipboard: text => actions.push(text) } },
		getMainWindow: () => options.win
	};
	const source = fs.readFileSync("src/discovery.js", "utf8");
	const query = vm.runInNewContext(source + "\nPaperDiscovery.session()", { Zotero });
	const papers = new Map([["1", { title: "Glacier Atlas", tags: ["weather"] }], ["2", { title: "Ocean", tags: [] }]]);
	return { call: (kind, value) => query(papers, kind, value), calls, actions };
}

const link = n => "https://openalex.org/W" + n;
test("OpenAlex only receives scoped identifiers and uses directed citations and actual shared references", async () => {
	const { call, calls, actions } = setup(url => {
		if (!url.includes("?filter=")) {
			const first = url.includes("sample.1");
			return { id: link(first ? 1 : 2), related_works: [link(9)], referenced_works: [link(3), link(first ? 4 : 5)] };
		}
		return { results: [
			{ id: link(3), title: "Glacier: Atlas", doi: "https://doi.org/10.1234/found", authorships: [] },
			{ id: "javascript:bad()", title: "ignored" }
		] };
	});
	await assert.rejects(call("shared", ["1", "1"]));
	await assert.rejects(call("citing", ["9"]));
	assert.equal(calls.length, 0);
	const rows = await call("shared", ["1", "2"]);
	assert.equal(new URL(calls.at(-1)).searchParams.get("filter"), "openalex:W3");
	assert.equal(rows.length, 1);
	assert.equal(rows[0].known, true);
	await call("open", [rows[0].token]);
	await call("import", [rows[0].token]);
	assert.deepEqual(actions, [link(3), "10.1234/found"]);
	for (const [kind, filter] of [["similar", "openalex:W9"], ["references", "openalex:W3|W4"], ["citing", "cites:W1"]]) {
		await call(kind, ["1"]);
		assert.equal(new URL(calls.at(-1)).searchParams.get("filter"), filter);
	}
	await assert.rejects(call("open", [rows[0].token]));
	await assert.rejects(call("open", ["https://example.org"]));
	assert.equal(calls.length, 6);
	assert.ok(calls.every(url => !/Glacier|weather|Ocean/.test(url)));
});

test("conference rounds keep independent stars, honor time zones and never launch a non-web link", async () => {
	const conf = (timezone, id) => ({ id, timezone, timeline: [
		{ deadline: "2099-04-01 23:59:59", abstract_deadline: "2099-03-01 23:59:59" },
		{ deadline: "2099-04-03 23:59:59" }, { deadline: "TBD" }, { deadline: "2000-01-01 01:00:00" }
	], year: 2099, link: "file:///private" });
	const { call } = setup(() => [{ title: "Sample", rank: { ccf: "A" }, sub: "SC",
		confs: [conf("AoE", "one"), conf("PT", "two"), conf("UTC+8", "three"), conf("Bad", "four")] }]);
	const rows = await call("calendar");
	assert.equal(rows.length, 6);
	assert.equal(rows[0].due, Date.parse("2099-04-01T15:59:59Z"));
	assert.equal(rows[1].due, Date.parse("2099-04-02T06:59:59Z"));
	assert.equal(rows[2].due, Date.parse("2099-04-02T11:59:59Z"));
	await assert.rejects(call("open", [rows[0].token]));
	assert.equal(await call("star", [rows[0].token]), true);
	const after = await call("calendar");
	assert.equal(after.filter(row => row.starred).length, 1);
	assert.equal(await call("star", [after[0].token]), false);
});

test("daily recommendations keep the user profile local, exclude replacements and recover from throttling", async () => {
	const entries = ["Coast", "Weather Atlas", "Glacier"].map((title, i) => ({
		getElementsByTagNameNS: (_, name) => [{ textContent: ({
			title, id: "oai:arXiv.org:2601.0000" + i + "v1", announce_type: i === 2 ? "replace" : "new"
		})[name] || "" }]
	}));
	class DOMParser {
		parseFromString() { return { documentElement: { localName: "feed" }, querySelectorAll: () => entries }; }
	}
	let attempt = 0;
	const { call, calls } = setup(() => {
		if (!attempt++) throw Object.assign(Error(), { status: 429 });
		return "feed";
	}, { win: { DOMParser } });
	await assert.rejects(call("daily", "../bad"));
	await assert.rejects(call("daily", "cs.CR"), /限额/);
	const rows = await call("daily", "cs.CR");
	assert.equal(rows.length, 2);
	assert.equal(rows[0].title, "Weather Atlas");
	assert.match(rows[0].reason, /weather/);
	assert.equal(calls.length, 2);
	assert.ok(calls.every(url => url === "https://rss.arxiv.org/atom/cs.CR"));
});
