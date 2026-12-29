/* global selectPassage */
/* exported checkRealSelection */
async function checkRealSelection(context) {
	const { win, reader, click, type, key, wait, record, shot } = context;
	const expected = await selectPassage(context);
	const button = await wait(() => reader._iframeWindow.document.querySelector('.selection-popup [title="就选中文字提问"]'), "Ask Codex on selection");
	await click(button);
	const doc = await wait(() => win.document.querySelector(".citation-graph-chat")?.contentDocument?.querySelector("#question")?.ownerDocument, "passage chat");
	const find = selector => doc.querySelector(selector);
	await wait(() => find("#model").value && find("#passage").textContent === expected, "selected passage", 65000);
	await click(find("#toggleSelection"));
	await shot("passage");
	async function ask(range, prefix, question) {
		await click(find("#research"));
		await click([...doc.querySelectorAll(".research-tabs button")].find(button => button.textContent === "范围"));
		await wait(() => doc.activeElement === find("#range"), "focused range");
		await type(prefix);
		await wait(() => find("#range").value === range, "range " + range);
		await key("Escape");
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
	const selected = await ask("selection", "仅", "What operation is named in this passage? Quote its English name and cite the source.");
	if (selected.pages.join() !== "4" || !/dot products?/i.test(selected.answer) ||
		!find(".sources blockquote").textContent.includes(expected)) throw Error("Selection source mismatch");
	await click(find("#new"));
	await wait(() => !find(".assistant") && !find("#question").value, "fresh automatic retrieval session");
	if (!find("#selection").hidden) await click(find("#clearSelection"));
	const ranked = await ask("auto", "自", "In Scaled Dot-Product Attention, what operation is performed between the query and the keys before scaling? Use the exact English term from the paper and cite the explanation.");
	if (!ranked.pages.includes(4) || new Set(ranked.pages).size !== 6 || ranked.pages.length !== 6)
		throw Error("Unexpected retrieved pages: " + ranked.pages);
	if (!/\bdot[ -](?:products?|multiplied|multiplication)\b/i.test(ranked.answer))
		throw Error("Unexpected attention operation: " + ranked.answer);
	if (!find('.assistant button[data-page="4"]')) throw Error("Missing page four citation");
}
