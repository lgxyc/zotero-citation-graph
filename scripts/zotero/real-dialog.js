/* global Services, realInput, readerChat */
/* exported checkRealDialog */
async function checkRealDialog(context) {
	const { win, click, type, key, wait, shot, record } = context;
	const { open, close, chat, dock, find } = readerChat(context);
	let doc = await open();
	const question = "Which architecture does this paper introduce? Give its name in one sentence.";
	await click(find("#question"));
	await type(question);
	const original = find("#session").value;
	async function floating(pinned) {
		const child = await wait(() => {
			for (const target of Services.wm.getEnumerator(null)) {
				if (target === win || target.closed) continue;
				const pane = chat(target);
				const pin = pane?.querySelector("#alwaysOnTop");
				if (pin && !pin.hidden && pin.getAttribute("aria-pressed") === String(pinned)
					&& pane.querySelector("#question").value === question && pane.querySelector("#session").value === original) return target;
			}
		}, "floating chat and preserved draft, pinned=" + pinned);
		await shot(pinned ? "pinned" : "floating", child);
		return child;
	}
	await click(find("#float"));
	const detached = await floating(false);
	const { click: toggle } = realInput(detached);
	await toggle(chat(detached).querySelector("#alwaysOnTop"));
	const pinned = await floating(true);
	await wait(() => detached.closed && !chat(win), "replaced floating window");
	const { click: redock } = realInput(pinned);
	await redock(chat(pinned).querySelector("#float"));
	doc = await dock();
	await wait(() => pinned.closed && find("#alwaysOnTop").hidden && find("#question").value === question, "redocked draft");
	await record("floating", { pinnedControl: true, replaced: true, redocked: true, draft: question });

	async function answer() {
		return wait(() => {
			if (find("#error").textContent) throw Error(find("#error").textContent);
			if (!find("#stop").hidden || !find("#messages .branch")) return;
			const response = find("#messages .assistant").textContent.trim();
			if (!/transformer/i.test(response) || find("#messages .user").textContent !== question) throw Error("Unexpected reply: " + response);
			return response;
		}, "completed Transformer answer", 60000);
	}
	await click(find("#send"));
	const first = await answer();
	await click(find("#messages .answer-actions .more"));
	await click(find("#messages .retry"));
	await wait(() => find("#session").value !== original && find("#session").options.length === 2, "retry in a separate conversation");
	const second = await answer();
	const retry = find("#session").value;
	await click(find("#messages .answer-actions .more"));
	await click(find("#messages .branch"));
	await wait(() => find("#session").value !== retry && find("#session").options.length === 3, "new answer branch");
	if (await answer() !== second) throw Error("Branch lost regenerated answer");
	await shot("branch");
	await record("regenerate", { question, first, second, branchPreserved: true });
	await click(find("#question"));
	await type("Explain the architecture in detail, including every encoder and decoder sublayer.");
	await click(find("#send"));
	await wait(() => !find("#stop").hidden && find("#new").disabled, "active follow-up");
	await click(find("#stop"));
	await wait(() => find("#stop").hidden && !find("#new").disabled && find("#error").textContent.includes("已停止生成"), "stopped generation");
	await shot("stopped");
	await record("stop", { status: find("#error").textContent });

	const name = "Encoder review";
	await click(find("#history"));
	await click(find("#rename"));
	await wait(() => doc.activeElement === find("#renameTitle"), "rename field");
	await type(name);
	await key("Enter");
	await wait(() => find("#historyPanel").hidden && find("#activeTitle").textContent === name, "renamed branch");
	await click(find("#history"));
	await click(find("#pin"));
	await wait(() => find("#pin").getAttribute("aria-pressed") === "true" && find("#session").options[0].text === name
		&& find("#session").options[0].parentElement.label === "置顶", "pinned conversation");
	await click(find("#searchHistory"));
	await type("ENCODER REVIEW");
	await wait(() => find("#session").options.length === 1 && find("#session").options[0].text === name, "unique history search");
	await shot("search");
	await key("Escape");
	await click(find("#history"));
	await wait(() => find("#session").options.length === 3 && find("#session").options[0].text === name, "unfiltered history");
	await key("Tab");
	await wait(() => doc.activeElement === find("#session"), "history list");
	await key("End");
	await wait(() => find("#session").value === original && find("#messages .assistant")?.textContent.trim() === first, "preserved original answer");
	await record("history", { renamed: name, pinned: true, searchMatches: 1, conversations: 3, originalPreserved: true });
	await close();
}
