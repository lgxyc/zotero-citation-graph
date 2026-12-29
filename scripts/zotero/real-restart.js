/* global Zotero, fixture, readerChat */
/* exported checkRealRestart, resumeRealRestart */
async function resumeRealRestart(context, saved) {
	const { win, click, wait, key, shot } = context;
	const row = await wait(() => [...win.document.querySelectorAll("#zotero-items-tree .row")].find(el =>
		el.textContent.includes(fixture.papers[0].title)), "previously imported paper");
	await click(row);
	const item = await wait(() => win.ZoteroPane.getSelectedItems().find(entry => entry.key === saved.itemKey), "same library record");
	await shot("relaunch-library");
	await key("Enter");
	const reader = await wait(() => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID), "reopened original PDF");
	await reader._initPromise;
	const pdf = Zotero.Items.get(reader.itemID);
	if (pdf.key !== saved.pdfKey || pdf.parentID !== item.id) throw Error("Different PDF after restart");
	await checkRealRestart({ ...context, reader, pdf, item }, saved);
}

async function checkRealRestart(context, saved) {
	const { win, item, pdf, click, wait, shot, record, type, key } = context;
	const { open, close, find } = readerChat(context);
	const doc = await open();
	const mainDraft = "Which language pair achieved 28.4 BLEU according to the abstract? Answer in one short English sentence.";
	const sideDraft = "How do attention and convolution differ?";
	const all = selector => [...doc.querySelectorAll(selector)];
	const transcript = area => all(area + " .user, " + area + " .assistant").map(el => el.textContent.trim());
	async function fill(selector, text) {
		await click(find(selector));
		await type(text);
		await wait(() => find(selector).value === text, "typed " + selector);
	}
	async function ask(question, expected, side = false) {
		const area = side ? "#sideMessages" : "#messages";
		const before = transcript(area).length;
		const input = side ? "#sideQuestion" : "#question";
		if (find(input).value !== question) await fill(input, question);
		await click(find(side ? "#sideSend" : "#send"));
		const answer = await wait(() => {
			const stopped = find(side ? "#sideStop" : "#stop").hidden;
			const error = find("#error").textContent || (side && stopped && find("#sideStatus").textContent);
			if (error) throw Error(error);
			const messages = transcript(area);
			if (stopped && messages.length === before + 2 && messages.at(-2) === question) return messages.at(-1);
		}, "completed Codex turn", 180000);
		await record(side ? "side" : "main", { question, answer });
		if (!expected.test(answer)) throw Error("Answer does not match the paper: " + answer);
	}
	if (!saved) {
		await click(find("#research"));
		await click(all(".research-tabs button").find(button => button.textContent === "范围"));
		await wait(() => doc.activeElement === find("#range"), "range select");
		await type("指");
		await wait(() => find("#range").value === "pages", "page range");
		await fill("#pages", "1");
		await key("Escape");
		await ask("What new architecture does the abstract propose? Name it in one short English sentence and cite page 1.", /transformer/i);
		await fill("#question", mainDraft);
		await click(find("#messages .sideOpen"));
		await wait(() => !find("#sideChat").hidden, "side chat");
		await ask("What mechanism is the architecture based on? Reply in one short English sentence and cite page 1.", /attention/i, true);
		await fill("#sideQuestion", sideDraft);
		await shot("before-quit");
		await record("persisted", { itemKey: item.key, pdfKey: pdf.key, main: transcript("#messages"), side: transcript("#sideMessages"), mainDraft, sideDraft });
		await click(find("#sideClose"));
		await close();
		await key("w", { metaKey: true });
		await wait(() => win.Zotero_Tabs.selectedID === context.graphTab, "back to graph");
		await key("w", { metaKey: true });
		await wait(() => win.Zotero_Tabs.selectedID === "zotero-pane", "library before quit");
		return;
	}
	const same = (area, messages) => JSON.stringify(transcript(area)) === JSON.stringify(messages);
	await wait(() => same("#messages", saved.main) && find("#question").value === saved.mainDraft, "restored main conversation and draft");
	await click(await wait(() => find("#messages .sideOpen span")?.parentElement, "saved side chat badge"));
	await wait(() => same("#sideMessages", saved.side) && find("#sideQuestion").value === saved.sideDraft, "restored side conversation and draft");
	for (const selector of ["#messages", "#sideMessages"]) {
		if (!find(selector + ' .assistant button[data-page="1"]')) throw Error("Missing restored page 1 citation in " + selector);
	}
	await shot("restored");
	await record("restored", { main: transcript("#messages"), side: transcript("#sideMessages"),
		mainDraft: find("#question").value, sideDraft: find("#sideQuestion").value });
	await click(find("#sideClose"));
	await ask(mainDraft, /German/i);
	for (const [question, expected] of [
		["What BLEU score is reported for the English-to-French task?", /41[.,]8/],
		["How many GPUs did the English-to-French experiment use?", /eight|8/i],
		["How many days did it take to train on the English-to-French task?", /3[.,]5|three and a half/i],
		["Which other task beyond translation is mentioned at the end of the abstract?", /pars/i],
		["What connection did the best performing earlier models add between encoder and decoder?", /attention/i]
	]) await ask(question + " Reply in one short English sentence.", expected);
	await click(find("#settings"));
	if (!find("#memory").hidden || transcript("#messages").length !== 14) throw Error("Unexpected summary before threshold");
	await shot("before-compression");
	await key("Escape");
	await ask("Which architecture did we identify in the very first turn? Give only its name in English.", /transformer/i);
	await click(find("#settings"));
	await click(await wait(() => !find("#memory").hidden && find("#memory summary"), "compressed discussion"));
	await wait(() => find("#memory").open, "expanded conversation summary");
	const summary = find("#memory div").textContent;
	if (!/transformer/i.test(summary) || transcript("#messages").length !== 16 || !same("#messages", [...saved.main, ...transcript("#messages").slice(2)]))
		throw Error("Summary or retained transcript does not reflect the first turn");
	await shot("compressed");
	await record("compression", { summary, turns: 8, messages: 16 });
	await key("Escape");
	await close();
}
