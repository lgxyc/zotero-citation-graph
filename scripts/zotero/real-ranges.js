/* global readerChat, selectPassage */
/* exported checkRealRanges */
async function checkRealRanges(context) {
	const { item, reader, pdf, viewer, click, type, wait, shot, record, scroll } = context;
	const marked = await selectPassage(context);
	await click(await wait(() => reader._iframeWindow.document.querySelector(".selection-popup .color-button"), "highlight color"));
	const annotation = await wait(() => pdf.getAnnotations()[0], "native highlight");
	if (annotation.annotationText.trim() !== marked || JSON.parse(annotation.annotationPosition).pageIndex !== 3)
		throw Error("Wrong highlighted passage");
	const { open, close, find, command } = readerChat(context);
	const doc = await open();
	const all = selector => [...doc.querySelectorAll(selector)];
	const task = () => find('button[aria-label="取消本次任务"]');
	async function ask(value, request, test, cited) {
		const input = find("#question");
		if (!input.value) await click(input);
		const question = input.value + request;
		await type(request);
		await wait(() => input.value === question, "typed question");
		await click(find("#send"));
		await wait(() => !find("#error").textContent, "previous error cleared");
		const answer = await wait(() => {
			if (find("#error").textContent) throw Error(find("#error").textContent);
			return find(".answer-actions") && find("#stop").hidden && find(".assistant").textContent.trim();
		}, value + " answer", 180000);
		const pages = all(".sources [data-page]").map(el => Number(el.dataset.page));
		const excerpts = all(".sources section blockquote").map(el => el.textContent);
		await click(find(".sources summary"));
		await shot(value);
		const citation = find('.assistant [data-page="' + cited + '"]');
		const quote = citation?.dataset.quote || "";
		await record(value, { question, answer, quote, pages, excerpts });
		const coverage = find(".sources .coverage").textContent;
		const expected = value === "full" ? 15 : 6;
		if (task() || pages.length !== expected || new Set(pages).size !== expected || !pages.includes(cited)
			|| pages.some(page => page < 1 || page > 15) || coverage.includes("批注") !== (value === "annotations")
			|| !find(".sources section").textContent.includes(item.getField("title")))
			throw Error("Unexpected " + value + " sources: " + pages);
		const normalize = text => text.normalize("NFKC").replace(/\s+/g, " ").trim();
		if (!quote || !normalize(context.pages[cited - 1]).includes(normalize(quote)))
			throw Error("Missing or mismatched " + value + " citation on page " + cited);
		if (!test.test(answer + " " + quote)) throw Error("Unexpected " + value + " answer or citation: " + answer);
		return { question, quote };
	}
	async function fresh() {
		await click(find("#new"));
		await wait(() => !find(".assistant") && !find("#question").value, "empty new session");
	}
	if (item.getField("abstractNote")) throw Error("Expected an import without a library abstract");
	await command("摘要初筛");
	await click(find("#send"));
	const error = await wait(() => find("#stop").hidden && find("#error").textContent, "missing library abstract");
	if (!error.includes("无摘要") || find(".assistant") || find(".sources") || task()) throw Error("Unexpected abstract fallback: " + error);
	await shot("abstract");
	await record("abstract", { error, noFallback: true });
	const { quote } = await ask("auto", "Which architecture does the abstract propose for sequence transduction? Name it in one short English sentence and quote the sentence from the abstract with a page citation.", /transformer/i, 1);
	const abstract = context.pages[0].split("Abstract")[1];
	if (!abstract.includes(quote.replace(/\s+/g, " "))) throw Error("Wrong abstract excerpt");
	await fresh();
	await command("梳理批注");
	if (viewer.currentPageNumber !== 4) throw Error("Reader moved off the highlighted page");
	const { question } = await ask("annotations", " What exact English words are marked with [划线] in the provided text? Write only the marked fragment in plain English and cite it separately with the page number.", new RegExp(marked, "i"), 4);
	await click(find(".sources summary"));
	await scroll(find("#messages"), -find("#messages").scrollTop);
	await click(find(".user-row .revise"));
	await wait(() => !find("#revision").hidden && find("#question").value === question, "edit prior question");
	await click(find("#cancelRevision"));
	await wait(() => find("#revision").hidden && !find("#question").value, "cancel edit");
	await scroll(find("#messages"), -find("#messages").scrollTop);
	await click(find(".user-row .reuse"));
	await wait(() => find("#question").value === question && find("#revision").hidden, "reuse without editing history");
	await shot("reuse");
	await fresh();
	await command("论文精读");
	await ask("full", " Focus only on this question. Which task is evaluated in Table 4? Answer in one short English sentence and cite the page of Table 4.", /constituency pars/i, 10);
	const session = find("#session").value;
	await click(find("#history"));
	await click(find("#historyTools .more"));
	await click(find("#deleteSession"));
	await click(find("#cancelDelete"));
	if (find("#session").value !== session) throw Error("Cancel removed the current session");
	await click(find("#historyTools .more"));
	await click(find("#deleteSession"));
	await click(find("#deleteNow"));
	await wait(() => find("#session").options.length === 2 && all("#session option").every(el => el.value !== session), "temporary session removed");
	await shot("deleted");
	await record("conversation", { reused: true, revisionCancelled: true, deletionCancelledThenConfirmed: true, remaining: 2 });
	await close();
}
