/* global Services, Zotero, realInput */
/* exported checkRealSaved */
async function checkRealSaved({ win, wait, key, click, type, shot, record, other }) {
	const doc = win.document;
	const tabs = win.Zotero_Tabs;
	await key("w", { metaKey: true });
	await wait(() => tabs.selectedID === "zotero-pane", "return to library");
	await key("F", { metaKey: true, shiftKey: true });
	const field = await wait(() => [...doc.querySelectorAll("advanced-search-pane #search-textbox")].find(el => el.getBoundingClientRect().width), "advanced search condition", 4000);
	const pane = field.closest("advanced-search-pane");
	await click(field);
	await type("BERT");
	await click(pane.querySelector(".search-button"));
	await shot("condition");
	const name = "BERT papers";
	async function fill() {
		const dialog = await wait(() => {
			const target = Services.wm.getMostRecentWindow(null);
			return target && target !== win && target.document.activeElement?.localName === "input" && target;
		}, "saved search name", 5000);
		const controls = realInput(dialog);
		await controls.key("a", { metaKey: true });
		await controls.type(name);
		await shot("name", dialog);
		await controls.key("Enter");
	}
	await Promise.all([fill(), click(pane.querySelector(".save-button"))]);
	const row = await wait(() => [...doc.querySelectorAll("#zotero-collections-tree .row")].find(node => node.textContent === name), "saved search row", 6000);
	await click(row);
	const search = await wait(() => win.ZoteroPane.getSelectedSavedSearch()?.name === name && win.ZoteroPane.getSelectedSavedSearch(), "selected saved search");
	await shot("library");
	await click(doc.getElementById("citation-graph-toolbar"));
	const graph = await wait(() => {
		const target = Zotero.CitationGraph._tabs.get(tabs.selectedID)?.iframe.contentDocument;
		return target?.querySelector("#scopes")?.value === "search:" + search.id && !target.querySelector("#app").inert && target.querySelector(".node.paper[transform]") && target;
	}, "saved search graph");
	const nodes = [...graph.querySelectorAll(".node.paper")];
	if (nodes.length !== 1 || !nodes[0].getAttribute("aria-label").startsWith(other.getField("title"))) throw Error("Incorrect saved search results");
	await shot("graph");
	await record("saved", { name, scope: graph.querySelector("#scopes").value, title: other.getField("title") });
}
