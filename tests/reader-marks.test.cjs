const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const pdf = { id: 21, libraryID: 5, key: "ICE" };
const bookmark = { type: "书签", text: "Cloud", page: 2, x: 0, y: .31 };
const pin = { type: "固定译文", text: "Rain", translation: "雨", language: "简体中文", page: 3, rects: [[0, 20, 35, 32]] };

function setup() {
	const files = new Map();
	const IOUtils = {
		makeDirectory: async () => {},
		exists: async key => files.has(key),
		readJSON: async key => structuredClone(files.get(key)),
		writeJSON: async (key, data) => files.set(key, structuredClone(data))
	};
	const Zotero = { getMainWindow: () => ({ IOUtils, PathUtils: { profileDir: "test", join: (...args) => args.join("/") } }) };
	const api = vm.runInNewContext(readFileSync("src/reader-marks.js", "utf8") + "\nReaderMarks", { Zotero });
	return { api, files, IOUtils };
}

test("serialize bookmark and pin changes, preserve other attachments and detect stale edits", async () => {
	const { api, files } = setup();
	const other = { ...pdf, id: 22, libraryID: 6 };
	await Promise.all([api.save(pdf, bookmark), api.save(pdf, pin), api.save(other, pin), api.save(pdf, pin)]);
	const values = async item => {
		let result;
		await api.watch({}, item, saved => { result = saved; });
		return result;
	};
	assert.equal(files.size, 2);
	assert.deepEqual(await values(pdf), [bookmark, pin]);
	const revised = { ...bookmark, text: "New" };
	await api.save(pdf, revised, bookmark);
	await assert.rejects(api.save(pdf, null, bookmark), /已更改/);
	await api.save(pdf, null, pin);
	assert.deepEqual(await values(pdf), [revised]);
	assert.deepEqual(await values(other), [pin]);
});

test("never overwrite unreadable files or report invalid coordinates as saved", async () => {
	const { api, files, IOUtils } = setup();
	await assert.rejects(api.save(pdf, { ...pin, rects: [[4, 0, 1, 8]] }), /有效/);
	await assert.rejects(api.save({ ...pdf, deleted: true }, pin), /删除/);
	assert.equal(files.size, 0);
	await api.save(pdf, bookmark);
	const key = files.keys().next().value;
	files.set(key, ["invalid"]);
	await assert.rejects(api.save(pdf, pin), /保留/);
	assert.deepEqual(files.get(key), ["invalid"]);
	files.delete(key);
	const write = IOUtils.writeJSON;
	IOUtils.writeJSON = async () => { throw Error("denied"); };
	await assert.rejects(api.save(pdf, bookmark), /denied/);
	IOUtils.writeJSON = write;
	await api.save(pdf, pin);
	assert.deepEqual(files.get(key), [pin]);
});

test("restore the viewport within a page after changing zoom and horizontal offset", () => {
	const { api } = setup();
	const container = { scrollLeft: 50, scrollTop: 1300, getBoundingClientRect: () => ({ left: 50, top: 20 }) };
	let scale = 1;
	const viewer = { currentPageNumber: 2, container, pagesCount: 3, getPageView: i => ({
		div: { getBoundingClientRect: () => ({
			left: 50 - container.scrollLeft, top: 20 + i * 900 * scale - container.scrollTop,
			width: 600 * scale, height: 900 * scale
		}) }
	}) };
	const origin = api.point(viewer);
	scale = 1.5;
	viewer.currentPageNumber = 1;
	container.scrollLeft = container.scrollTop = 0;
	api.restore(viewer, origin);
	assert.equal(viewer.currentPageNumber, 2);
	assert.equal(container.scrollTop, 1950);
	assert.equal(container.scrollLeft, 75);
	assert.throws(() => api.restore(viewer, { ...origin, page: 5 }), /失效/);
});
