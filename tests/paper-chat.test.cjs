const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function fixture(Capture) {
	const files = new Map();
	const states = [];
	const queries = [];
	const IOUtils = {
		exists: async key => files.has(key),
		readJSON: async key => JSON.parse(files.get(key)),
		makeDirectory: async () => {},
		writeUTF8: async (key, contents) => files.set(key, contents)
	};
	let serial = 0;
	const win = {
		Zotero_Tabs: { selectedType: "reader" },
		addEventListener() {}, removeEventListener() {},
		document: {
			createXULElement: () => ({
				ownerGlobal: win, setAttribute() {}, focus() {},
				contentDocument: { documentURI: "resource://citationgraph/chat.html" },
				contentWindow: { addEventListener() {}, postMessage: m => states.push(m) }
			})
		}
	};
	const { Panel, chat } = vm.runInNewContext(readFileSync("src/paper-chat.js", "utf8") + "\n({ Panel: PaperPanel, chat: PaperChat })", {
		Capture, PathUtils: { profileDir: "profile", join: path.join, parent: path.dirname }, IOUtils,
		Zotero: { Utilities: { randomString: () => String(++serial) }, CitationGraph: { whenLoaded() {} } },
		ChatDock: { mount() {}, unmount() {} },
		PaperIndex: { context: async (_, query) => { queries.push(query); return "Sample"; } },
		CodexClient: class {
			models() { return [{ id: "example", efforts: ["low", "high"] }]; }
			ask() { return "Answer"; }
			close() {}
		}
	});
	return {
		async open(key) {
			const panel = new Panel(win, { key, libraryID: 1, getField: () => key }, "selected phrase");
			await panel.start(chat.pending);
			return panel;
		},
		state: () => states.at(-1), queries
	};
}

test("session name and model survive reopening only the associated paper", async () => {
	const { open, state, queries } = fixture();
	const panel = await open("FIRST");
	const first = state().active;
	await panel.handle({ action: "rename", title: "Discussion" });
	const ask = question => panel.handle({ action: "ask", question, model: "example", effort: "high" });
	await ask("Winter signal");
	await panel.handle({ action: "clearSelection" });
	await ask("What color?");
	assert.match(queries[0], /selected phrase/);
	assert.match(queries[1], /Winter signal/);
	assert.doesNotMatch(queries[1], /selected phrase/);
	await panel.handle({ action: "new" });
	await panel.handle({ action: "switch", id: first });
	await panel.save();
	panel.close();
	(await open("OTHER")).close();
	assert.equal(state().sessions.length, 1);
	assert.equal(state().preferredModel, undefined);
	await open("FIRST");
	assert.equal(state().active, first);
	assert.equal(state().sessions.find(s => s.id === first).title, "Discussion");
	assert.equal(state().preferredModel, "example");
	assert.equal(state().preferredEffort, "high");
});

test("closing before the first token keeps the question on immediate reopen", async () => {
	const { open, state } = fixture();
	const panel = await open("FIRST");
	const turn = panel.handle({ action: "ask", question: "Signal?", model: "example" });
	panel.close();
	await open("FIRST");
	await turn;
	assert.equal(state().sessions[0].messages[0]?.text, "Signal?");
});

for (const action of ["close", "stop"]) {
	test(action + " preserves streamed text once and ignores late tokens", async () => {
		const { open, state } = fixture();
		const panel = await open("FIRST");
		const started = Promise.withResolvers();
		const response = Promise.withResolvers();
		panel.client.ask = (_, delta) => {
			delta("Partial");
			started.resolve(delta);
			return response.promise;
		};
		panel.client.cancel = () => {};
		const turn = panel.handle({ action: "ask", question: "Signal?", model: "example" });
		const delta = await started.promise;
		await panel.handle({ action });
		delta("late");
		response.resolve("late");
		await turn;
		panel.close();
		await open("FIRST");
		const messages = state().sessions[0].messages;
		assert.equal(messages.length, 2);
		assert.equal(messages[0].text, "Signal?");
		assert.match(messages[1].text, /^Partial/);
		assert.doesNotMatch(messages[1].text, /late/);
		assert.equal(messages[1].interrupted, true);
	});
}

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const request = { action: "ask", question: "Compare", model: "example" };

test("screenshots retain page order and persist locally without leaking bytes into later turns", async () => {
	const { open, state } = fixture();
	const panel = await open("FIRST");
	const images = [{ url: png, page: 8 }, { url: png }];
	const calls = [];
	panel.client.ask = options => { calls.push(options); return "Answer"; };
	await panel.handle({ ...request, images });
	await panel.handle(request);
	assert.deepEqual(structuredClone(calls[0].images), images);
	assert.match(calls[0].prompt, /\[p\. 8\]/);
	assert.doesNotMatch(calls[0].prompt + calls[1].prompt, /iVBORw0KGgo/);
	assert.equal(calls[1].images.length, 0);
	panel.close();
	await open("FIRST");
	assert.deepEqual(state().sessions[0].messages[0].images, images);
});

test("bad or unsupported image input never reaches storage or Codex", async () => {
	const { open, state } = fixture();
	const panel = await open("FIRST");
	for (const images of [null, [{ url: "file:///secret" }], [{ url: png, page: -1 }],
		[{ url: "data:image/png;base64,AAAA" }], Array(5).fill({ url: png }),
		Array(2).fill({ url: "data:image/jpeg;base64,/9j/" + "A".repeat(6 * 1024 * 1024) })]) {
		await assert.rejects(panel.handle({ ...request, images }), /图片/);
	}
	panel.models[0].supportsImages = false;
	await assert.rejects(panel.handle({ ...request, images: [{ url: png }] }), /模型/);
	assert.equal(state().sessions[0].messages.length, 0);
});

test("capture belongs to the current session and stops on switch or close", async () => {
	let finish, cancelled = 0;
	const { open, state } = fixture({ start(win, attachment, callback) {
		assert.equal(attachment.key, "FIRST");
		finish = callback;
		return () => { cancelled++; callback(null); };
	} });
	const panel = await open("FIRST");
	assert.ok(state().canCapture);
	await panel.handle({ action: "capture" });
	finish({ url: png, page: 3 });
	assert.equal(state().type, "capture");
	assert.equal(state().image.page, 3);
	await panel.handle({ action: "capture" });
	await panel.handle({ action: "new" });
	assert.equal(cancelled, 1);
	await panel.handle({ action: "capture" });
	panel.close();
	assert.equal(cancelled, 2);
});
