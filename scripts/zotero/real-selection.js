/* global selectPassage */
/* exported checkRealSelection */
async function checkRealSelection(context) {
	const { win, reader, click, type, wait, record, shot } = context;
	const expected = await selectPassage(context);
	const button = await wait(() => reader._iframeWindow.document.querySelector('.selection-popup [title="就选中文字提问"]'), "Ask Codex on selection");
	await click(button);
	const doc = await wait(() => win.document.querySelector(".citation-graph-chat")?.contentDocument?.querySelector("#question")?.ownerDocument, "passage chat");
	const find = selector => doc.querySelector(selector);
	await wait(() => find("#model").value && find("#passage").textContent === expected, "selected passage", 65000);
	await click(find("#toggleSelection"));
	await shot("passage");
	async function ask(range, question) {
		await click(find("#question"));
		await type(question);
		await click(find("#send"));
		const answer = await wait(() => {
			if (find("#error").textContent) throw Error(find("#error").textContent);
			return find(".answer-actions") && find("#stop").hidden && find(".assistant").textContent;
		}, range + " response", 180000);
		const pages = [...doc.querySelectorAll(".sources [data-page]")].map(el => Number(el.dataset.page));
		await click(find(".sources summary"));
		await shot(range);
		await record(range, { question, answer, pages });
		return { answer, pages };
	}
	const selected = await ask("selection", "Use only the selected passage. What operation is named in this passage? Quote its English name and cite the source.");
	if (selected.pages.join() !== "4" || !/dot products?/i.test(selected.answer) ||
		!find(".sources blockquote").textContent.includes(expected)) throw Error("Selection source mismatch");
	await click(find("#new"));
	await wait(() => !find(".assistant") && !find("#question").value, "fresh chat without a selection");
	if (!find("#selection").hidden) await click(find("#clearSelection"));
	const retrieved = await ask("auto", "In Scaled Dot-Product Attention, what operation is performed between the query and the keys before scaling? Quote the sentence explaining this operation verbatim with its PDF page citation.");
	if (!retrieved.pages.includes(4) || new Set(retrieved.pages).size !== retrieved.pages.length
		|| retrieved.pages.some(page => !Number.isInteger(page) || page < 1 || page > context.pages.length))
		throw Error("Unexpected retrieved pages: " + retrieved.pages);
	if (!/\bdot[ -](?:products?|multiplied|multiplication)\b/i.test(retrieved.answer))
		throw Error("Unexpected attention operation: " + retrieved.answer);
	const quote = find('.assistant button[data-page="4"]')?.dataset.quote;
	const normalize = text => text.normalize("NFKC").replace(/[\s\u00ad-]/g, "");
	if (!quote || !/dot[ -]products?/i.test(quote) || !normalize(context.pages[3]).includes(normalize(quote)))
		throw Error("Missing or incorrect page four quotation: " + quote);
}
