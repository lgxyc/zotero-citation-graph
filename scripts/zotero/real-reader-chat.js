/* exported readerChat */
function readerChat({ win, reader, item, wait, click }) {
	const chat = (target = win) => target.document.querySelector(".citation-graph-chat")?.contentDocument;
	const find = selector => chat()?.querySelector(selector);
	const dock = () => wait(() => {
		if (find("#error")?.textContent) throw Error(find("#error").textContent);
		return find("#model")?.value && find("#title").textContent === item.getField("title") && chat();
	}, "Codex model and active paper", 65000);
	async function open() {
		const rail = await wait(() => win.document.querySelector("#zotero-context-pane-sidenav .citation-graph-chat-toggle"), "reader chat button");
		if (!rail.getBoundingClientRect().width || rail.getBoundingClientRect().left >= win.innerWidth) {
			await click(reader._iframeWindow.document.querySelector(".context-pane-toggle"));
			await wait(() => rail.getBoundingClientRect().width && rail.getBoundingClientRect().right <= win.innerWidth, "reader sidebar");
		}
		await click(rail);
		return dock();
	}
	async function close() {
		await click(find("#close"));
		await wait(() => !chat(), "closed chat");
	}
	return { open, close, dock, find, chat };
}
