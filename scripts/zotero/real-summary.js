/* global Zotero */
/* exported checkRealSummary */
async function checkRealSummary({ win, item, pages, graph, graphTab, switchTab, wait, shot, record, click, key, type }) {
	const abstract = pages[0].match(/(The dominant sequence transduction models[^.]+\.) (The best performing models[^.]+\.) (We propose[^.]+Transformer[^.]+\.)/);
	if (!abstract) throw Error("Missing source sentences from page 1");
	const [, original, contextSentence, replacement] = abstract;
	const title = item.getField("title");
	const doc = win.document;
	const selected = () => win.ZoteroPane.getSelectedItems()[0];
	const row = text => [...doc.querySelectorAll("#zotero-items-tree .row")].find(el => el.textContent.includes(text));
	const editor = () => doc.getElementById("zotero-note-editor")?.querySelector("#editor-view")
		?.contentDocument.querySelector(".ProseMirror[contenteditable=true]");
	await switchTab("zotero-pane");
	await click(await wait(() => row(title), "paper row"));
	await wait(() => selected()?.id === item.id, "selected paper");
	async function newNote(text) {
		await key("O", { metaKey: true, shiftKey: true });
		const note = await wait(() => selected()?.isNote() && selected().parentID === item.id && selected(), "new child note");
		await wait(() => editor() && !editor().textContent && editor().ownerDocument.activeElement === editor(), "focused Zotero note editor");
		await type(text);
		return note;
	}
	const note = await newNote("Abstract: " + original);
	await key("Enter");
	await type(title);
	await wait(() => editor().textContent.includes(title) && note.getNote().includes(original) && note.getNote().includes(title), "saved original note");
	await shot("original");
	const html = note.getNote();
	await switchTab(graphTab);
	const find = selector => graph.querySelector("#panel " + selector);
	await click(graph.querySelector("#reload"));
	const summary = await wait(() => find("[data-note-summary]")?.textContent === original && find("[data-note-summary]"), "graph note summary");
	const source = [...graph.querySelectorAll("#panel details > summary")].find(el => el.textContent === "原文摘要");
	if (source?.parentElement.open) await click(source);
	await click(summary);
	await click(summary, { clickCount: 2 });
	const input = await wait(() => find(".summary-editor textarea"), "double-click summary editor");
	if (input.value !== original) throw Error("Wrong note selected for editing");
	await key("a", { metaKey: true });
	await type(replacement);
	await wait(() => input.value === replacement, "replacement from abstract");
	await shot("editing");
	await click(find("[data-save-summary]"));
	const refusal = "请先关闭 Zotero 中打开的来源笔记，再保存摘要";
	await wait(() => find(".summary-editor [role=alert]")?.textContent === refusal, "open note protected");
	if (note.getNote() !== html || input.value !== replacement) throw Error("Open note or draft changed");
	await record("blocked", refusal);
	await shot("blocked");
	await switchTab("zotero-pane");
	await click(row(title));
	await wait(() => selected()?.id === item.id, "paper reselected");
	// Zotero keeps the last library editor registered until another note opens.
	const companion = await newNote(contextSentence);
	await wait(() => companion.getNote().includes(contextSentence) && !Zotero.Notes._editorInstances.some(instance => instance.itemID === note.id), "closed source note");
	const companionHTML = companion.getNote();
	await switchTab(graphTab);
	await wait(() => input.isConnected && input.value === replacement && find("[data-save-summary]").textContent === "重试", "retained draft");
	await click(find("[data-save-summary]"));
	await wait(() => {
		const message = find(".summary-editor [role=alert]")?.textContent;
		if (message) throw Error(message);
		return !input.isConnected && summary.textContent === replacement;
	}, "save summary");
	if (item.getNotes().length !== 2 || !item.getNotes().includes(note.id) || companion.getNote() !== companionHTML
		|| note.getNote() !== html.replace(original, replacement))
		throw Error("The source note or its other content changed");
	await shot("saved");
	await switchTab("zotero-pane");
	await click(await wait(() => row("Abstract:"), "child note row"));
	await wait(() => selected()?.id === note.id && editor()?.textContent.includes(replacement)
		&& editor().textContent.includes(title) && !editor().textContent.includes(original), "updated source note reopened");
	await shot("reopened");
	await record("summary", { note: note.key, page: 1, original, replacement, preserved: [title, contextSentence], reopened: true });

	await switchTab(graphTab);
	await click(summary);
	await click(summary, { clickCount: 2 });
	const draft = await wait(() => find(".summary-editor textarea"), "second graph edit");
	if (draft.value !== replacement) throw Error("Graph editor did not load saved summary");
	await key("a", { metaKey: true });
	await type(original);
	await wait(() => draft.value === original, "unsaved graph alternative");
	await shot("conflict-draft");

	await switchTab("zotero-pane");
	await wait(() => selected()?.id === note.id && editor()?.textContent.includes(replacement), "source editor still open");
	await click(editor());
	await key("a", { metaKey: true });
	await type("Abstract: " + contextSentence);
	await key("Enter");
	await type(title);
	const external = await wait(() => !note.hasChanged() && note.getNote().includes(contextSentence)
		&& note.getNote().includes(title) && !note.getNote().includes(replacement) && note.getNote(), "external edit saved");
	await shot("external");
	await click(await wait(() => [...doc.querySelectorAll("#zotero-items-tree .row")]
		.find(el => el.textContent.includes(contextSentence.slice(0, 25)) && !el.textContent.includes("Abstract:")), "companion note"));
	const released = () => !Zotero.Notes._editorInstances.some(instance => instance.itemID === note.id);
	await wait(() => selected()?.id === companion.id && released() && !note.hasChanged(), "source editor released");
	await switchTab(graphTab);
	await wait(() => draft.isConnected && draft.value === original && released(), "draft retained after external edit");
	await click(find("[data-save-summary]"));
	const conflict = "来源笔记已变化，请刷新后重试";
	await wait(() => find(".summary-editor [role=alert]")?.textContent === conflict, "stale summary blocked");
	if (note.getNote() !== external || companion.getNote() !== companionHTML || draft.value !== original)
		throw Error("Conflict changed note or draft");
	await shot("conflict");
	await click(find("[data-cancel-summary]"));
	await click(graph.querySelector("#reload"));
	await wait(() => find("[data-note-summary]")?.textContent === contextSentence, "refreshed graph shows new summary");
	await shot("refreshed");
	await switchTab("zotero-pane");
	await click(await wait(() => row("Abstract:"), "source note row"));
	await wait(() => selected()?.id === note.id && editor()?.textContent.includes(contextSentence)
		&& editor().textContent.includes(title) && !editor().textContent.includes(original), "external edit reopened");
	if (note.getNote() !== external) throw Error("External edit changed on reopen");
	await shot("verified");
	await record("conflict", { note: note.key, conflict, draft: original, external: contextSentence, released: true, reopened: true });
}
