const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function noteHost(Zotero) {
	const files = ["content/lib/chat/markdown-it.min", "content/paper-markdown", "src/native-notes", "src/chat-notes"];
	return vm.runInNewContext(files.map(file => readFileSync(file + ".js", "utf8")).join("\n") + "\nChatNotes", { Zotero });
}

function comparisonHost(notes) {
	return noteHost({ Libraries: { userLibraryID: 1, get: () => ({ editable: true }) }, Item: class {
		setNote(html) { this.html = html; }
		async saveTx() { notes.push(this); }
	} });
}

function fixture(Capture, overrides = {}) {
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
		setTimeout, clearTimeout, AbortController,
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
	const { Panel, chat } = vm.runInNewContext(readFileSync("src/chat-memory.js", "utf8") + "\n" + readFileSync("src/paper-chat.js", "utf8") + "\n({ Panel: PaperPanel, chat: PaperChat })", {
		Capture, PathUtils: { profileDir: "profile", join: path.join, parent: path.dirname }, IOUtils,
		Zotero: { Prefs: { get() {} }, Reader: { getByTabID: () => ({ itemID: 10 }) }, Utilities: { randomString: () => String(++serial) }, CitationGraph: { whenLoaded() {} } },
		ChatDock: { mount() {}, unmount() {} },
		Sources: { collections: () => [], resolve: () => [{ key: "B", title: "Second" }],
			context: async (_, query) => { queries.push(query); return { paper: "Sample", sources: [] }; } },
		CodexClient: class {
			models() { return [{ id: "example", efforts: ["low", "high"] }]; }
			ask() { return "Answer"; }
			close() {}
		},
		...overrides
	});
	return {
		async open(key) {
			const panel = new Panel(win, { id: 10, key, libraryID: 1, getField: () => key }, "selected phrase");
			await panel.start(chat.pending);
			return panel;
		},
		state: () => states.at(-1), queries, states, chat, win
	};
}

test("discovery sends only selected titles, abstracts and question and verifies each quotation independently", async () => {
	const rows = [
		{ title: "Rivers", abstract: "Higher stream levels", identifier: "private-id", detail: "private-tags" },
		{ title: "Peaks", abstract: "Mountain elevation", url: "private-url" },
		{ title: "Fog" }
	];
	let calls = 0;
	const { chat } = fixture(null, { CodexClient: class {
		async ask({ prompt }) {
			calls++;
			assert.doesNotMatch(prompt, /private-|Fog/);
			assert.match(prompt, /How high/);
			return JSON.stringify([{ id: "S2", assessment: "Fake", quote: "Higher stream levels" },
				{ id: "S1", assessment: "Relevant", quote: "stream levels" }]);
		}
		close() {}
	} });
	const report = await chat.screenDiscovery(rows, "How high?");
	assert.match(report, /\[S1\] Rivers\nRelevant[\s\S]*stream levels[\s\S]*\[S2\] Peaks\n未匹配[\s\S]*\[S3\] Fog\n缺少摘要/);
	assert.doesNotMatch(report, /Fake/);
	await assert.rejects(chat.screenDiscovery(rows, "", AbortSignal.abort()), /取消/);
	await assert.rejects(chat.screenDiscovery(rows.slice(0, 1), ""), /2 至 8/);
	assert.equal(calls, 1);
	assert.equal(chat.screenings.size, 0);
});

test("cancelling a discovery request closes the isolated client and discards late answers", async () => {
	const controller = new AbortController(), pending = Promise.withResolvers();
	const { chat } = fixture(null, { CodexClient: class {
		ask() { return pending.promise; }
		close() { pending.resolve("[]"); }
	} });
	const job = chat.screenDiscovery([{ title: "Rain", abstract: "Rainfall" }, { title: "Clouds" }], "Compare", controller.signal);
	controller.abort();
	await assert.rejects(job, /取消/);
	assert.equal(chat.screenings.size, 0);
});

test("imported and shortcut prompts leave retrieval to the agent without dropping selections, images or history", async () => {
	const { open, state, calls } = sideFixture();
	const panel = await open("FIRST");
	const id = state().active;
	await panel.handle({ action: "draft", id, text: "Draft A" });
	await panel.seed({ ids: [1, 2], prompt: "Read the papers", task: "full" });
	assert.equal(state().draft.task, undefined);
	assert.equal(panel.current.draft.text, "Read the papers");
	await panel.handle(request);
	assert.equal(panel.current.messages[0].context.options.range, undefined);
	await panel.handle({ ...request, task: "abstract", question: "Screen", images: [{ url: png }] });
	assert.equal(calls[1].input.selection, "selected phrase");
	assert.equal(calls[1].input.history.at(-1).text, "Main answer");
	assert.equal(calls[1].images.length, 1);
	await panel.handle({ action: "switch", id });
	assert.equal(state().draft.text, "Draft A");
	panel.close();
});

test("a selection is context and does not implicitly lock the agent to a passage", async () => {
	const { open, calls } = sideFixture();
	const panel = await open("FIRST");
	for (const fields of [{}, { task: "full" }, { task: "annotations" }, { images: [{ url: png }] }]) {
		await panel.handle({ ...request, ...fields });
		assert.deepEqual({ ...panel.current.messages.at(-2).context.options }, {});
		assert.equal(calls.at(-1).input.selection, "selected phrase");
	}
	panel.close();
});

test("legacy scopes stay with the original answer, its side chat and explicit retries", async () => {
	for (const range of ["pages", "section", "current", "selection", "full", "abstract"]) {
		let retrieved;
		const { open, state } = sideFixture((_, options) => {
			retrieved = options;
			return "Evidence";
		});
		let panel = await open("FIRST");
		await panel.handle(request);
		const old = { range, pages: "1-3", section: "Methods", annotations: true, mineru: true, reuseImages: true };
		panel.current.options = old;
		panel.current.messages[0].context.options = old;
		await panel.save();
		panel.close();
		panel = await open("FIRST");
		assert.equal(panel.current.options, undefined);
		await panel.handle({ action: "options", options: old });
		await panel.handle({ action: "clearSelection" });
		await panel.handle({ action: "sideOpen", session: panel.active, index: 1 });
		await panel.handle({ action: "sideAsk", session: panel.active, id: state().side.id, question: "Explain" });
		assert.equal(retrieved.range, range === "current" ? "pages" : range);
		if (range === "current") assert.equal(retrieved.pages, "3");
		await panel.handle({ ...request, full: true });
		assert.deepEqual({ ...panel.current.messages[2].context.options }, {});
		assert.equal(panel.current.messages[2].context.selection, "");
		await panel.handle({ action: "retry", index: 1, model: "example" });
		const retried = panel.current.messages[0].context;
		assert.equal(retried.options.range, range === "current" ? "pages" : range);
		if (range === "current") assert.equal(retried.options.pages, "3");
		if (range === "pages") assert.equal(retried.options.pages, "1-3");
		if (range === "section") assert.equal(retried.options.section, "Methods");
		if (range === "abstract") assert.equal(retried.selection, "");
		await panel.handle(request);
		assert.deepEqual({ ...panel.current.messages[2].context.options }, {});
		assert.equal(state().options, undefined);
		panel.close();
	}
});

test("legacy abstract draft restrictions become visible editable wording exactly once", async () => {
	const { open, state } = sideFixture();
	let panel = await open("FIRST");
	panel.current.draft = { text: "Screen" };
	panel.current.options = { range: "abstract", reuseImages: true };
	for (let i = 0; i < 2; i++) {
		await panel.save();
		panel.close();
		panel = await open("FIRST");
		assert.equal(state().draft.text, "仅根据摘要回答。\nScreen");
		assert.equal(state().draft.task, undefined);
	}
	await panel.handle({ action: "draft", id: panel.active, text: "Read the appendix", task: "abstract" });
	await panel.handle(request);
	assert.deepEqual({ ...panel.current.messages.at(-2).context.options }, {});
	panel.close();
});

test("cross-paper notes send only matched quotations as evidence and reject unrelated page jumps", async () => {
	const notes = [];
	const { open } = fixture(null, { ChatNotes: comparisonHost(notes) });
	const panel = await open("FIRST");
	const sources = [{ title: "Rain", key: "FIRST", pages: [1], quotes: [{ page: 1, text: "rainfall" }] },
		{ title: "Fog", key: "SECOND", pages: [2] }];
	panel.current.messages.push({ role: "assistant", text: "Summary", sources, warnings: ["Check source two"] });
	await panel.handle({ action: "note", session: "stale", index: 0 });
	await panel.handle({ action: "note", session: panel.active, index: 0 });
	assert.equal(notes.length, 1);
	assert.equal(notes[0].parentID, undefined);
	assert.match(notes[0].html, /Summary[\s\S]*Check source/);
	assert.match(notes[0].html, /FIRST\?page=1.*rainfall/);
	assert.match(notes[0].html, /SECOND\?page=2.*未匹配到逐字引文/);
	await assert.rejects(panel.handle({ action: "page", index: 0, source: 2, page: 3 }), /不包含/);
	panel.close();
});

test("legacy blended evidence is retired on reopen without changing the answer or new verified quotations", async () => {
	const notes = [];
	const { open } = fixture(null, { ChatNotes: comparisonHost(notes) });
	const panel = await open("FIRST");
	const old = { title: "Rain", key: "FIRST", kind: "PDF + 批注", pages: [1],
		excerpts: [{ page: 1, text: "Private comment" }], quotes: [{ page: 1, text: "Private comment" }] };
	const current = { title: "Fog", key: "SECOND", kind: "PDF + 批注", pages: [2], bodyOnly: true,
		quotes: [{ page: 2, text: "Actual passage" }] };
	const text = "Result [S1 p. 1]⟦Private comment⟧ [S2 p. 2]⟦Actual passage⟧";
	const message = { role: "assistant", text, sources: [old, current] };
	panel.current.messages.push(message);
	panel.current.sideThreads = [{ id: "side", messages: [message] }];
	await panel.save();
	panel.close();
	const reopened = await open("FIRST");
	for (const thread of [reopened.current, reopened.current.sideThreads[0]]) {
		const [answer] = thread.messages;
		assert.equal(answer.text, text);
		assert.equal(answer.sources[0].quotes, undefined);
		assert.equal(answer.sources[0].excerpts, undefined);
		assert.equal(answer.sources[1].quotes[0].text, "Actual passage");
		assert.match(answer.warnings[0], /历史引文/);
	}
	await reopened.handle({ action: "note", session: reopened.active, index: 0 });
	assert.doesNotMatch(JSON.stringify(notes), /Private comment/);
	assert.match(JSON.stringify(notes), /Actual passage/);
	reopened.close();
});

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

test("reopened sessions and edits send only explicit images while retry keeps the original evidence", async () => {
	const { open } = fixture();
	let panel = await open("FIRST");
	const images = [{ url: png, page: 3, rect: [1, 2, 3, 4] }, { url: png }];
	await panel.handle({ ...request, images });
	panel.current.options = { reuseImages: true };
	await panel.save();
	panel.close();
	panel = await open("FIRST");
	const sent = [];
	panel.client.ask = input => { sent.push(structuredClone(input.images)); return "Answer"; };
	await panel.handle({ action: "options", options: { reuseImages: true } });
	await panel.handle({ ...request, reuseImages: true });
	await panel.handle({ ...request, images: [images[1]] });
	await panel.handle({ ...request, editIndex: 4, images: [] });
	assert.equal(panel.current.options, undefined);
	await panel.handle(request);
	await panel.handle({ action: "retry", index: 1, model: "example" });
	assert.deepEqual(sent, [[], [images[1]], [], [], images]);
	panel.close();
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

test("draft images, pins and sources persist across an immediate close and branch independently", async () => {
	const { open, state } = fixture();
	let panel = await open("FIRST");
	const id = state().active;
	await panel.handle({ action: "add", ids: [11] });
	await panel.handle({ action: "pin", id });
	await panel.handle({ action: "draft", id, text: "Q", images: [{ url: png }] });
	await panel.handle({ action: "draft", id, text: "Question" });
	panel.close();
	panel = await open("FIRST");
	assert.equal(state().draft.images[0].url, png);
	assert.equal(state().draft.text, "Question");
	assert.equal(state().sessions[0].pinned, true);
	assert.equal(state().sources[0].key, "B");
	await panel.handle(request);
	assert.equal(state().draft, undefined);
	await panel.handle({ action: "remove", key: "*" });
	await panel.handle({ action: "retry", index: 1, model: "example" });
	assert.notEqual(state().active, id);
	assert.equal(state().sources[0].key, "B");
	assert.equal(state().options, undefined);
	await panel.handle({ ...request, question: "New text", editIndex: 0 });
	assert.equal(panel.current.messages.length, 2);
	await panel.handle({ action: "searchHistory", query: "new TEXT" });
	assert.equal(state().ids.length, 1);
	await panel.handle({ action: "delete", id: state().ids[0] });
	await panel.handle({ action: "switch", id });
	assert.equal(panel.current.messages[0].text, "Compare");
	assert.equal(panel.current.sources.length, 0);
	await panel.handle({ action: "branch", index: 0 });
	assert.equal(panel.current.messages.length, 1);
});

test("summary is persisted but never copied to an earlier fork", async () => {
	const { open, state } = fixture();
	const panel = await open("FIRST");
	for (let i = 0; i < 8; i++) await panel.handle(request);
	assert.equal(state().memory, "Answer");
	assert.equal(panel.current.messages.length, 16);
	await panel.handle({ action: "branch", index: 0 });
	assert.equal(state().memory, undefined);
});

test("note export escapes untrusted text and links the cited PDF in its library", async () => {
	const items = [];
	const notes = comparisonHost(items);
	const message = { role: "assistant", text: "<img> $x$ [S2 p. 3]⟦quote⟧", sources: [{}, { title: "A & B", key: "OTHER", pages: [3] }] };
	const pdf = { libraryID: 1, isRegularItem: () => false, parentItem: { libraryID: 1, id: 5, isRegularItem: () => true, isEditable: () => true } };
	await notes.save(pdf, message);
	assert.equal(items[0].parentID, undefined);
	assert.match(items.at(-1).html, /&lt;img&gt;.*class="math".*OTHER\?page=3.*A &amp; B/);
	assert.doesNotMatch(items.at(-1).html, /⟦quote⟧|「quote」/);
	await notes.save(pdf, { role: "assistant", text: "[p. 1]⟦Private comment⟧ [p. 2]⟦Another comment⟧ [p. 1]⟦Actual text⟧",
		sources: [{ title: "Rain", key: "FIRST", pages: [1], kind: "PDF + 批注", annotationPages: [1, 2], quotes: [{ page: 1, text: "Actual text" }] }] });
	assert.match(items.at(-1).html, /批注页码 1、2/);
	assert.doesNotMatch(items.at(-1).html, /Private comment|Another comment|page=2/);
	assert.match(items.at(-1).html, /引文待核对.*未匹配来源.*资料摘录.*Actual text/);
	await notes.save({ id: 6, libraryID: 1, isEditable: () => true, isRegularItem: () => true }, {
		role: "assistant", text: "Abstract comparison", sources: [{ title: "Fog", key: "FOG", kind: "摘要", abstract: "Fog", pages: [] }]
	});
	assert.equal(items.at(-1).parentID, 6);
	assert.match(items.at(-1).html, /Abstract comparison[\s\S]*仅摘要/);
	assert.doesNotMatch(items.at(-1).html, /open-pdf/);
	await assert.rejects(notes.save(pdf, message, "unrelated"));
});

function sideFixture(readPaper = pdf => "Evidence for " + pdf.key) {
	const clients = [], calls = [], dock = [], jumps = [];
	const app = fixture(null, {
		ChatDock: { mount() {}, unmount() {}, side: (frame, visible) => dock.push(visible) },
		PaperIndex: { pageCount: () => 10 },
		Passage: {
			open: (pdf, page, quote) => jumps.push([pdf.key, page, quote]),
			markDraft() {}, openDraft: (pdf, quote) => jumps.push([pdf.key, quote.position])
		},
		Sources: {
			collections: () => [],
			resolve: () => [{ key: "OTHER" }],
			attachment: (_, key) => ({ id: 12, key }),
			context: async (pdf, query, options) => ({
				paper: readPaper(pdf, options),
				sources: [pdf.key, ...options.keys].map(key => ({ key, pages: [3] }))
			})
		},
		CodexClient: class {
			constructor() { clients.push(this); }
			models() { return [{ id: "example", efforts: ["low", "high"] }]; }
			ask({ prompt, images }, delta) {
				const input = JSON.parse(prompt.split("\n").at(-1));
				calls.push({ input, images });
				return this.reply?.(input, delta) || (input.focus ? "Side answer" : "Main answer");
			}
			close() { this.closed = true; }
		}
	});
	return { ...app, clients, calls, dock, jumps };
}

test("side threads survive reopen with citations, drafts and scoped context without copying images", async () => {
	const { open, state, calls, dock, jumps } = sideFixture();
	let panel = await open("FIRST");
	const session = state().active;
	const send = (action, fields) => panel.handle({ action, session, ...fields });
	await send("add", { ids: [12] });
	await panel.handle({ ...request, images: [{ url: png }] });
	await send("remove", { key: "*" });
	await send("sideOpen", { index: 0, quote: "invalid user message" });
	await send("sideOpen", { index: 1, session: "stale", quote: "stale" });
	assert.equal(state().side, null);
	await send("sideOpen", { index: 1, quote: "x+y" });
	const id = state().side.id;
	assert.equal(state().type, "sideState");
	assert.equal(state().sessions, undefined);
	await send("sideAsk", { id, question: "Term?" });
	await send("sideAsk", { id, question: "More?" });
	assert.deepEqual(calls[1].input.focus, { question: "Compare", answer: "Main answer", quote: "x+y" });
	assert.equal(calls[1].input.paper, "Evidence for FIRST");
	assert.equal(calls[1].images.length, 0);
	assert.equal(calls[2].input.history.at(-1).text, "Side answer");
	assert.doesNotMatch(JSON.stringify(state().side), /iVBOR/);
	assert.equal(panel.current.messages.length, 2);
	await send("sidePage", { id, index: 1, source: 2, page: 3, quote: "phrase" });
	assert.deepEqual(jumps, [["OTHER", 3, "phrase"]]);
	await send("sideOpen", { index: 1, quote: "Another term" });
	const other = state().side.id;
	assert.deepEqual(Array.from(state().sideThreads, t => t.id), [other, id]);
	await send("sideDraft", { id: other, text: "unfinished" });
	await send("sideClose", { id: other });
	assert.equal(state().side, null);
	assert.deepEqual(dock, [true, false]);
	panel.close();
	panel = await open("FIRST");
	assert.equal(state().sideThreads.length, 2);
	await send("sideOpen", { id: other });
	assert.equal(state().side.draft, "unfinished");
	await send("sideDelete", { id: other });
	await send("sideOpen", { id });
	assert.equal(state().side.messages.length, 4);
	await panel.handle(request);
	assert.doesNotMatch(JSON.stringify(calls.at(-1).input), /Side answer|Term\?|More\?/);
	await send("branch", { index: 1 });
	assert.equal(state().side, null);
	assert.equal(state().sideThreads.length, 0);
	await send("sideDelete", { id });
	await send("switch", { id: session });
	assert.equal(state().sideThreads.length, 1);
	panel.close();
});

test("side chat streams alongside a live main answer and independently stops, retries and cleans up", async () => {
	const { open, state, clients, states } = sideFixture();
	const panel = await open("FIRST");
	const session = state().active;
	const live = Promise.withResolvers(), finish = Promise.withResolvers();
	panel.client.reply = (_, delta) => {
		delta("Partial main");
		live.resolve(delta);
		return finish.promise;
	};
	const main = panel.handle(request);
	const mainDelta = await live.promise;
	await panel.handle({ action: "sideOpen", session, index: 1, quote: "Partial" });
	const id = state().side.id;
	const send = (action, fields) => panel.handle({ action, session, id, ...fields });
	const started = Promise.withResolvers(), reply = Promise.withResolvers();
	const ask = send("sideAsk", { question: "Explain" });
	clients[1].reply = (input, delta) => {
		assert.equal(input.focus.answer, "Partial main");
		delta("Partial side");
		started.resolve(delta);
		return reply.promise;
	};
	const late = await started.promise;
	assert.equal(state().type, "sideDelta");
	assert.equal(state().id, id);
	await send("sideStop");
	late("late");
	reply.resolve("late");
	await ask;
	assert.ok(clients[1].closed);
	assert.ok(!clients[0].closed);
	assert.equal(state().side.error, "已停止生成");
	assert.equal(state().side.messages[1].text, "Partial side");
	assert.equal(state().side.messages[1].interrupted, true);
	const retry = send("sideRetry");
	clients[2].reply = () => { throw Error("Unavailable"); };
	await retry;
	assert.equal(state().side.error, "Unavailable");
	assert.equal(panel.error, "");
	await send("sideRetry");
	assert.equal(state().side.messages.length, 2);
	assert.equal(state().side.messages[1].text, "Side answer");
	mainDelta(" completed");
	assert.equal(state().type, "delta");
	finish.resolve("Partial main completed");
	await main;
	assert.equal(state().sessions[0].messages[1].text, "Partial main completed");
	assert.equal(state().side.messages[1].text, "Side answer");
	assert.ok(!states.some(m => m.text === "late"));
	panel.close();
});

test("hidden side streams stay scoped and are cancelled on delete and shutdown", async () => {
	const { open, state, clients } = sideFixture();
	let panel = await open("FIRST");
	await panel.handle(request);
	const session = state().active;
	const send = (action, fields) => panel.handle({ action, session, ...fields });
	for (const end of ["delete", "close"]) {
		await send("sideOpen", { index: 1, quote: "Term" });
		const id = state().side.id;
		const started = Promise.withResolvers(), finish = Promise.withResolvers();
		const task = send("sideAsk", { id, question: "Explain" });
		const client = clients.at(-1);
		client.reply = (_, delta) => { started.resolve(delta); return finish.promise; };
		const delta = await started.promise;
		await send("sideClose", { id });
		await send("sideOpen", { index: 1, quote: "Other" });
		delta("hidden response");
		assert.equal(state().side.quote, "Other");
		assert.equal(state().side.messages.length, 0);
		await send("sideOpen", { id });
		assert.equal(state().side.messages[1].text, "hidden response");
		if (end === "delete") await send("sideDelete", { id });
		else panel.close();
		assert.ok(client.closed);
		delta("late");
		finish.resolve("late");
		await task;
		if (end === "delete") assert.equal(state().side, null);
		else {
			panel = await open("FIRST");
			await send("sideOpen", { id });
			assert.equal(state().side.messages[1].text, "hidden response");
			assert.equal(state().side.busy, false);
			panel.close();
		}
	}
});

test("side chat retains page context for image-only questions without resending the image", async () => {
	const { open, state, calls } = sideFixture((_, { imagePages }) => {
		assert.deepEqual(Array.from(imagePages), [8]);
		return "";
	});
	const panel = await open("FIRST");
	await panel.handle({ ...request, images: [{ url: png, page: 8 }] });
	const session = state().active;
	await panel.handle({ action: "sideOpen", session, index: 1, quote: "formula" });
	const id = state().side.id;
	await panel.handle({ action: "sideAsk", session, id, question: "Explain?" });
	assert.equal(calls[1].images.length, 0);
	assert.equal(calls[1].input.imageSources.length, 0);
	assert.equal(calls[1].input.focus.quote, "formula");
	assert.match(state().side.messages[1].warnings[0], /未提取到论文正文/);
	panel.close();
});

test("side summaries cannot enter main memory, and deleting a main session cancels its hidden clients", async () => {
	const { open, state, clients } = sideFixture();
	const panel = await open("FIRST");
	const session = state().active;
	await panel.handle(request);
	await panel.handle({ action: "sideOpen", session, index: 1, quote: "term" });
	const id = state().side.id;
	const ask = () => panel.handle({ action: "sideAsk", session, id, question: "Explain?" });
	for (let i = 0; i < 8; i++) await ask();
	assert.ok(panel.current.sideThreads[0].memory.summary);
	assert.equal(panel.current.memory, undefined);
	assert.equal(panel.current.messages.length, 2);
	const task = ask();
	const client = clients.at(-1);
	await panel.handle({ action: "new" });
	assert.equal(state().side, null);
	await panel.handle({ action: "delete", id: session });
	assert.equal(client.closed, true);
	await task;
	panel.close();
	await open("FIRST");
	assert.equal(state().sessions.length, 1);
	assert.equal(state().sideThreads.length, 0);
});

test("side image consent lasts one request and history searches side answers", async () => {
	const { open, state, calls } = sideFixture();
	const panel = await open("FIRST");
	const session = state().active;
	await panel.handle({ ...request, images: [{ url: png, page: 1 }, { url: png, page: 7 }] });
	await panel.handle({ action: "sideOpen", session, index: 1 });
	const id = state().side.id;
	const ask = { action: "sideAsk", session, id, question: "Details?" };
	for (const imageIndices of [[-1], [2], [0, 0], [0.5], ["0"], true]) {
		await panel.handle({ ...ask, imageIndices });
		assert.match(state().side.error, /重新选择/);
		assert.equal(calls.length, 1);
	}
	await panel.handle({ ...ask, imageIndices: [1] });
	assert.equal(calls[1].images.length, 1);
	assert.equal(calls[1].images[0].page, 7);
	assert.deepEqual(Array.from(state().side.messages[0].imageIndices), [1]);
	assert.equal(calls[1].images[0].url, png);
	assert.doesNotMatch(JSON.stringify(state().side), /iVBOR/);
	await panel.handle(ask);
	assert.equal(calls[2].images.length, 0);
	await panel.handle({ action: "searchHistory", query: "Side answer" });
	assert.equal(state().ids[0], session);
	panel.close();
});

test("offline transcript keeps evidence, side threads and captures without active content or drafts", async () => {
	const notes = noteHost({ Libraries: { userLibraryID: 1 } });
	const answer = { role: "assistant", text: "[p. 1]⟦<quote>⟧ [p. 1]⟦unknown⟧ [p. 9]",
		sources: [{ title: "Example", key: "FIRST", pages: [1], quotes: [{ page: 1, text: "<quote>" }] }] };
	const html = notes.transcript({ libraryID: 1, key: "FIRST", getField: () => "Paper" }, {
		title: "<script>", draft: { text: "secret" },
		messages: [{ role: "user", text: "Question", images: [{ url: png, page: 1 }] }, answer],
		sideThreads: [{ index: 1, quote: "<iframe>", messages: [{ role: "user", text: "Follow up", imageIndices: [0] }] }]
	});
	assert.match(html, /资料摘录.*&lt;quote&gt;.*引文待核对.*未匹配来源/);
	assert.match(html, /FIRST\?page=1/);
	assert.match(html, /Follow up/);
	assert.match(html, /主问题附图 1/);
	assert.ok(html.includes(png));
	assert.doesNotMatch(html, /secret|<script>|<iframe>|FIRST\?page=9/);
});

test("closing while loading models stays silent, including a seeded comparison", async () => {
	for (const seed of [undefined, { ids: [10, 20], prompt: "Compare" }]) {
		const started = Promise.withResolvers(), models = Promise.withResolvers();
		const notices = [];
		const { chat, win } = fixture(null, {
			Notices: { show: (_, message) => notices.push(message) },
			CodexClient: class {
				models() { started.resolve(); return models.promise; }
				close() { models.reject(Error("Codex closed.")); }
			}
		});
		const opening = chat.open(win, { id: 10, getField: () => "Rivers" }, "", seed);
		await started.promise;
		chat.panel.close();
		assert.equal(await opening, null);
		assert.deepEqual(notices, []);
	}
});

test("a live panel reports model failure inline and a failed mount uses the host notice", async () => {
	const notices = [];
	const { chat, win, state } = fixture(null, {
		Notices: { show: (_, message) => notices.push(message) },
		ChatDock: {
			mount(_, frame) { frame.isConnected = true; },
			unmount() {}
		},
		CodexClient: class {
			models() { throw Error("Codex exited unexpectedly."); }
			close() {}
		}
	});
	const paper = { id: 10, getField: () => "Rivers" };
	assert.equal(await chat.open(win, paper), false);
	assert.equal(state().error, "Codex exited unexpectedly.");
	assert.deepEqual(notices, []);
	const failed = fixture(null, {
		Notices: { show: (_, message) => notices.push(message) },
		ChatDock: { mount() { throw Error("侧栏不可用"); }, unmount() {} }
	});
	assert.equal(await failed.chat.open(failed.win, paper), false);
	assert.deepEqual(notices, ["侧栏不可用"]);
});

test("closing a comparison before the browser loads settles open and clears its listener and poll", async () => {
	const timers = new Set(), listeners = new Set();
	const CitationGraph = vm.runInNewContext(readFileSync("src/plugin.js", "utf8") + "\nCitationGraph", {
		setTimeout(fn) { timers.add(fn); return fn; },
		clearTimeout(fn) { timers.delete(fn); }
	});
	const { chat, win } = fixture(null, {
		Zotero: { CitationGraph, Prefs: { get() {} } },
		ChatDock: {
			mount(_, frame) {
				frame.addEventListener = (_, fn) => listeners.add(fn);
				frame.removeEventListener = (_, fn) => listeners.delete(fn);
			},
			unmount(frame) { frame.contentDocument = null; }
		}
	});
	for (const polls of [0, 100]) {
		const opening = chat.open(win, { id: 10, getField: () => "Rivers" }, "", { ids: [10, 20] });
		assert.equal(listeners.size, 1);
		assert.equal(timers.size, 1);
		for (let i = 0; i < polls; i++) {
			const [poll] = timers;
			timers.delete(poll);
			poll();
		}
		chat.panel.close();
		assert.equal(await Promise.race([opening, new Promise(resolve => setImmediate(resolve, "pending"))]), null);
		assert.equal(listeners.size, 0);
		assert.equal(timers.size, 0);
	}
});

test("an existing chat ignores a late source failure only after closing", async () => {
	for (const close of [true, false]) {
		const pending = Promise.withResolvers();
		const { chat, win } = fixture(null, {
			Sources: { collections: () => [], resolve: () => pending.promise }
		});
		const paper = { id: 10, getField: () => "Rivers" };
		await chat.open(win, paper);
		const panel = chat.panel;
		const opening = chat.open(win, paper, "", { ids: [10, 20] });
		assert.equal(panel.resolving, 1);
		if (close) panel.close();
		pending.reject(Error("资料查询失败"));
		if (close) assert.equal(await opening, null);
		else await assert.rejects(opening, /资料查询失败/);
		assert.equal(panel.resolving, 0);
	}
});

function nativeFixture() {
	const commands = [], created = [];
	const pdf = { id: 7, key: "SNOW", libraryID: 2, isRegularItem: () => false,
		parentItem: { id: 3, libraryID: 2, isRegularItem: () => true, isEditable: () => true, getField: () => "Ice & Snow" } };
	const note = { id: 22, libraryID: 2, isNote: () => true, isEditable: () => true,
		setNote: () => assert.fail("must not replace existing note HTML") };
	const instance = { _item: note, _initPromise: Promise.resolve(), _iframeWindow: {},
		_postMessage: command => commands.push(command) };
	const editor = { item: note, isConnected: true, getCurrentInstance: () => instance };
	const context = { libraryID: 2, mode: "childNote", tabNotesDeck: { selectedPanel: { getAttribute: name => name === "data-tab-id" ? "A" : null } } };
	const pane = { context: { mode: "notes", hidden: true, _getCurrentNotesContext: () => context }, activeEditor: editor };
	const win = { ZoteroContextPane: pane, Zotero_Tabs: { selectedType: "reader", selectedID: "A" } };
	const library = { editable: true };
	const notes = noteHost({
		logError: error => assert.fail(error),
		Reader: { getByTabID: () => ({ itemID: pdf.id }) }, Libraries: { get: () => library, userLibraryID: 1 },
		Groups: { getGroupIDFromLibraryID: () => 41 },
		Item: class {
			setNote(html) { this.html = html; }
			async saveTx() { created.push(this); }
		}
	});
	return { commands, created, pdf, note, instance, editor, pane, win, notes, context, library };
}

test("hidden reader deck inserts the selected answer with Markdown, native math and PDF links", async () => {
	const { notes, win, pdf, commands, created } = nativeFixture();
	const text = "## Results\n\n- **Spring**\n- <img onerror=x> [link](javascript:abc)\n\nA < B \\(x_i\\) [p. 4]\n\n\\[\ny = 2\n\\]\n\nIgnored";
	const message = { role: "assistant", text, sources: [{ key: pdf.key, pages: [4] }] };
	await notes.save(pdf, message, text.split("\n\nIgnored")[0], win);
	const [command] = commands;
	assert.equal(command.action, "insertHTML");
	assert.equal(command.pos, null);
	assert.match(command.html, /<h2>Results<\/h2>\s*<ul>\s*<li><strong>Spring/);
	assert.doesNotMatch(command.html, /Ignored|<img|href="javascript:/);
	assert.match(command.html, /A &lt; B <span class="math">\$x_i\$<\/span>/);
	assert.match(command.html, /<pre class="math">\$\$\s*y = 2\s*\$\$<\/pre>/);
	assert.match(command.html, /open-pdf\/groups\/41\/items\/SNOW\?page=4.*Ice &amp; Snow/);
	assert.equal(created.length, 0);
});

test("native editor changes, foreign libraries and read-only or stale tabs never fall through to a new note", async () => {
	for (const change of [
		f => f.note.libraryID++, f => f.context.libraryID++, f => f.note.deleted = true,
		f => f.instance._disableSaving = true, f => f.instance._readOnly = true,
		f => f.win.Zotero_Tabs.selectedID = "B", f => f.editor.isConnected = false,
		f => f.pane.activeEditor = null, f => f.library.editable = false,
		f => f.editor.getCurrentInstance = () => ({ ...f.instance })
	]) {
		const f = nativeFixture();
		const pending = f.notes.save(f.pdf, { role: "assistant", text: "Test" }, null, f.win);
		change(f);
		await assert.rejects(pending);
		assert.equal(f.created.length + f.commands.length, 0);
	}
});

test("fallback pins a new child for later inserts, double clicks are suppressed and comparisons stay separate", async () => {
	const { pane, notes, pdf, win, context, commands, created, editor } = nativeFixture();
	pane.activeEditor = null;
	context.mode = "notesList";
	let pinned;
	context._setPinnedNote = item => { pinned = item; };
	const message = { role: "assistant", text: "First" };
	const save = () => notes.save(pdf, message, undefined, win);
	const pending = save();
	await assert.rejects(save(), /重复/);
	await pending;
	await assert.rejects(save(), /重复/);
	assert.equal(pinned, created[0]);
	assert.equal(pinned.parentID, 3);
	pane.activeEditor = editor;
	context.mode = "standaloneNote";
	await notes.save(pdf, { ...message, text: "Next" }, undefined, win);
	assert.equal(commands.length, 1);
	await notes.save(pdf, { ...message, comparison: true, sources: [{ key: "PAPER", pages: [], title: "Ice", kind: "摘要" }],
		warnings: ["Snow 已跳过"] }, undefined, win);
	assert.equal(created.length, 2);
	assert.equal(created[1].parentID, undefined);
	assert.match(created[1].html, /select\/groups\/41\/items\/PAPER.*缺少摘要.*Snow 已跳过/);
	assert.doesNotMatch(created[1].html, /open-pdf/);
});

test("list and quoted paragraph selections render only the selected Markdown and verified source", async () => {
	const { notes, pdf, win, commands } = nativeFixture();
	const list = "- **First** result.\n- Second result.";
	const paragraph = "First sentence [p. 1]⟦The first was active.⟧ and next.";
	const message = { role: "assistant", text: ["Omitted", list, paragraph, "After."].join("\n\n"),
		sources: [{ title: "Snow", key: pdf.key, pages: [1], quotes: [{ page: 1, text: "The first was active." }] }] };
	await notes.save(pdf, message, list, win);
	await notes.save(pdf, message, paragraph, win);
	assert.match(commands[0].html, /<ul>\s*<li><strong>First<\/strong> result.<\/li>\s*<li>Second result.<\/li>/);
	assert.doesNotMatch(commands[0].html, /Omitted|After\.|First sentence|was active/);
	assert.match(commands[1].html, /First sentence .*SNOW\?page=1.*资料摘录.*The first was active.*and next/);
	assert.doesNotMatch(commands[1].html, /Omitted|After\.|Second result/);
});

test("standalone pane accepts only an independent note or a child of this paper", async () => {
	const { context, note, notes, pdf, win, created, commands } = nativeFixture();
	context.mode = "standaloneNote";
	note.parentID = 999;
	const save = text => notes.save(pdf, { role: "assistant", text }, null, win);
	await assert.rejects(save("Wrong parent"), /其他论文/);
	note.parentID = pdf.parentItem.id;
	await save("Same parent");
	note.parentID = false;
	await save("Standalone");
	assert.equal(created.length, 0);
	assert.equal(commands.length, 2);
});

test("citation instructions distinguish verbatim PDF text from typeset explanations", async () => {
	const { open } = fixture();
	const panel = await open("FIRST");
	let prompt;
	panel.client.ask = options => { prompt = options.prompt; return "Answer"; };
	await panel.handle(request);
	assert.match(prompt, /符号、标点和空格/);
	assert.match(prompt, /不得改写为 LaTeX/);
	assert.match(prompt, /公式前.*连续短语/);
	panel.close();
});

function pdfQuote(pageIndex, comment = "") {
	return { kind: "pdf", text: "The river", comment, position: { pageIndex, rects: [[1, 20, 35, 40]] } };
}

test("draft excerpts follow the session and send once with the original images, locations and questions", async () => {
	let retrieval;
	const { open, chat, win, jumps, calls } = sideFixture((pdf, options) => {
		retrieval = options;
		return "Evidence";
	});
	let panel = await open("RIVER");
	await panel.handle({ action: "clearSelection" });
	await panel.handle(request);
	const id = panel.active;
	await panel.handle({ action: "draft", id, text: "Compare", images: [{ url: png }] });
	chat.panel = panel;
	panel.frame.focus = () => assert.fail("Opening an excerpt moved keyboard focus");
	await chat.open(win, panel.attachment, pdfQuote(3, "How wide?"));
	const quote = { kind: "answer", index: 1, text: "Main answer", comment: "Is that true?",
		anchor: { offset: 0, prefix: "" }, start: { path: [0, 0], offset: 0 }, end: { path: [0, 0], offset: 11 } };
	await panel.handle({ action: "quoteAnswer", id, quote });
	await panel.handle({ action: "quoteAnswer", id, quote: { ...quote, index: 0 } }).then(
		() => assert.fail("A user question cannot become an answer excerpt"), e => assert.match(e.message, /回答选区/));
	await panel.handle({ action: "draft", id, text: "Compare" });
	panel.addQuote(pdfQuote(1));
	panel.addQuote(pdfQuote(2, "Removed"));
	const entries = panel.current.draft.quotes;
	await panel.handle({ action: "quoteEdit", id, quoteId: entries[0].id, comment: "How long?" });
	await panel.handle({ action: "quoteRemove", id, quoteId: entries[3].id });
	await panel.handle({ action: "quoteLocate", id, quoteId: entries[2].id });
	assert.deepEqual(jumps, [["RIVER", pdfQuote(1).position]]);
	assert.equal(calls.length, 1);
	panel.close();
	panel = await open("RIVER");
	await panel.handle({ action: "clearSelection" });
	await panel.handle({ action: "new" });
	await panel.handle({ action: "quoteAnswer", id, quote });
	await panel.handle({ ...request, id });
	assert.equal(panel.current.draft, undefined);
	await panel.handle(request);
	assert.doesNotMatch(JSON.stringify(calls.at(-1).input), /How long|Main answer|The river/);
	await panel.handle({ action: "switch", id });
	const { text, images, quotes } = panel.current.draft;
	assert.equal(text, request.question);
	assert.equal(images[0].url, png);
	assert.equal(quotes.length, 3);
	assert.equal(quotes[1].anchor.offset, 0);
	await panel.handle({ ...request, id, images });
	const { input } = calls.at(-1);
	assert.deepEqual(input.excerpts, [
		{ number: 1, kind: "pdf", source: "S1", text: "The river", page: 4, comment: "How long?" },
		{ number: 2, kind: "answer", messageIndex: 1, text: "Main answer", comment: "Is that true?" },
		{ number: 3, kind: "pdf", source: "S1", text: "The river", page: 2, comment: "" }
	]);
	assert.equal(input.question, "Compare");
	assert.equal(calls.at(-1).images[0].url, png);
	assert.deepEqual(Array.from(retrieval.passages, q => q.page), [4, 2]);
	assert.equal(retrieval.selection, "");
	assert.equal(panel.current.draft, undefined);
	assert.equal(panel.current.messages[2].context.quotes[1].end.offset, 11);
	panel.addQuote(pdfQuote(6, "Later draft"));
	await panel.handle({ action: "retry", index: 3, model: "example" });
	assert.deepEqual(calls.at(-1).input.excerpts, input.excerpts);
	assert.doesNotMatch(JSON.stringify(calls.at(-1).input), /Later draft/);
	await panel.handle({ action: "switch", id });
	assert.equal(panel.current.draft.quotes[0].comment, "Later draft");
	panel.close();
});

test("failed sends and stops before streaming recover selections, text and images without duplicating turns", async () => {
	const { open, clients } = sideFixture();
	const panel = await open("FOG");
	const id = panel.active;
	const images = [{ url: png }];
	await panel.handle({ action: "draft", id, text: " Compare ", images });
	panel.addQuote(pdfQuote(2));
	clients[0].reply = () => { throw Error("offline"); };
	await panel.handle({ ...request, images });
	assert.equal(panel.error, "offline");
	assert.equal(panel.current.draft.text, " Compare ");
	assert.equal(panel.current.draft.images[0].url, png);
	assert.equal(panel.current.messages.length, 0);
	const started = Promise.withResolvers(), reply = Promise.withResolvers();
	clients[0].reply = () => { started.resolve(); return reply.promise; };
	clients[0].cancel = () => reply.resolve("too late");
	const pending = panel.handle({ ...request, images });
	await started.promise;
	await panel.handle({ action: "stop" });
	await pending;
	assert.equal(panel.current.messages.length, 0);
	assert.equal(panel.current.draft.quotes.length, 1);
	clients[0].reply = (_, delta) => {
		delta("Partial");
		panel.addQuote(pdfQuote(0, "Next question"));
		throw Error("disconnect");
	};
	await panel.handle({ ...request, images });
	assert.equal(panel.current.messages[1].interrupted, true);
	assert.equal(panel.current.messages[0].context.quotes[0].position.pageIndex, 2);
	assert.equal(panel.current.draft.quotes[0].comment, "Next question");
	panel.close();
});

test("editing an earlier question separates the pending draft and cannot quote an answer beyond the fork", async () => {
	const { open, calls, clients } = sideFixture();
	const panel = await open("BRANCH");
	const id = panel.active;
	panel.addQuote(pdfQuote(1, "First"));
	await panel.handle(request);
	const quote = { kind: "answer", index: 1, text: "Main answer", comment: "Later",
		start: { path: [0], offset: 0 }, end: { path: [0], offset: 11 } };
	await panel.handle({ action: "draft", id, text: "Next", images: [{ url: png }] });
	await panel.handle({ action: "quoteAnswer", id, quote });
	const edit = { action: "draft", id, text: "Revised", images: [], editIndex: 0 };
	await panel.handle(edit);
	assert.deepEqual(Array.from(panel.current.draft.quotes, q => q.comment), ["First"]);
	await panel.handle({ action: "draft", id, text: "Next", images: [{ url: png }] });
	assert.equal(panel.current.draft.quotes[0].comment, "Later");
	await panel.handle(edit);
	await panel.handle({ action: "quoteAnswer", id, quote });
	await assert.rejects(panel.handle({ ...request, editIndex: 0 }), /分支/);
	assert.equal(panel.active, id);
	assert.equal(calls.length, 1);
	await panel.handle({ action: "quoteRemove", id, quoteId: panel.current.draft.quotes.at(-1).id });
	clients[0].reply = () => { throw Error("offline"); };
	await panel.handle({ ...request, question: "Revised", editIndex: 0 });
	assert.deepEqual(calls.at(-1).input.excerpts.map(q => q.comment), ["First"]);
	assert.equal(panel.current.draft.quotes[0].comment, "First");
	await panel.handle({ action: "switch", id });
	assert.equal(panel.current.draft.text, "Next");
	assert.equal(panel.current.draft.images[0].url, png);
	assert.equal(panel.current.draft.quotes[0].comment, "Later");
	panel.close();
});
