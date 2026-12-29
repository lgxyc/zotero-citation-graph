/* global readerChat */
/* exported checkRealPrompts */
async function checkRealPrompts(context) {
	const { click, key, type, wait, shot, record, other, win, graph, graphTab, switchTab, item } = context;
	const { open, close, find, dock, chat } = readerChat(context);
	let doc = await open();
	const title = other.getField("title");
	const question = () => find("#question");
	const command = name => [...doc.querySelectorAll("#researchContent button")].find(button => button.textContent === name);
	const selected = () => find("#sourceChips").textContent.includes(title);
	await click(question());
	await type("@BERT");
	await wait(() => find("#sourceResults .highlight")?.textContent.includes(title), "BERT in @ search");
	await shot("mention");
	await key("Enter");
	await wait(() => selected() && !question().value, "selected BERT");
	await click(find("#sourceChips button"));
	await wait(() => !selected(), "remove BERT");
	await click(find("#research"));
	await click(await wait(() => find(".research-groups button"), "add related papers"));
	await wait(selected, "BERT from related items");
	await click(question());
	await type("/比较");
	await wait(() => command("比较论文")?.classList.contains("highlight"), "built-in prompt");
	await key("Enter");
	await wait(() => question().value.includes("逐篇比较"), "inserted prompt");
	await key("a", { metaKey: true });
	await key("Backspace");
	await type("/Models");
	await click(await wait(() => command("＋ 自定义指令"), "new prompt"));
	await wait(() => doc.activeElement === find("#commandName"), "prompt name");
	await type("Models");
	if (!command("保存").disabled) throw Error("Empty prompt was accepted");
	const prompt = "Name the architecture proposed by each paper in one sentence and cite both sources.";
	await click(find("#commandPrompt"));
	await type(prompt);
	await click(command("保存"));
	await wait(() => command("Models")?.title === prompt, "saved prompt");
	await key("Escape");
	await click(question());
	await key("a", { metaKey: true });
	await key("Backspace");
	await close();
	doc = await open();
	await wait(selected, "restored source");
	await click(question());
	await type("/models");
	await wait(() => command("Models")?.classList.contains("highlight"), "saved custom prompt");
	await shot("saved");
	await key("Enter");
	await wait(() => question().value === prompt, "custom prompt inserted");
	await click(find("#send"));
	const answer = await wait(() => {
		if (find("#error").textContent) throw Error(find("#error").textContent);
		return find(".answer-actions") && find("#stop").hidden && find(".assistant").textContent;
	}, "custom prompt response", 180000);
	if (!/transformer/i.test(answer) || !/BERT/i.test(answer) || !find('.sources [data-source="2"]'))
		throw Error("Missing one of the compared papers: " + answer);
	await shot("answer");
	await record("prompts", { title, prompt, answer, related: true, restored: true });
	await close();

	async function restore(name, control) {
		await click(control);
		await dock();
		await wait(() => find(".assistant")?.textContent === answer && selected(), name + " restored both papers and answer");
		await shot(name);
		if (control.matches(".citation-graph-chat-toggle")) {
			await click(control);
			await wait(() => !chat() && control.getAttribute("aria-pressed") === "false", "rail closed");
		}
		else await close();
	}
	await switchTab(graphTab);
	await restore("details", graph.querySelector("#panel [data-open-chat]"));
	await restore("graph", win.document.querySelector("#zotero-context-pane-sidenav .citation-graph-chat-toggle"));
	await switchTab("zotero-pane");
	await click(await wait(() => [...win.document.querySelectorAll("#zotero-items-tree .row")]
		.find(el => el.textContent.includes(item.getField("title"))), "main paper"));
	await wait(() => win.ZoteroPane.getSelectedItems().length === 1 && win.ZoteroPane.getSelectedItems()[0].id === item.id, "single paper");
	await restore("library", win.document.querySelector("#zotero-view-item-sidenav .citation-graph-chat-toggle"));
	await record("reopen", ["graph details", "graph rail", "library rail"]);
}
