const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function setup(fetch, options = {}) {
	const calls = [], actions = [], prefs = new Map();
	const Zotero = {
		HTTP: { async request(method, url, config) {
			assert.equal(method, "GET");
			calls.push(url);
			return { responseText: JSON.stringify(await fetch(url, config)) };
		} },
		Items: { get: id => ({ getField: () => options.doi ? options.doi(id) : "10.1234/sample." + id }) },
		Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) },
		launchURL: url => actions.push(url),
		Utilities: { Internal: { copyTextToClipboard: text => actions.push(text) } },
		getMainWindow: () => ({ URL, AbortController, ...options.win })
	};
	const source = fs.readFileSync("src/discovery.js", "utf8");
	const query = vm.runInNewContext(source + "\nPaperDiscovery.session()", { Zotero, PaperChat: options.chat, PaperImport: { candidates: (_, rows) => actions.push(rows.map(r => r.identifier || r.url).join("\n")) } });
	const papers = new Map([["1", { title: "Glacier Atlas", tags: ["weather"] }], ["2", { title: "Ocean", tags: [] }]]);
	return { call: (kind, value) => query(papers, kind, value), calls, actions, papers, cancel: query.cancel };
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
	const { rows } = await call("shared", ["1", "2"]);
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
	const { rows } = await call("calendar");
	assert.equal(rows.length, 6);
	assert.equal(rows[0].due, Date.parse("2099-04-01T15:59:59Z"));
	assert.equal(rows[1].due, Date.parse("2099-04-02T06:59:59Z"));
	assert.equal(rows[2].due, Date.parse("2099-04-02T11:59:59Z"));
	await assert.rejects(call("open", [rows[0].token]));
	assert.equal(await call("star", [rows[0].token]), true);
	const { rows: after } = await call("calendar");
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
	const { rows } = await call("daily", "cs.CR");
	assert.equal(rows.length, 2);
	assert.equal(rows[0].title, "Weather Atlas");
	assert.match(rows[0].reason, /weather/);
	assert.equal(calls.length, 2);
	assert.ok(calls.every(url => url === "https://rss.arxiv.org/atom/cs.CR"));
});

test("rankings use ISO weeks, carry selection across pages and launch only verified code and PDF links", async () => {
	const paper = i => ({ paper: { id: "2601." + (10000 + i), title: "Atlas " + i, summary: "Example",
		upvotes: i, githubRepo: i ? "https://github.com.evil.invalid/a/b" : "https://github.com/example/atlas" } });
	const { call, calls, actions, cancel } = setup(url => new URL(url).searchParams.get("p") === "1"
		? [paper(1), paper(50)] : Array.from({ length: 50 }, (_, i) => paper(i)));
	await assert.rejects(call("popular", { period: "date", date: "2024-02-31" }));
	const page = await call("popular", { period: "week", date: "2024-12-30" });
	assert.equal(new URL(calls[0]).searchParams.get("week"), "2025-W01");
	assert.equal(page.more, true);
	const next = await call("more");
	assert.equal(next.rows.length, 51);
	assert.equal(next.more, false);
	const token = page.rows[0].token;
	await call("code", [token]);
	await call("pdf", [token]);
	await assert.rejects(call("code", [next.rows[1].token]));
	await call("import", [token, next.rows.at(-1).token]);
	assert.deepEqual(actions, ["https://github.com/example/atlas", "https://arxiv.org/pdf/2601.10000", "arXiv:2601.10000\narXiv:2601.10050"]);
	cancel();
	await assert.rejects(call("import", [token]));
	await call("popular", { period: "month", date: "2025-01-01" });
	await assert.rejects(call("import", [token]));
	assert.equal(new URL(calls.at(-1)).searchParams.get("month"), "2025-01");
});

test("recent citations attribute every local source, omit private fields and skip unavailable identifiers", async () => {
	const { call, calls, papers, actions } = setup(url => {
		const params = new URL(url).searchParams;
		if (params.get("filter").startsWith("doi:")) return { results: [
			{ id: link(1), doi: "10.1234/sample.1" }, { id: link(2), doi: "10.48550/arxiv.2601.10000" }
		] };
		assert.match(params.get("filter"), /^cites:W1\|W2,from_publication_date:\d{4}-\d\d-\d\d$/);
		const row = { id: link(3), title: "Wind", referenced_works: [link(1), link(2)],
			abstract_inverted_index: { Day: [1], Clear: [0] }, best_oa_location: { pdf_url: "file:///anything" } };
		return { results: [row, row, { ...row, id: link(4), referenced_works: [] }] };
	}, { doi: id => id === 1 ? "10.1234/sample.1" : "" });
	papers.get("2").url = "https://arxiv.org/abs/2601.10000v2";
	papers.set("3", { title: "Secret", tags: ["classified"] });
	const result = await call("recent", 30);
	assert.equal(result.rows.length, 1);
	const [row] = result.rows;
	assert.deepEqual([...row.cited], ["Glacier Atlas", "Ocean"]);
	assert.equal(row.abstract, "Clear Day");
	assert.match(result.note, /跳过 1/);
	assert.equal(calls.length, 2);
	assert.doesNotMatch(calls.join(""), /Secret|classified|Glacier|Ocean|weather/);
	await assert.rejects(call("pdf", [row.token]));
	await call("import", [row.token]);
	assert.deepEqual(actions, [link(3)]);
	await assert.rejects(call("recent", 4000));
});

test("search cursors survive network errors and cancellation, and reports receive no local metadata", async () => {
	let attempts = 0, aborts = 0;
	const { call, calls } = setup(async (url, config) => {
		const params = new URL(url).searchParams;
		assert.equal(params.get("search"), "ice & rain");
		if (params.get("cursor") === "*") return { results: [{ id: link(1), title: "Ocean", doi: "10.1234/sample.1",
			abstract_inverted_index: { Cold: [0] } }], meta: { next_cursor: "A+B=" } };
		assert.equal(params.get("cursor"), "A+B=");
		if (++attempts === 1) throw Object.assign(Error(), { status: 429 });
		if (attempts === 2) await new Promise((_, reject) => config.cancellerReceiver(() => { aborts++; reject(Error()); }));
		return { results: [{ id: link(2), title: "Second" }] };
	}, { chat: { async screenDiscovery(rows, question, signal) {
		assert.equal(signal.aborted, false);
		assert.equal(question, "Compare");
		assert.equal(rows.length, 2);
		assert.equal(rows[0].abstract, "Cold");
		assert.ok(!("match" in rows[0]));
		return "Screened";
	} } });
	const page = await call("search", "ice & rain");
	assert.equal(page.rows[0].match, "DOI 相同");
	await assert.rejects(call("more"), /限额/);
	const pending = call("more");
	await call("cancel");
	await assert.rejects(pending, /取消/);
	assert.equal(aborts, 1);
	const next = await call("more");
	assert.equal(calls.length, 4);
	assert.equal(next.rows.length, 2);
	const tokens = next.rows.map(r => r.token);
	assert.equal(await call("screen", { tokens, question: "Compare" }), "Screened");
	await assert.rejects(call("screen", { tokens: [tokens[0], tokens[0]], question: "Compare" }));
});

test("large scopes split seed lookups and citation pages without duplicating articles", async () => {
	const { call, papers, calls } = setup(url => {
		const filter = new URL(url).searchParams.get("filter");
		if (filter.startsWith("doi:")) {
			const ids = filter.slice(4).split("|");
			assert.ok(ids.length <= 40);
			return { results: ids.map(id => ({ doi: id, id: link(id.split(".").at(-1)) })) };
		}
		const cites = filter.split(",")[0].slice(6).split("|");
		assert.ok(cites.length <= 50);
		return { results: [{ id: link(900), title: "Survey", referenced_works: [link(cites[0].slice(1))] }] };
	});
	for (let id = 3; id <= 51; id++) papers.set(String(id), { title: "Study " + id });
	const page = await call("recent", 90);
	assert.equal(page.more, true);
	const next = await call("more");
	assert.equal(next.more, false);
	assert.equal(next.rows.length, 1);
	assert.deepEqual([...next.rows[0].cited], ["Glacier Atlas", "Study 51"]);
	assert.equal(page.rows[0].token, next.rows[0].token);
	assert.equal(calls.length, 4);
});

test("cancelling a comparison aborts the active model and does not invalidate a subsequent retry", async () => {
	let aborted = false;
	const { call } = setup(() => ({ results: [1, 2].map(i => ({
		id: link(i), title: "Survey " + i, abstract_inverted_index: { Survey: [0] }
	})) }), { chat: { async screenDiscovery(_, __, signal) {
		if (aborted) return "Retry";
		await new Promise(resolve => signal.addEventListener("abort", () => {
			aborted = true;
			resolve();
		}));
		return "Late answer";
	} } });
	const { rows } = await call("search", "survey");
	const arg = { tokens: rows.map(r => r.token), question: "Compare" };
	const screen = call("screen", arg);
	await call("cancel");
	await assert.rejects(screen, /取消/);
	assert.ok(aborted);
	assert.equal(await call("screen", arg), "Retry");
});
