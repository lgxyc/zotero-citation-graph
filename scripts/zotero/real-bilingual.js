/* exported checkRealBilingual */
async function checkRealBilingual({ win, reader, view, pdf, item, wait, shot, record, click, scroll, drag, type, key }) {
	if (reader.itemID !== pdf.id || pdf.parentID !== item.id) throw Error("Unexpected bilingual reader attachment");
	const doc = reader._iframeWindow.document;
	const button = await wait(() => doc.querySelector("button.citation-graph-bilingual"), "bilingual toolbar");
	const viewer = await wait(() => reader._internalReader?._primaryView?._iframeWindow?.PDFViewerApplication?.pdfViewer, "PDF viewer");
	const source = viewer.container;
	const first = await wait(() => viewer.getPageView(0)?.div, "first PDF page");
	const { IOUtils, PathUtils } = win;
	const cache = PathUtils.join(PathUtils.profileDir, "citation-graph-translations", pdf.libraryID + "-" + pdf.key + "-0.json");
	if (await IOUtils.exists(cache)) throw Error("Expected an uncached first page for the live translation");
	if (source.scrollTop > 0) await scroll(source, -source.scrollTop);
	await wait(() => source.scrollTop < 2, "reader at start");
	await click(button);
	const find = selector => doc.querySelector("#citation-graph-bilingual " + selector);
	let panel = await wait(() => find(".cg-pages"), "bilingual panel");
	async function reopen() {
		await click(button);
		await wait(() => !panel.isConnected, "closed bilingual view");
		await click(button);
		panel = await wait(() => find(".cg-pages"), "reopened bilingual view");
	}
	try {
		// The UI shows streaming previews before Codex has returned a complete page.
		const article = await wait(async () => {
			const page = panel.firstElementChild;
			const error = page?.querySelector(".cg-error")?.textContent;
			if (error) throw Error(error);
			return page?.querySelector(".cg-target") && await IOUtils.exists(cache) && page;
		}, "live Codex first-page translation", 190000);
		const { texts, lines, language } = await IOUtils.readJSON(cache);
		const start = texts.findIndex(text => /dominantsequencetransduction/i.test(text.replace(/\s/g, "")));
		const end = texts.findIndex(text => /41\.8/.test(text));
		if (start < 0 || end < start || language !== "简体中文") throw Error("Missing Transformer abstract or wrong language");
		const rows = await wait(() => {
			const targets = [...article.querySelectorAll(".cg-target")];
			return targets.length === texts.length && targets.every((row, i) => row.textContent === lines[i]) && targets;
		}, "all displayed paragraphs aligned with their saved translations");
		const abstract = rows.slice(start, end + 1).map(row => row.textContent).join("");
		if (![/注意力/, /翻译/, /28\.4/, /41\.8/, /BLEU/i].every(pattern => pattern.test(abstract))) {
			throw Error("Translation lost key concepts or BLEU scores from the abstract");
		}

		const progress = () => {
			const box = first.getBoundingClientRect();
			return (source.getBoundingClientRect().top + source.clientHeight / 2 - box.top) / box.height;
		};
		const wheelEvents = [];
		async function wheel(element, delta) {
			const start = wheelEvents.length;
			const observe = event => {
				if (event.isTrusted) wheelEvents.push({ pane: element === source ? "source" : "translation", deltaY: event.deltaY });
			};
			element.addEventListener("wheel", observe, true);
			try { await scroll(element, delta); }
			finally { element.removeEventListener("wheel", observe, true); }
			if (wheelEvents.length === start) throw Error("Wheel input missed the intended pane");
		}
		const initial = panel.scrollTop;
		await wheel(source, (.62 - progress()) * first.getBoundingClientRect().height);
		await wait(() => panel.scrollTop > initial + 20, "PDF scroll moves translation");
		const atAbstract = panel.scrollTop;
		const before = progress();
		// Gecko keeps a wheel gesture on its original target until the transaction expires.
		await new Promise(resolve => win.setTimeout(resolve, 1600));
		await wheel(panel, -panel.scrollTop);
		await wait(() => progress() < before - .05, "translation scroll moves PDF back");
		const after = progress();
		const target = rows[start];
		await wheel(panel, target.getBoundingClientRect().top - panel.getBoundingClientRect().top
			+ target.getBoundingClientRect().height / 2 - panel.clientHeight / 2);
		await wait(() => progress() > .44 && progress() < .8 && progress() > after + .03, "translation returns to original abstract");
		const bounds = panel.getBoundingClientRect();
		const row = target.getBoundingClientRect();
		if (row.bottom <= bounds.top || row.top >= bounds.bottom || !row.width) throw Error("Translated abstract not visible");
		await shot("bilingual");
		await record("bilingual", {
			page: 1, language, paragraphs: rows.length, cacheInitiallyAbsent: true,
			abstract, wheelEvents, pdfToTranslationPixels: atAbstract - initial, reversePdfProgress: [before, after], abstractProgress: progress()
		});
		const stamp = (await IOUtils.stat(cache)).lastModified;
		const letters = view._pdfPages[0].chars.filter(char => char.c.trim());
		const offset = letters.map(char => char.c).join("").indexOf("Thedominantsequencetransduction");
		if (offset < 0) throw Error("Missing abstract in PDF");
		const [x, y] = letters[offset].rect;
		const page = viewer.getPageView(0);
		const abstractOffset = () => page.canvas.getBoundingClientRect().top + page.viewport.convertToViewportPoint(x, y)[1]
			- source.getBoundingClientRect().top - source.clientHeight / 2;
		const distance = abstractOffset();
		await click(target);
		await wait(() => viewer.currentPageNumber === 1 && Math.abs(abstractOffset()) < 40
			&& Math.abs(abstractOffset() - distance) > 5, "abstract centered in original PDF");
		await record("locate", { distance, centered: abstractOffset() });
		const splitter = () => find(".cg-reader-splitter");
		const width = () => Number(splitter().getAttribute("aria-valuenow"));
		const original = width();
		await drag(splitter(), 45, 0);
		const resized = await wait(() => width() > original && width(), "wider original pane");
		await reopen();
		await wait(() => width() === resized && find(".cg-pages").firstElementChild?.querySelectorAll(".cg-target").length === lines.length
			&& lines.every((line, i) => find('.cg-target[data-index="' + i + '"]')?.textContent === line), "saved layout and translation");
		if ((await IOUtils.stat(cache)).lastModified !== stamp) throw Error("Cached translation replaced");
		const editor = () => find(".cg-editor textarea");
		async function edit(expected) {
			await click(find(".cg-glossary"));
			await wait(() => doc.activeElement === editor() && editor().value === expected, "glossary: " + expected);
		}
		const term = "attention = 注意力";
		await edit("");
		await type(term);
		await key("Escape");
		await edit("");
		await type(term);
		await click(find(".cg-save"));
		await wait(() => find(".cg-editor").hidden, "glossary saved");
		await click(find(".cg-language"));
		await key("E");
		await key("Enter");
		await record("language", { focus: doc.activeElement.className, value: find(".cg-language").value });
		await wait(() => find(".cg-language").value === "English", "English selected");
		await reopen();
		await edit(term);
		if (find(".cg-language").value !== "English") throw Error("Language reset");
		await shot("settings");
		await record("settings", { original, resized, cachedParagraphs: lines.length, term, language: "English" });
		await click(find(".cg-editor button:last-of-type"));
	}
	finally {
		await click(button);
		await wait(() => !panel.isConnected && button.getAttribute("aria-pressed") === "false", "bilingual panel closed");
	}
}
