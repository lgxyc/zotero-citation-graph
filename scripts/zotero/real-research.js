/* global Zotero */
/* exported checkRealResearch */
async function checkRealResearch({ win, graph, item, pdf, other, otherPDF, click, key, type, wait, record, shot }) {
	const find = selector => graph.querySelector(selector);
	await click(find("#compare-select"));
	for (const paper of [item, other]) {
		const node = [...graph.querySelectorAll(".node.paper")].find(el =>
			el.getAttribute("aria-label").startsWith(paper.getField("title")));
		await click(node.querySelector(".hit"));
	}
	await wait(() => !find("#ask-compare").disabled && find("#ask-compare").textContent.includes("2"), "two selected sources");
	await shot("compare");
	await click(find("#ask-compare"));
	const doc = await wait(() => win.document.querySelector(".citation-graph-chat")?.contentDocument?.querySelector("#question")?.ownerDocument, "comparison chat");
	const control = selector => doc.querySelector(selector);
	const input = control("#question");
	await wait(() => control("#model").value && input.value.includes("对比") && control("#sourceChips").textContent.includes("BERT"), "comparison prompt and BERT", 65000);
	await click(input);
	await key("a", { metaKey: true });
	const question = "Based on the first page abstracts about sequence transduction and pre-training deep bidirectional representations, name the model proposed in each abstract and compare their goals in one short English sentence. Cite page 1 of each source separately.";
	await type(question);
	await wait(() => input.value === question, "edited comparison prompt");
	await click(control("#send"));
	const answer = await wait(() => {
		if (control("#error").textContent) throw Error(control("#error").textContent);
		return control(".answer-actions") && control("#stop").hidden && control(".assistant").textContent;
	}, "two-paper answer", 180000);
	if (!/BERT/i.test(answer) || !/transformer/i.test(answer)) throw Error("Missing model name: " + answer);
	for (const source of [1, 2]) {
		const pages = [...doc.querySelectorAll('.sources [data-source="' + source + '"][data-page]')].map(el => el.dataset.page);
		if (pages.length !== 6 || new Set(pages).size !== 6 || !pages.includes("1"))
			throw Error("Unexpected retrieval for source " + source + ": " + pages);
		if (!control('.assistant [data-source="' + source + '"][data-page="1"]')) throw Error("Missing source " + source + " in " + answer);
	}
	await shot("answer");
	const standalone = async () => (await Zotero.Items.getAll(item.libraryID, true)).filter(entry => entry.isNote());
	const before = new Set((await standalone()).map(entry => entry.id));
	await click(control("#messages .note"));
	const note = await wait(async () => (await standalone()).find(entry => !before.has(entry.id)), "standalone comparison note");
	const html = note.getNote();
	if (note.parentID || ![pdf, otherPDF].every(file => html.includes("/items/" + file.key + "?page=1"))
		|| !/BERT/i.test(html) || !/transformer/i.test(html)) throw Error("Missing comparison or PDF links");
	await record("standalone-note", { sources: 2, page: 1 });
	await shot("note");
	await click(control('.assistant [data-source="2"][data-page="1"]'));
	const reader = await wait(() => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID), "second reader");
	await wait(() => reader.itemID === otherPDF.id && reader._internalReader?._primaryView?._iframeWindow?.PDFViewerApplication?.pdfViewer.currentPageNumber === 1, "BERT first page");
	await shot("source");
	await record("comparison", { question, answer, destination: other.getField("title"), page: 1 });
}
