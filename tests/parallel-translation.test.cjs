const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../src/parallel-translation.js"), "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));
const blocks = ["A flock", "A school", "A herd"].map((text, pageIndex) => ({ id: "p" + pageIndex, pageIndex, text }));
const valid = passages => JSON.stringify(passages.map(({ id, text }) => ({ id, text: "译 " + text })).reverse());

function fixture() {
	const files = new Map(), requests = [], results = [], errors = [], progress = [];
	const attachment = { id: 4, libraryID: 2, key: "FIXTURE1", attachmentHash: "first" };
	const IOUtils = {
		async exists(path) { return files.has(path); },
		async readJSON(path) { return JSON.parse(files.get(path)); },
		async makeDirectory() {},
		async writeJSON(path, data, options) {
			assert.ok(options.tmpPath !== path);
			files.set(path, JSON.stringify(data));
		}
	};
	const Zotero = {
		getMainWindow: () => ({ PathUtils: { join, profileDir: "profile" }, IOUtils }),
		Prefs: { get: () => "dictionary" }
	};
	class CodexClient {
		async ask({ prompt }) {
			const payload = JSON.parse(prompt.split("\n").at(-1));
			requests.push(payload);
			return harness.answer(payload.passages);
		}
		close() {}
	}
	const harness = {
		files, requests, results, errors, progress, attachment, IOUtils, Zotero, answer: valid,
		start: () => vm.runInNewContext(source + "\nParallelTranslation", { Zotero, CodexClient, setTimeout, clearTimeout }),
		create(options = {}, api = harness.start()) {
			return api.create({
				attachment, onResult: (id, text) => results.push([id, text]), onError: message => errors.push(message),
				onProgress: (done, total) => progress.push([done, total]), ...options
			});
		}
	};
	return harness;
}

test("opening sends nothing, reading priority changes between batches, reopening requests only uncached text", async () => {
	const h = fixture();
	const first = h.create();
	first.add(blocks);
	await tick();
	assert.equal(h.requests.length, 0);
	const wait = Promise.withResolvers();
	h.answer = () => wait.promise;
	first.resume();
	await tick();
	first.prioritize(2);
	h.answer = valid;
	wait.resolve(valid([blocks[0]]));
	await tick();
	assert.deepEqual(h.requests.map(request => request.passages[0].id), ["p0", "p2", "p1"]);
	assert.deepEqual(h.progress.at(-1), [3, 3]);
	first.close();
	const second = h.create();
	second.add([...blocks.slice(0, 2), { ...blocks[2], text: "Another herd" }]);
	await tick();
	assert.deepEqual(h.progress.at(-1), [2, 3]);
	second.resume();
	await tick();
	assert.equal(h.requests.length, 4);
	assert.deepEqual(h.results.at(-1), ["p2", "译 Another herd"]);
	second.close();
	h.attachment.attachmentHash = "replacement";
	const changed = h.create();
	changed.add(blocks);
	await tick();
	assert.deepEqual(h.progress.at(-1), [0, 3]);
	changed.close();
});

test("cross-page context follows physical page order without merging page anchors", async () => {
	const h = fixture();
	const s = h.create();
	const end = { id: "0-2", pageIndex: 0, text: "continued from the previous page" };
	s.add([blocks[1], blocks[2], blocks[0], end]);
	s.prioritize(1);
	s.resume();
	await tick();
	assert.deepEqual(h.requests[0].context, { before: end.text, after: blocks[2].text });
	assert.deepEqual(h.requests[0].passages, [{ id: "p1", text: "A school" }]);
	assert.equal(h.results.length, 4);
	s.close();
});

test("same-page translations match IDs in any order and reject duplicate, missing or invented IDs", async () => {
	const samePage = blocks.map(block => ({ ...block, pageIndex: 1 }));
	for (const bad of [[blocks[0]], [blocks[0], blocks[1], blocks[1]], [...blocks.slice(0, 2), { id: "x", text: "X" }]]) {
		const h = fixture();
		h.answer = () => valid(bad);
		const s = h.create();
		s.add(samePage);
		s.resume();
		await tick();
		assert.equal(h.errors.length, 1);
		assert.equal(h.files.size, 0);
		assert.equal(h.results.length, 0);
		h.answer = valid;
		s.resume();
		await tick();
		assert.deepEqual(h.results, blocks.map(({ id, text }) => [id, "译 " + text]));
		s.close();
	}
});

test("a paused request cannot publish late results, selections can still use their own context", async () => {
	const h = fixture();
	const wait = Promise.withResolvers();
	h.answer = () => wait.promise;
	const s = h.create();
	s.add(blocks);
	s.resume();
	await tick();
	s.pause();
	h.answer = valid;
	assert.equal(await s.selection("群", "动物群", "en"), "译 群");
	assert.equal(h.requests.at(-1).context, "动物群");
	wait.resolve(valid([blocks[0]]));
	await tick();
	assert.equal(h.results.length, 0);
	s.resume();
	await tick();
	assert.deepEqual(h.progress.at(-1), [3, 3]);
	s.close();
});

test("Translate for Zotero uses configured service and explicit languages, never caches its error message", async () => {
	const h = fixture();
	const calls = [];
	h.Zotero.PDFTranslate = { api: {
		async translate(raw, options) {
			calls.push([raw, options]);
			return calls.length === 1 ? { status: "fail", result: "secret" } : { status: "success", result: "群" };
		}
	} };
	const s = h.create({ service: "zotero" });
	s.add([blocks[0]]);
	s.resume();
	await tick();
	assert.equal(h.errors.length, 1);
	assert.doesNotMatch(h.errors[0], /secret/);
	assert.equal(h.files.size, 0);
	s.resume();
	await tick();
	assert.deepEqual(h.results, [["p0", "群"]]);
	assert.equal(calls[1][1].langto, "zh-CN");
	assert.equal(calls[1][1].service, "dictionary");
	assert.equal(calls[1][1].itemID, 4);
	await s.selection("群", "", "en");
	assert.equal(calls[2][1].langto, "en-US");
	assert.equal(calls[2][1].langfrom, "zh-CN");
	assert.equal(h.requests.length, 0);
	s.close();
});

test("two readers share completed translations, a failed disk write retries without another model call", async () => {
	const h = fixture(), api = h.start();
	const first = h.create({}, api), second = h.create({}, api);
	const save = h.IOUtils.writeJSON;
	h.IOUtils.writeJSON = async () => { throw Error("disk full"); };
	first.add([blocks[0]]);
	first.resume();
	await tick();
	assert.deepEqual(h.errors, ["disk full"]);
	h.IOUtils.writeJSON = save;
	first.resume();
	second.add([blocks[0]]);
	second.resume();
	await tick();
	assert.equal(h.requests.length, 1);
	assert.deepEqual(h.results, [["p0", "译 A flock"], ["p0", "译 A flock"]]);
	assert.equal(h.files.size, 1);
	first.close();
	second.close();
});
