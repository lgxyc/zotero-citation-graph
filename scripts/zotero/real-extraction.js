/* global readerChat, fixture, Zotero */
/* exported checkRealExtraction */
async function checkRealExtraction(context) {
	const { win, pdf, reader, viewer, click, type, wait, shot, record } = context;
	const { open, close, find, command } = readerChat(context);
	await open();
	if (fixture.case === "mineru") await command("MinerU");
	const input = find("#question");
	if (!input.value) await click(input);
	const medium = { scan: "the page image", ocr: "the OCR text", mineru: "the MinerU text" }[fixture.case];
	const request = "Read only PDF page 4 using " + medium + ". In Scaled Dot-Product Attention, which operation between queries and keys is performed before scaling? Name it in English and cite page 4.";
	const question = input.value ? input.value + " " + request : request;
	await type(question.slice(input.value.length));
	await wait(() => input.value === question, "extraction question");
	await shot("question");
	await click(find("#send"));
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
	const kind = { scan: "PDF 图像", ocr: "PDF", mineru: "MinerU" }[fixture.case];
	if (source.pages.join() !== "4" || source.kind !== kind)
		throw Error("Unexpected source " + JSON.stringify(source));
	await shot("answer");
	if (viewer.currentPageNumber !== 1) throw Error("Expected page 1 before jump");
	await click(link);
	const visible = () => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID) === reader
		&& viewer.currentPageNumber === 4 && viewer.getPageView(3).canvas?.getBoundingClientRect().width;
	await wait(visible, "page four citation");
	await shot("jump");
	if (!visible()) throw Error("Reader lost focus after citation");
	await record("extraction", { question, answer, source, from: 1, to: 4 });
	await close();
}
