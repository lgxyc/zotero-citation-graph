/* global Zotero, selectPassage */
/* exported checkRealAnnotation */
async function checkRealAnnotation({ win, reader, pdf, viewer, view, graph, graphTab, wait, shot, record, click, scroll, key, type }) {
	const expected = await selectPassage({ win, reader, viewer, view, wait, shot, scroll });
	const color = await wait(() => reader._iframeWindow.document.querySelector(".selection-popup .color-button"), "highlight color");
	await click(color);
	const note = await wait(() => pdf.getAnnotations()[0], "saved annotation");
	if (note.annotationType !== "highlight" || note.annotationText.trim() !== expected || JSON.parse(note.annotationPosition).pageIndex !== 3) {
		throw Error("Unexpected annotation: " + note.annotationText);
	}
	await shot("highlight");
	await scroll(viewer.container, -viewer.container.scrollTop);
	await wait(() => viewer.currentPageNumber === 1, "back to first page");
	await click(win.document.querySelector('[data-id="' + graphTab + '"]'));
	await wait(() => win.Zotero_Tabs.selectedID === graphTab, "graph tab");
	await click(graph.getElementById("lay-excerpts"));
	const find = selector => graph.querySelector(selector);
	await wait(() => find("#excerpts .excerpt"), "native excerpt");
	await click(find("#excerpt-search"));
	await type("BERT");
	await wait(() => !find("#excerpts .excerpt") && find("#excerpt-count").textContent.includes("没有匹配"), "no matching annotations");
	await key("a", { metaKey: true });
	await type("dot products");
	await wait(() => find("#excerpts .excerpt"), "matching annotation");
	const colorBefore = note.annotationColor;
	await click(find("#excerpt-colors"));
	await click(find("#excerpt-settings input"));
	await key("a", { metaKey: true });
	await type("Equation");
	await click(find("#excerpt-settings button"));
	const entry = await wait(() => find("#excerpts .excerpt-meta")?.textContent.includes("Equation")
		&& find("#excerpts .excerpt"), "saved color meaning");
	if (note.annotationColor !== colorBefore) throw Error("Changed PDF annotation color");
	if (!entry.textContent.includes(note.annotationText)) throw Error("Excerpt text differs from native highlight");
	await shot("excerpt");
	await click(entry);
	await wait(() => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID)?.itemID === pdf.id && viewer.currentPageNumber === 4, "annotation jump");
	await shot("jump");
	await record("annotation", { text: note.annotationText, page: 4, returnedFromPage: 1, search: "dot products", meaning: "Equation", color: colorBefore });
}
