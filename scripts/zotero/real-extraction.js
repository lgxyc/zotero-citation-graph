/* global readerChat, fixture, Zotero */
/* exported checkRealExtraction */
async function checkRealExtraction(context) {
	const { win, pdf, reader, viewer, click, key, type, wait, shot, record } = context;
	const { open, close, find } = readerChat(context);
	const doc = await open();
	await click(find("#research"));
	await click([...doc.querySelectorAll(".research-tabs button")].find(button => button.textContent === "范围"));
	await wait(() => doc.activeElement === find("#range"), "range selector");
	await type("指");
	await wait(() => find("#range").value === "pages", "page range");
	await click(find("#pages"));
	await type("4");
	await wait(() => find("#pages").value === "4", "page number 4");
	if (fixture.case === "mineru") {
		await click(find("#mineru"));
		if (!find("#mineru").checked) throw Error("MinerU was not enabled");
	}
	await shot("scope");
	await key("Escape");
	const question = "Which operation between queries and keys is performed before scaling? Name it in English and cite page 4.";
	await click(find("#question"));
	await type(question);
	await click(find("#send"));
	if (fixture.case === "scan") {
		const error = await wait(() => find("#error").textContent, "scan requires OCR");
		if (!error.includes("请先进行 OCR") || find(".answer-actions")) throw Error(error);
		await shot("needs-ocr");
		await record("scan", error);
	}
	else {
		const answer = await wait(() => {
			if (find("#error").textContent) throw Error(find("#error").textContent);
			return find(".answer-actions") && find("#stop").hidden && find(".assistant").textContent;
		}, "answer about dot products", 180000);
		const link = find('.assistant button[data-page="4"]');
		if (!link || !/dot[ -]products?/i.test(answer)) throw Error(answer);
		const { IOUtils, PathUtils } = win;
		const path = PathUtils.join(PathUtils.profileDir, "citation-graph-chat", pdf.libraryID + "-" + pdf.key + ".json");
		const source = await wait(async () => {
			const { sessions, active } = await IOUtils.readJSON(path);
			return sessions.find(s => s.id === active)?.messages.at(-1)?.sources?.[0];
		}, "saved source");
		if (source.pages.join() !== "4" || source.kind !== (fixture.case === "mineru" ? "MinerU" : "PDF"))
			throw Error("Unexpected source " + JSON.stringify(source));
		await shot("answer");
		if (viewer.currentPageNumber !== 1) throw Error("Expected page 1 before jump");
		await click(link);
		const visible = () => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID) === reader
			&& viewer.currentPageNumber === 4 && viewer.getPageView(3).canvas?.getBoundingClientRect().width;
		await wait(visible, "page four citation");
		await shot("jump");
		if (!visible()) throw Error("Reader lost focus after citation");
		await record("extraction", { answer, source, from: 1, to: 4 });
	}
	await close();
}
