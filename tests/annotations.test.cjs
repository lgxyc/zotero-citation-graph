const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../src/plugin.js"), "utf8");

async function fixture() {
	const opened = [], prefs = new Map(), items = new Map();
	for (const id of [1, 2, 3]) {
		const paper = { id, libraryID: 1, isRegularItem: () => true, getAttachments: () => [id + 10] };
		const pdf = {
			id: id + 10, libraryID: 1, parentID: id, parentItem: paper, isPDFAttachment: () => true,
			getAnnotations: (trashed, asIDs) => !trashed && asIDs ? [id + 20] : [], fileExists: async () => true
		};
		const note = {
			id: id + 20, key: "KEY" + id, libraryID: 1, parentID: pdf.id, parentItem: pdf, isAnnotation: () => true,
			annotationType: "highlight", annotationText: "Text", annotationColor: "#F4A600", annotationPageLabel: "iii",
			annotationComment: "Review", getTags: () => [{ tag: "Method" }]
		};
		for (const item of [paper, pdf, note]) items.set(item.id, item);
	}
	let reads = 0;
	const Zotero = {
		Prefs: prefs, Reader: { open: (id, { annotationID }) => opened.push([id, annotationID]) },
		Items: {
			async getAsync(id) {
				reads++;
				return Array.isArray(id) ? id.map(key => items.get(key)) : items.get(id);
			},
			async loadDataTypes() {}
		}
	};
	const plugin = vm.runInNewContext(script + "\nCitationGraph", { Zotero });
	plugin.scopeOptions = async () => [{ key: "next", scope: { id: 2 } }];
	plugin.buildGraph = async scope => ({ nodes: (scope.id === 2 ? ["3"] : ["1", "2"]).map(id => ({ id })) });
	const host = plugin.makeHost({ scope: { id: 1 }, libraryID: 1, rename: () => {} });
	await host.getGraph();
	assert.equal(reads, 0);
	return { host, opened, prefs, items };
}

test("load only requested native PDF annotations and jump by attachment ID and annotation key", async () => {
	const { host, items, opened } = await fixture();
	assert.deepEqual(JSON.parse(await host.getAnnotations("1")), [{
		id: "21", paperID: "1", type: "highlight", color: "#f4a600",
		text: "Text", comment: "Review", pageLabel: "iii", tags: ["Method"]
	}]);
	assert.equal(JSON.parse(await host.getAnnotations()).length, 2);
	assert.equal(await host.getAnnotations("3"), "[]");
	assert.equal(await host.openAnnotation("21"), true);
	items.get(11).fileExists = async () => false;
	assert.equal(await host.openAnnotation("21"), false);
	assert.deepEqual(opened, [[11, "KEY1"]]);
});

test("reject invalid identifiers, stale results, moved and deleted annotations", async () => {
	const { host, items, opened } = await fixture();
	for (const id of ["23", "21.0", "01", -1, "99"]) assert.equal(await host.openAnnotation(id), false);
	const pending = host.getAnnotations();
	await host.getGraph("next");
	assert.equal(await pending, "[]");
	assert.equal(await host.openAnnotation("21"), false);
	for (const id of [3, 13, 23]) {
		const item = items.get(id);
		for (const change of [{ deleted: true }, { libraryID: 2 }]) {
			Object.assign(item, change);
			assert.equal(await host.getAnnotations(), "[]");
			assert.equal(await host.openAnnotation("23"), false);
			Object.assign(item, { deleted: false, libraryID: 1 });
		}
	}
	assert.deepEqual(opened, []);
});

test("bounded color labels persist independently of the graph display settings", async () => {
	const { host, prefs } = await fixture();
	prefs.set("citationgraph.annotationColors", "broken");
	assert.equal(host.getAnnotationColors(), "{}");
	const colors = JSON.stringify({ "#ff6666": "问题" });
	assert.equal(host.saveAnnotationColors(colors), true);
	for (const input of ["null", "[]", '{"bad":1}', '{"#ff6666":3}', JSON.stringify({ "#ff6666": "a".repeat(51) })]) {
		assert.throws(() => host.saveAnnotationColors(input));
	}
	assert.equal(host.getAnnotationColors(), colors);
	assert.equal(prefs.size, 1);
});
