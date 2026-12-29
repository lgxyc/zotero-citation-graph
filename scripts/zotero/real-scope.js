/* global Services, Zotero, realInput */
/* exported checkRealScope */
async function checkRealScope({ win, item, other, wait, click, choose, selectBoth, openFromMenu, key, type, shot, record }) {
	const doc = win.document;
	const pane = win.ZoteroPane;
	async function create(name) {
		// The native dialog runs a modal event loop inside the toolbar click.
		const fill = async () => {
			const dialog = await wait(() => {
				const current = Services.wm.getMostRecentWindow(null);
				return current?.document.documentElement.id === "new-collection-dialog"
					&& current.document.activeElement?.id === "name" && current;
			}, "new collection dialog");
			const controls = realInput(dialog);
			await controls.type(name);
			await shot("new-" + name, dialog);
			await controls.key("Enter");
		};
		await Promise.all([fill(), click(doc.getElementById("zotero-tb-collection-add"))]);
		return wait(() => pane.getSelectedCollection()?.name === name && pane.getSelectedCollection(), "collection " + name);
	}
	const parent = await create("Transformers");
	const child = await create("Language");
	if (child.parentID !== parent.id) throw Error("Wrong parent");
	const rows = selector => [...doc.querySelectorAll(selector + " .row")];
	await click(rows("#zotero-collections-tree")[0]);
	await click(await selectBoth(), { type: "contextmenu", button: 2 });
	const popup = doc.getElementById("zotero-add-to-collection-popup");
	await choose(doc.getElementById("zotero-itemmenu"), popup.parentNode, "ArrowRight");
	await wait(() => popup.state === "open", "collection submenu");
	const folder = popup.querySelector('menu[value="C' + parent.id + '"]');
	await choose(popup, folder, "ArrowRight");
	await choose(folder.menupopup, folder.querySelector('menuitem[value="C' + child.id + '"]'), "Enter");
	await wait(() => [item, other].every(paper => paper.inCollection(child.id)), "both papers in child");
	if (parent.getChildItems().length) throw Error("Parent should only include papers through its child");
	const parentRow = () => rows("#zotero-collections-tree").find(el => el.textContent === parent.name);
	await click(parentRow());
	await wait(() => pane.getSelectedCollection()?.id === parent.id, "selected parent collection");
	await shot("tree");
	await openFromMenu(parentRow(), "collection");
	const tabs = win.Zotero_Tabs;
	const graph = await wait(() => Zotero.CitationGraph._tabs.get(tabs.selectedID)?.iframe.contentDocument?.querySelector(".node.paper[transform]")?.ownerDocument, "parent graph");
	const graphID = tabs.selectedID;
	const scopes = graph.getElementById("scopes");
	const papers = [item, other].map(paper => paper.getField("title"));
	const nodes = () => [...graph.querySelectorAll(".node.paper[transform]")];
	function loaded(scope) {
		return scopes.value === scope && !scopes.inert && !graph.getElementById("app").inert
			&& nodes().length === papers.length && graph.querySelectorAll("path.link:not(.shared)[d]").length === 1;
	}
	await wait(() => loaded("collection:" + parent.id), "parent contains descendants");
	for (const title of papers) {
		const node = nodes().find(el => el.getAttribute("aria-label").startsWith(title));
		await click(node.querySelector(".hit"));
		await wait(() => graph.querySelector("#panel h2.title")?.textContent === title
			&& graph.querySelector("#panel .badge")?.title === child.name, "child grouping for " + title);
	}
	await shot("parent-graph");
	async function switchTo(scope) {
		await click(graph.getElementById("search"));
		for (let i = 0; i < 8 && graph.activeElement !== scopes; i++) await key("Tab", { shiftKey: true });
		if (graph.activeElement !== scopes) throw Error("Cannot focus scope selector: " + graph.activeElement.id);
		const label = [...scopes.options].find(option => option.value === scope).text;
		await type(label[0]);
		await wait(() => loaded(scope) && scopes.title === (scope === "library" ? label : child.name), "scope " + label);
		await record("scope", { label, papers: nodes().length });
	}
	await switchTo("collection:" + child.id);
	await shot("child-graph");
	await switchTo("library");
	await record("nested-collections", { parent: parent.name, child: child.name, papers });
	await key("w", { metaKey: true });
	await wait(() => tabs.selectedID === "zotero-pane" && !Zotero.CitationGraph._tabs.has(graphID), "close collection graph");
}
