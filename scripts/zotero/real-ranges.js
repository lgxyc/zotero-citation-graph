/* global readerChat, selectPassage */
/* exported checkRealRanges */
async function checkRealRanges(context) {
	const { item, reader, pdf, viewer, click, type, key, wait, shot, record, scroll } = context;
	const marked = await selectPassage(context);
	await click(await wait(() => reader._iframeWindow.document.querySelector(".selection-popup .color-button"), "highlight color"));
	const annotation = await wait(() => pdf.getAnnotations()[0], "native highlight");
	if (annotation.annotationText.trim() !== marked || JSON.parse(annotation.annotationPosition).pageIndex !== 3)
		throw Error("Wrong highlighted passage");
	const { open, close, find } = readerChat(context);
	const doc = await open();
	const all = selector => [...doc.querySelectorAll(selector)];
	async function range(value, prefix) {
		await click(find("#research"));
		await click(all(".research-tabs button").find(button => button.textContent === "范围"));
		await wait(() => doc.activeElement === find("#range"), "focused range");
		await type(prefix);
		if (value === "section") {
			await wait(() => doc.activeElement === find("#pages"), "pages field");
			await key("Tab", { shiftKey: true });
			await wait(() => doc.activeElement === find("#range"), "range selector");
			await type("指");
			await record("section-control", { value: find("#range").value, active: doc.activeElement?.id });
			await wait(() => doc.activeElement === find("#section"), "section field", 2000);
			await type("Abstract");
		}
		await wait(() => find("#range").value === value, "range " + value);
		if (value === "current") await click(find("#annotations"));
		if (find("#annotations").checked !== (value === "current")) throw Error("Annotation scope leaked between sessions");
		await shot(value + "-scope");
		await key("Escape");
	}
	async function ask(value, question, test, expectedPages, cited) {
		await click(find("#question"));
		await type(question);
		await wait(() => find("#question").value === question, "typed question");
		await click(find("#send"));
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
		if (pages.join() !== expectedPages.join() || !find(".sources section").textContent.includes(item.getField("title")))
			throw Error("Unexpected " + value + " sources: " + pages);
		const normalize = text => text.normalize("NFKC").replace(/\s+/g, " ").trim();
		if (!quote || !normalize(context.pages[cited - 1]).includes(normalize(quote)))
			throw Error("Missing or mismatched " + value + " citation on page " + cited);
		if (!test.test(answer + " " + quote)) throw Error("Unexpected " + value + " answer or citation: " + answer);
		return excerpts;
	}
	async function fresh() {
		await click(find("#new"));
		await wait(() => !find(".assistant") && !find("#question").value, "empty new session");
	}
	await range("section", "指");
	const excerpts = await ask("section", "Which architecture is proposed in this section? Name it in one short English sentence with a page citation.", /transformer/i, [1], 1);
	const abstract = context.pages[0].split("Abstract")[1];
	if (!abstract.includes(excerpts[0].replace(/^p\. 1 · /, "").replace(/\s+/g, " "))) throw Error("Wrong abstract excerpt");
	await fresh();
	await range("current", "当");
	if (viewer.currentPageNumber !== 4) throw Error("Reader moved off the highlighted page");
	const question = "What exact English words are marked with [划线] in the provided text? Write the marked fragment in plain English and cite it separately with the page number.";
	await ask("current", question, new RegExp(marked, "i"), [4], 4);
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
	await range("full", "全");
	await ask("full", "Which task is evaluated in Table 4? Answer in one short English sentence and cite the page of Table 4.", /constituency pars/i,
		Array.from({ length: 15 }, (_, i) => i + 1), 10);
	const session = find("#session").value;
	await click(find("#history"));
	await click(find("#deleteSession"));
	await click(find("#cancelDelete"));
	if (find("#session").value !== session) throw Error("Cancel removed the current session");
	await click(find("#deleteSession"));
	await click(find("#deleteNow"));
	await wait(() => find("#session").options.length === 2 && all("#session option").every(el => el.value !== session), "temporary session removed");
	await shot("deleted");
	await record("conversation", { reused: true, revisionCancelled: true, deletionCancelledThenConfirmed: true, remaining: 2 });
	await close();
}
