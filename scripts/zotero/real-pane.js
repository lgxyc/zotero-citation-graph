/* global Zotero */
/* exported checkRealPane */
async function checkRealPane({ win, item, other, click, wait, shot, record, key, scroll }) {
	const doc = win.document;
	const tabs = win.Zotero_Tabs;
	const selected = paper => {
		const items = win.ZoteroPane.getSelectedItems();
		return tabs.selectedID === "zotero-pane" && items.length === 1 && items[0].id === paper.id;
	};
	const focus = item.getField("title");
	const related = other.getField("title");
	async function section(paper, group, title, empty) {
		const button = await wait(() => [...doc.querySelectorAll("#zotero-view-item-sidenav [data-pane]")]
			.find(node => node.dataset.pane === Zotero.CitationGraph._paneID), "related literature button");
		await click(button);
		const entry = await wait(() => doc.querySelector(".citation-graph-ego")?.contentDocument
			?.querySelector('[data-relation="' + group + '"] .entry[data-id="' + paper.id + '"]'), group + " paper");
		const pane = entry.ownerDocument;
		const frame = doc.querySelector(".citation-graph-ego");
		const visible = () => {
			const rect = frame.getBoundingClientRect();
			const target = entry.getBoundingClientRect();
			return doc.elementFromPoint(rect.x + target.x + target.width / 2, rect.y + target.y + target.height / 2) === frame;
		};
		await Zotero.Promise.delay(700);
		if (!visible()) {
			await scroll(doc.querySelector("#zotero-item-pane-content"), frame.getBoundingClientRect().y - win.innerHeight / 2);
			await wait(visible, "visible relationship section");
		}
		const opposite = pane.querySelector('[data-relation="' + empty + '"]');
		if (pane.querySelectorAll(".entry").length !== 1 || entry.closest("section").querySelector("h3").textContent !== title
			|| (opposite && !opposite.querySelector(".rel-empty"))) throw Error("Incorrect relationship groups");
		return entry;
	}
	await wait(() => selected(other), "BERT selected in library");
	const entry = await section(item, "earlier", "参考文献", "later");
	await shot("pane");
	await click(entry, { type: "mousemove" });
	const preview = await wait(() => {
		const frame = doc.querySelector(".citation-graph-preview");
		return frame?.style.visibility === "visible" && frame.contentDocument.querySelector("#paper-preview h2")?.textContent.includes(focus) && frame;
	}, "Attention hover preview");
	await shot("preview");
	await click(entry);
	await wait(() => selected(item) && (!preview.isConnected || preview.style.visibility === "hidden"), "follow related entry");
	const reverse = await section(other, "later", "引用本文", "earlier");
	await shot("pane-reverse");
	await click(reverse.ownerDocument.querySelector("#open"));
	await wait(() => {
		const graph = Zotero.CitationGraph._tabs.get(tabs.selectedID)?.iframe.contentDocument;
		return graph?.querySelector(".node.paper.pinned")?.getAttribute("aria-label").split(" · ")[0] === focus
			&& graph.querySelector("#panel h2.title")?.textContent === focus && graph.querySelector("#panel .rel button")?.title === related
			&& graph.querySelector(".link.highlight[d]");
	}, "full graph focused on Attention");
	await shot("pane-graph");
	await key("w", Zotero.isMac ? { metaKey: true } : { ctrlKey: true });
	await wait(() => selected(item) && !Zotero.CitationGraph._tabs.size, "return to selected paper");
	await record("item-pane", { earlier: focus, later: related, preview: focus, graphFocus: focus, returnedToLibrary: true });
}
