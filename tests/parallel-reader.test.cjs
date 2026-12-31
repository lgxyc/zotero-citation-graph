const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");

function fixture() {
	const notices = [], controls = new Set();
	const item = { isPDFAttachment: () => true };
	const Zotero = { Items: { get: id => id === 1 && item } };
	const Notices = { show: (_, text) => notices.push(text) };
	const plugin = vm.runInNewContext(readFileSync("src/parallel-reader.js", "utf8") + "\nParallelReader", { Zotero, Notices });
	const reader = { itemID: 1 };
	const doc = {
		defaultView: new EventTarget(),
		createElement: () => Object.assign(new EventTarget(), {
			style: {}, setAttribute(name, value) { this[name] = value; },
			remove() { controls.delete(this); }
		})
	};
	const event = { reader, doc, append: button => controls.add(button) };
	return { plugin, event, item, controls, notices };
}

test("only existing PDF attachments offer bilingual reading, and selection stays local until opened", () => {
	const { plugin, event, item, controls } = fixture();
	plugin.selection({ ...event, params: { annotation: { text: "Fictional passage" } } });
	item.deleted = true;
	plugin.renderToolbar(event);
	item.deleted = false;
	item.isPDFAttachment = () => false;
	plugin.renderToolbar(event);
	assert.equal(controls.size, 0);
});

test("a PDF still loading leaves its toolbar available for retry", () => {
	const { plugin, event, notices, controls } = fixture();
	plugin.renderToolbar(event);
	const [toggle] = controls;
	assert.equal(toggle.textContent, "双语");
	toggle.dispatchEvent(new Event("click"));
	assert.match(notices[0], /PDF 加载/);
	assert.equal(toggle["aria-pressed"], "false");
	assert.ok(controls.has(toggle));
});

test("rerender, reader close, and plugin shutdown remove stale controls", () => {
	const { plugin, event, controls } = fixture();
	plugin.renderToolbar(event);
	const [first] = controls;
	plugin.renderToolbar(event);
	assert.equal(controls.size, 1);
	assert.ok(!controls.has(first));
	event.doc.defaultView.dispatchEvent(new Event("pagehide"));
	assert.equal(controls.size, 0);
	plugin.renderToolbar(event);
	plugin.shutdown();
	plugin.shutdown();
	assert.equal(controls.size, 0);
});
