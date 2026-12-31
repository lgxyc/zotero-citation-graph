/* global selectPassage */
/* exported checkRealSelection */
async function checkRealSelection(context) {
	const { win, reader, viewer, pdf, click, type, key, wait, record, shot } = context;
	const annotations = pdf.getAnnotations().length;
	const popup = selector => reader._iframeWindow.document.querySelector(".selection-popup " + selector);
	async function addPDF(comment, capture = false) {
		const button = await wait(() => popup('[title="就选中文字提问"]'), "Ask Codex on selection");
		if (capture) await shot("popup");
		await click(button);
		const input = await wait(() => popup(".citation-graph-quote input"), "PDF comment field");
		if (comment) {
			await click(input);
			await type(comment);
			await wait(() => input.value === comment, "PDF comment");
		}
		if (capture) await shot("comment");
		await click(popup(".citation-graph-quote .confirm"));
	}
	const expected = await selectPassage(context);
	await addPDF("", true);
	const doc = await wait(() => win.document.querySelector(".citation-graph-chat")?.contentDocument?.querySelector("#question")?.ownerDocument, "passage chat");
	const find = selector => doc.querySelector(selector);
	const all = selector => [...doc.querySelectorAll(selector)];
	const drafts = () => all("#draftQuotes .draft-quote");
	const control = (index, selector) => drafts()[index]?.querySelector(selector);
	const marker = (page, number) => viewer.getPageView(page - 1).div.querySelector('.citation-graph-draft [data-quote-number="' + number + '"]');
	await wait(() => find("#model").value && control(0, ".quote-text")?.textContent === expected && marker(4, 1), "selected passage", 65000);
	await click(control(0, ".quote-preview"));
	await shot("passage");
	async function ask(range, question) {
		const count = all("#messages .answer-actions").length;
		await click(find("#question"));
		await type(question);
		await click(find("#send"));
		const answer = await wait(() => {
			if (find("#error").textContent) throw Error(find("#error").textContent);
			return all("#messages .answer-actions").length === count + 1 && find("#stop").hidden && all("#messages .assistant").at(-1).textContent;
		}, range + " response", 180000);
		if (!find("#latest").hidden) await click(find("#latest"));
		const sources = all("#messages .sources").at(-1);
		const pages = [...sources.querySelectorAll("[data-page]")].map(el => Number(el.dataset.page));
		await click(sources.querySelector("summary"));
		await shot(range);
		await record(range, { question, answer, pages });
		return { answer, pages };
	}
	const selected = await ask("selection", "Use only the selected passage. What operation is named in this passage? Quote the complete selected passage verbatim and cite its PDF page.");
	if (selected.pages.join() !== "4" || !/dot products?/i.test(selected.answer) ||
		!find(".sources section blockquote")?.textContent.includes(expected)) throw Error("Selection source mismatch");
	if (drafts().length || marker(4, 1)) throw Error("Sent passage still marked");
	await click(find("#new"));
	await wait(() => !find(".assistant") && !find("#question").value, "fresh chat without a selection");
	if (!find("#selection").hidden || drafts().length) throw Error("Selection leaked to a fresh chat");
	const retrieved = await ask("auto", "In Scaled Dot-Product Attention, what operation is performed between the query and the keys before scaling? Give its English name in plain text. Quote the sentence explaining this operation verbatim with its PDF page citation.");
	if (!retrieved.pages.includes(4) || new Set(retrieved.pages).size !== retrieved.pages.length
		|| retrieved.pages.some(page => !Number.isInteger(page) || page < 1 || page > context.pages.length))
		throw Error("Unexpected retrieved pages: " + retrieved.pages);
	if (!/\bdot[ -](?:products?|multiplied|multiplication)\b/i.test(retrieved.answer))
		throw Error("Unexpected attention operation: " + retrieved.answer);
	const quote = find('.assistant button[data-page="4"]')?.dataset.quote;
	const normalize = text => text.normalize("NFKC").replace(/[\s\u00ad-]/g, "");
	if (!quote || !/dot[ -]products?/i.test(quote) || !normalize(context.pages[3]).includes(normalize(quote)))
		throw Error("Missing or incorrect page four quotation: " + quote);
	await click(find(".sources summary"));

	const answerComment = "What does this operation compare?";
	const answerQuote = await selectAnswer(context, doc);
	await click(find("#selectionComment"));
	await type(answerComment);
	await shot("answer-comment");
	await click(find("#confirmSelection"));
	await wait(() => control(0, ".quote-text")?.textContent === answerQuote && find(".answer-quote-number")?.textContent === "1", "numbered answer quote");
	await selectPassage(context, 4, expected, "again");
	await addPDF("");
	await wait(() => control(1, ".quote-text")?.textContent === expected && marker(4, 2), "numbered second quote");
	const temporary = await selectPassage(context, 4, "apply a softmax function", "second-passage");
	await addPDF("");
	await wait(() => control(2, ".quote-text")?.textContent === temporary && marker(4, 3) && marker(4, 2), "two selections on page 4");
	await shot("same-page");
	await click(control(2, ".quote-remove"));
	await wait(() => drafts().length === 2 && !marker(4, 3) && marker(4, 2), "remove one selection");
	const abstract = await selectPassage(context, 1, "the Transformer", "abstract");
	const comment = "What does the abstract call this architecture?";
	await addPDF("Which architecture?");
	await wait(() => control(2, ".quote-text")?.textContent === abstract && marker(1, 3), "page 1 selection");
	await click(control(2, ".quote-edit"));
	await click(await wait(() => control(2, "input"), "comment editor"));
	await key("a", { metaKey: true });
	await type(comment);
	await key("Enter");
	await wait(() => control(2, ".quote-comment")?.textContent.includes(comment), "edited PDF comment");
	await click(control(2, ".quote-preview"));
	if (control(2, ".quote-preview").getAttribute("aria-expanded") !== "true") throw Error("Collapsed quote preview");
	await shot("preview");
	await click(control(2, ".quote-preview"));
	await click(control(1, ".quote-locate"));
	await wait(() => viewer.currentPageNumber === 4 && marker(4, 2), "return to the selected operation");
	await shot("return");
	await click(control(0, ".quote-locate"));
	await wait(() => find(".answer-quote-number")?.getBoundingClientRect().height, "return to answer excerpt");
	if (all("#messages .user").length !== 1 || !find("#stop").hidden) throw Error("Selection started a new turn");
	const excerpts = [answerQuote, expected, abstract];
	const comments = [answerComment, "", comment];
	await shot("mixed");
	await record("mixed", { excerpts, comments, removed: temporary, returnedToPage: 4 });
	const mixed = await ask("sent", "Answer both comments in English. In one sentence name the architecture and the operation. Use the answer excerpt only as context. Cite the selected PDF passages verbatim.");
	const sent = all("#messages .user").at(-1).querySelectorAll(".sent-quote");
	if (![1, 4].every(page => mixed.pages.includes(page)) || !/transformer/i.test(mixed.answer) || !/dot[ -]products?/i.test(mixed.answer) || sent.length !== excerpts.length ||
		excerpts.some((text, i) => !sent[i].textContent.includes(text) || !sent[i].textContent.includes(comments[i])))
		throw Error("Mixed question lost an excerpt, comment or answer");
	if (drafts().length || find(".answer-quote-number") || marker(4, 2) || marker(1, 3) || pdf.getAnnotations().length !== annotations)
		throw Error("Sent selections left temporary or permanent marks");
	await record("cleanup", { annotations, sent: sent.length, drafts: drafts().length });
}

// Measure a rendered word in the actual answer. Only trusted mouse input creates the selection.
async function selectAnswer({ wait, click, scroll }, doc) {
	const answer = doc.querySelector("#messages .assistant");
	const walker = doc.createTreeWalker(answer, doc.defaultView.NodeFilter.SHOW_TEXT);
	const log = doc.querySelector("#messages");
	const area = log.getBoundingClientRect();
	while (walker.nextNode()) {
		const node = walker.currentNode;
		const match = /\b(?:products?|multiplied|multiplication)\b/i.exec(node.textContent);
		if (!match || node.parentElement.closest("button, .katex")) continue;
		const range = doc.createRange();
		range.setStart(node, match.index);
		range.setEnd(node, match.index + match[0].length);
		let box = range.getBoundingClientRect();
		if (box.top < area.top || box.bottom > area.bottom) {
			await scroll(log, box.top - area.top - area.height / 2);
			box = range.getBoundingClientRect();
		}
		const rect = answer.getBoundingClientRect();
		const trusted = [];
		for (const name of ["pointerdown", "pointerup"]) {
			answer.addEventListener(name, event => { if (event.isTrusted) trusted.push(name); }, { once: true });
		}
		await click(answer, { clickCount: 2 }, (box.left + box.width / 2 - rect.left) / rect.width,
			(box.top + box.height / 2 - rect.top) / rect.height);
		await wait(() => doc.querySelector("#selectionComment")?.getBoundingClientRect().width, "answer selection bar");
		const selected = doc.defaultView.getSelection().toString().trim();
		if (trusted.length !== 2 || selected !== match[0]) throw Error("Wrong answer selection: " + selected);
		return selected;
	}
	throw Error("No selectable operation in the answer");
}
