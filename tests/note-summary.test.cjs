const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../src/plugin.js"), "utf8");
const original = '<div data-schema-version="9"><p><a href="https://example.org">链接</a></p><p><strong>摘要：</strong>原摘要</p><p>备注</p></div>';

function fixture(html = original) {
	const note = {
		id: 2, libraryID: 1, key: "NOTE", parentID: 1, html, saved: html,
		isNote: () => true, isEditable: () => true, hasChanged: () => false,
		getNote() { return this.html; },
		setNote(value) { this.html = value; },
		async save() { this.saved = this.html; },
		async reload() { this.html = this.saved; }
	};
	const other = { ...note, id: 3, key: "OTHER", html: "<p>Abstract: second</p>" };
	const paper = { id: 1, key: "PAPER", libraryID: 1, isRegularItem: () => true, getNotes: () => [2, 3] };
	const items = new Map([[1, paper], [2, note], [3, other]]);
	const editors = [];
	const Zotero = {
		Prefs: { get: () => "" }, Items: items, Notes: { _editorInstances: editors },
		Utilities: { unescapeHTML: entity => ({ "&#x26;": "&", "&alpha;": "α" }[entity] || entity) },
		DB: { executeTransaction: callback => callback() }
	};
	const plugin = vm.runInNewContext(script + "\nCitationGraph", { Zotero });
	plugin.scopeOptions = async () => [];
	plugin.buildGraph = plugin.buildEgoGraph = async () => ({
		nodes: [{ id: "1", key: paper.key, ...plugin.noteData(paper) }]
	});
	const host = plugin.makeHost({ scope: { type: "library" }, libraryID: 1 });
	const read = async () => JSON.parse(await host.getGraph()).nodes[0];
	const save = (value = "更新", previous = "原摘要") => host.saveNoteSummary("1", "NOTE", previous, value);
	return { note, paper, other, editors, plugin, host, read, save };
}

test("save only the displayed child summary and keep Zotero markup and sibling notes intact", async () => {
	const { note, other, read, save } = fixture();
	const node = await read();
	assert.equal(node.summarySource, "NOTE");
	assert.equal(node.noteSummary, "原摘要");
	assert.doesNotMatch(JSON.stringify(node), /data-schema-version|href/);
	const result = await save("  A & <B>\r\n&amp;  ");
	assert.equal(result.noteSummary, "A & <B> &amp;");
	assert.deepEqual(Reflect.ownKeys(result).sort(), ["noteSummary", "notes", "summarySource"]);
	assert.equal(result.notes[0], "链接\n摘要：A & <B> &amp;\n备注");
	assert.equal(note.saved, original.replace("原摘要", "A &amp; &lt;B&gt; &amp;amp;"));
	assert.equal(other.html, "<p>Abstract: second</p>");
	await save("第三次", result.noteSummary);
	assert.equal((await read()).noteSummary, "第三次");
});

test("preserve labels, whitespace, escaped text, formatting and repeated lines", async () => {
	for (const html of [
		"<p>摘要：原摘要</p>", "<p><b>摘要</b>：&nbsp;原摘要 </p>", "<p>AbStRaCt: <i>原摘要</i></p>",
		"<p>摘要：原摘要<br>还有内容</p>", "<p>摘要：原摘要</p><p>摘要：原摘要</p>"
	]) {
		const { note, read, save } = fixture(html);
		assert.equal((await read()).summarySource, "NOTE", html);
		await save();
		assert.equal(note.saved, html.replace("原摘要", "更新"));
	}
});

test("a mixed, linked, or read-only summary cannot redirect a write to a later note", async () => {
	for (const html of ["<p>摘要：原<b>摘</b>要</p>", "<p>摘要：<a href='url'>原摘要</a></p>", original]) {
		const { note, read, save } = fixture(html);
		if (html === original) note.isEditable = () => false;
		const node = await read();
		assert.equal(node.noteSummary, "原摘要");
		assert.equal(node.summarySource, undefined);
		await assert.rejects(save());
		assert.equal(note.saved, html);
	}
});

test("reject stale, unsaved, deleted, read-only, reparented and out-of-scope sources", async () => {
	for (const change of [
		({ note }) => { note.html += "<p>新内容</p>"; },
		({ note }) => { note.hasChanged = () => true; note.html = original.replace("原摘要", "更新"); },
		({ note }) => { note.deleted = true; },
		({ note }) => { note.isEditable = () => false; },
		({ note }) => { note.parentID = 4; },
		({ note }) => { note.libraryID = 2; },
		({ paper }) => { paper.getNotes = () => [3, 2]; },
		({ paper }) => { paper.deleted = true; },
		({ editors }) => { editors.push({ itemID: 2 }); }
	]) {
		const data = fixture();
		await data.read();
		change(data);
		const current = data.note.html;
		await assert.rejects(data.save());
		assert.equal(data.note.html, current);
		assert.equal(data.note.saved, original);
	}
	const { host, note, read, save } = fixture();
	await assert.rejects(save());
	await read();
	await assert.rejects(host.saveNoteSummary("4", "NOTE", "原摘要", "更新"));
	await assert.rejects(host.saveNoteSummary("1", "OTHER", "原摘要", "更新"));
	await assert.rejects(save("更新", "错误版本"));
	await assert.rejects(save(" \n "));
	assert.equal(note.saved, original);
});

test("a failed transaction restores the cached note and allows retry", async () => {
	const { note, read, save } = fixture();
	await read();
	const commit = note.save;
	note.save = async () => { throw Error("Failed"); };
	await assert.rejects(save(), /Failed/);
	assert.equal(note.html, original);
	note.save = commit;
	await save();
	assert.equal(note.saved, original.replace("原摘要", "更新"));
});

test("item pane previews keep their local note data up to date", async () => {
	const { plugin, paper, note } = fixture();
	const frame = {};
	plugin.ensureEgoFrame = () => frame;
	plugin.attachHost = (_, host) => { frame.host = host; };
	let shown;
	plugin.createPreview = () => ({ show: node => { shown = node; } });
	await plugin.renderEgo({}, paper);
	await frame.host.getGraph();
	await frame.host.saveNoteSummary("1", "NOTE", "原摘要", "更新");
	await frame.host.preview("1", 0);
	assert.equal(shown.noteSummary, "更新");
	assert.equal(note.saved, original.replace("原摘要", "更新"));
});

test("decode numeric and named entities once before editing and encode the result as text", async () => {
	const { note, read, save } = fixture("<p>摘要：A &#x26; B &alpha;</p>");
	const { noteSummary } = await read();
	assert.equal(noteSummary, "A & B α");
	await save(noteSummary + " 更正", noteSummary);
	assert.equal(note.saved, "<p>摘要：A &amp; B α 更正</p>");
});

test("switching Zotero items preserves a floating editor's original source until it finishes", async () => {
	const { plugin, paper, note } = fixture();
	const listeners = { addEventListener() {}, removeEventListener() {} };
	const win = { ...listeners, setTimeout, clearTimeout, innerWidth: 900, innerHeight: 600 };
	const frame = {
		...listeners, style: {}, isConnected: true, contentDocument: { documentElement: listeners },
		getBoundingClientRect: () => ({ width: 390 }), remove() { this.isConnected = false; }
	};
	const owner = {
		isConnected: true, getBoundingClientRect: () => ({ top: 20, left: 450 }),
		ownerDocument: { defaultView: win, documentElement: { appendChild() {} } }
	};
	plugin.createFrame = () => frame;
	plugin.ensureEgoFrame = () => owner;
	plugin.whenLoaded = async () => {};
	plugin.attachHost = (frame, host) => { frame._cgHost = host; };
	const shown = [];
	plugin.post = (_, message) => shown.push(message.node.id);
	await plugin.renderEgo({}, paper);
	await owner._cgHost.getGraph();
	await owner._cgHost.preview("1", 100);
	frame._cgHost.setPreviewEditing(true);
	plugin.buildEgoGraph = async () => ({ nodes: [{ id: "4" }] });
	await plugin.renderEgo({}, { id: 4, libraryID: 1 });
	await owner._cgHost.getGraph();
	await owner._cgHost.preview("4", 100);
	assert.deepEqual(shown, ["1"]);
	assert.equal(frame.isConnected, true);
	await frame._cgHost.saveNoteSummary("1", "NOTE", "原摘要", "确认");
	assert.equal(note.saved, original.replace("原摘要", "确认"));
	frame._cgHost.setPreviewEditing(false);
	assert.equal(owner._preview, null);
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.equal(frame.isConnected, false);
});
