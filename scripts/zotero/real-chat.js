/* global Zotero, readerChat */
/* exported checkRealChat */
async function checkRealChat(context) {
	const { win, view, viewer, pdf, item, wait, shot, record, click, type, key, scroll } = context;
	const expected = "The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder.";
	const normalize = text => text.normalize("NFKC").replace(/[\s\u00ad-]/g, "");
	const { open, close, find } = readerChat(context);
	let doc;
	async function fill(selector, text) {
		const input = find(selector);
		await click(input);
		await type(text);
		await wait(() => input.value === text, "typed " + selector);
	}
	async function select(selector, target) {
		const control = find(selector);
		await wait(() => doc.activeElement === control && control.getBoundingClientRect().width, "focused " + selector);
		await type(target);
		await wait(() => control.value === target, "selected " + target);
	}
	async function clickMessage(element) {
		const log = find("#messages");
		const box = log.getBoundingClientRect();
		const target = element.getBoundingClientRect();
		if (target.top < box.top || target.bottom > box.bottom) {
			await scroll(log, Math.round(target.top + target.height / 2 - box.top - box.height / 2));
		}
		await click(element);
	}
	async function ask(side, question) {
		const area = side ? "#sideMessages" : "#messages";
		await fill(side ? "#sideQuestion" : "#question", question);
		const send = find(side ? "#sideSend" : "#send");
		if (send.disabled) throw Error("Chat send disabled");
		await click(send);
		return wait(() => {
			const error = find("#error").textContent || (side && find("#sideStop").hidden && find("#sideStatus").textContent);
			if (error) throw Error(error);
			if (find(area + " .answer-actions") && find(side ? "#sideStop" : "#stop").hidden)
				return find(area + " .assistant").textContent.trim();
		}, side ? "side answer" : "main answer", 180000);
	}

	doc = await open();
	const model = find("#model").value;
	await click(find("#settings"));
	const settings = [...doc.querySelectorAll("#settingsPanel label > :is(select, input)")];
	if (settings.map(control => control.id).join(",") !== "model,effort") throw Error("Unexpected chat settings");
	const alternate = [...find("#model").options].find(option => option.value !== model)?.value;
	if (!alternate) throw Error("Model switching requires a second model");
	await select("#model", alternate);
	await shot("model");
	// Let the native select finish the previous type-ahead search.
	await Zotero.Promise.delay(1000);
	await select("#model", model);
	if (find("#model").value !== model || find("#settings span").textContent !== model) throw Error("Model not restored");
	await key("Escape");
	await record("model", { model, alternate, restored: true });
	const question = "Which two types of neural networks did dominant sequence transduction models use? Reply in one short English sentence. Cite the complete first sentence of the abstract verbatim using the required page and exact sentence format.";
	const answer = await ask(false, question);
	const citation = find('#messages .assistant button[data-page="1"][data-quote]');
	if (!/recurrent/i.test(answer) || !/convolutional/i.test(answer) || !citation ||
		normalize(citation.dataset.quote) !== normalize(expected) || !find('#messages .sources [data-page="1"]')) {
		throw Error("Incorrect abstract answer or citation: " + answer + " / " + citation?.dataset.quote);
	}
	const pages = [...doc.querySelectorAll("#messages .sources [data-page]")].map(el => el.dataset.page);
	if (pages.length !== 6 || new Set(pages).size !== 6) throw Error("Unexpected automatic retrieval: " + pages);
	const quote = citation.dataset.quote;
	await record("chat", { model, question, answer, quote, pages });
	const annotations = pdf.getAnnotations().length;
	const container = viewer.container;
	for (let attempt = 0; attempt < 8 && viewer.currentPageNumber !== 3; attempt++) {
		const delta = viewer.getPageView(2).div.getBoundingClientRect().top - container.getBoundingClientRect().top;
		await scroll(container, Math.round(delta));
		await Zotero.Promise.delay(300);
	}
	await wait(() => viewer.currentPageNumber === 3 && viewer.getPageView(2)?.canvas, "page 3 before citation");
	await clickMessage(citation);
	const highlight = () => viewer.getPageView(0)?.div.querySelector(".citation-graph-passage");
	const layer = await wait(() => viewer.currentPageNumber === 1 && highlight(), "page 1 citation highlight");
	const lines = [...layer.children].map(mark => mark.getBoundingClientRect());
	if (Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID)?.itemID !== pdf.id || !lines.length ||
		lines.some(box => !box.width || !box.height || box.bottom < 0 || box.top > view._iframeWindow.innerHeight)) {
		throw Error("Abstract highlight is outside the active PDF");
	}
	await shot("chat");
	await wait(() => !highlight(), "temporary highlight cleanup");
	if (pdf.getAnnotations().length !== annotations) throw Error("Citation created a permanent annotation");
	await record("citation", { fromPage: 3, toPage: 1, lines: lines.length, cleared: true });

	const notes = new Set(item.getNotes());
	await clickMessage(find("#messages .note"));
	const id = await wait(() => item.getNotes().find(key => !notes.has(key)), "new child note");
	const note = Zotero.Items.get(id);
	const link = "zotero://open-pdf/library/items/" + pdf.key + "?page=1";
	if (note.parentID !== item.id || !note.getNote().includes(link) || !/convolutional/i.test(note.getNote()))
		throw Error("Exported note lacks the answer or the page 1 link");
	await shot("note");
	await record("note", { link, child: true });

	const followup = "Which new architecture does the abstract propose instead, and what mechanism is it based on? Use the architecture's name and the mechanism in one short English sentence.";
	await clickMessage(find("#messages .sideOpen"));
	await wait(() => !find("#sideChat").hidden, "side chat");
	const reply = await ask(true, followup);
	if (!/transformer/i.test(reply) || !/attention/i.test(reply)) throw Error("Unexpected side answer: " + reply);
	await wait(() => win.ZoteroContextPane.activeEditor?.item?.id === note.id, "pinned reader note behind chat");
	const beforeSide = note.getNote();
	await click(find("#sideMessages .note"));
	await wait(() => note.getNote() !== beforeSide && /transformer/i.test(note.getNote()) && /attention/i.test(note.getNote()), "side answer in the same note");
	if (item.getNotes().length !== notes.size + 1 || !note.getNote().includes(link) || !/convolutional/i.test(note.getNote()))
		throw Error("Side answer replaced the original answer or created another note");
	await record("side-note", { sameNote: true, mainAnswerRetained: true });
	function checkHistory() {
		for (const [area, prompt, text] of [["#messages", question, answer], ["#sideMessages", followup, reply]]) {
			if (doc.querySelectorAll(area + " .user").length !== 1 || doc.querySelectorAll(area + " .assistant").length !== 1 ||
				find(area + " .user").textContent !== prompt || find(area + " .assistant").textContent.trim() !== text)
				throw Error("Incorrect conversation history in " + area);
		}
	}
	checkHistory();
	await click(find("#sideClose"));
	await wait(() => find("#sideChat").hidden, "closed side chat");
	const original = find("#session").value;
	await click(find("#new"));
	await wait(() => find("#session").options.length === 2 && !find("#messages .assistant"), "new session");
	const draft = "How does multi-head attention work?";
	await fill("#question", draft);
	await close();
	doc = await open();
	await wait(() => find("#question").value === draft, "restored draft");
	await click(find("#history"));
	await wait(() => doc.activeElement === find("#searchHistory"), "history search");
	await shot("history");
	await key("Tab");
	await wait(() => doc.activeElement === find("#session"), "session list");
	await key("ArrowDown");
	await wait(() => find("#session").value === original && !find("#question").value, "original session");
	await record("history", { sessions: find("#session").options.length, draft, restored: true });
	await clickMessage(await wait(() => find("#messages .sideOpen span")?.parentElement, "saved side chat badge"));
	await wait(() => find("#sideMessages .assistant"), "restored side answer");
	checkHistory();
	await shot("side-chat");
	await record("side-chat", { followup, reply, independent: true, restored: true });
	await close();
}
