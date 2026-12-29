/* global Services, activateZotero, Zotero, realInput */
/* exported checkRealTools */
async function checkRealTools({ win, click, wait, key, selectBoth, item, other, choose, shot, record }) {
	const doc = win.document;
	const tabs = win.Zotero_Tabs;
	async function close() {
		await key("w", { metaKey: true });
		await wait(() => tabs.selectedID === "zotero-pane", "return to library");
	}
	await close();
	async function activate(id, label) {
		let trusted = false;
		function observe(event) {
			if (event.target.getAttribute("data-l10n-id") === "citation-graph-menu-" + id) trusted = event.isTrusted;
		}
		doc.addEventListener("command", observe, true);
		try {
			await activateZotero(label);
			await wait(() => trusted, "trusted " + label, 3000);
			await record("native-menu", { submenu: "文献工作台", label, trusted });
		}
		finally { doc.removeEventListener("command", observe, true); }
	}
	async function graph(scope) {
		await wait(() => {
			const graph = Zotero.CitationGraph._tabs.get(tabs.selectedID)?.iframe.contentDocument;
			const nodes = [...(graph?.querySelectorAll(".node.paper[transform]") || [])];
			return graph?.querySelector("#scopes")?.value === scope && nodes.length === 2
				&& [item, other].every(paper => nodes.some(node => node.getAttribute("aria-label").startsWith(paper.getField("title"))));
		}, "tools graph " + scope);
		await shot(scope.split(":")[0]);
		await close();
	}
	await selectBoth();
	await activate("open-items", "查看所选文献的图谱");
	await graph("items");
	async function create() {
		const dialog = await wait(() => {
			const current = Services.wm.getMostRecentWindow(null);
			return current?.document.documentElement.id === "new-collection-dialog" && current.document.activeElement?.id === "name" && current;
		}, "new collection dialog");
		const controls = realInput(dialog);
		await controls.type("Transformers");
		await controls.key("Enter");
	}
	await Promise.all([create(), click(doc.getElementById("zotero-tb-collection-add"))]);
	const folder = await wait(() => win.ZoteroPane.getSelectedCollection()?.name === "Transformers" && win.ZoteroPane.getSelectedCollection(), "new collection");
	const rows = () => [...doc.querySelectorAll("#zotero-collections-tree .row")];
	await click(rows()[0]);
	await click(await selectBoth(), { type: "contextmenu", button: 2 });
	const popup = doc.getElementById("zotero-add-to-collection-popup");
	await choose(doc.getElementById("zotero-itemmenu"), popup.parentNode, "ArrowRight");
	await wait(() => popup.state === "open", "collection submenu");
	await choose(popup, popup.querySelector('menuitem[value="C' + folder.id + '"]'), "Enter");
	await wait(() => [item, other].every(paper => paper.inCollection(folder.id)), "added papers");
	await click(rows().find(row => row.textContent === folder.name));
	await wait(() => win.ZoteroPane.getSelectedCollection()?.id === folder.id, "selected Transformers");
	await activate("open-selection", "查看当前分类或文库的图谱");
	await graph("collection:" + folder.id);
	await activate("preferences", "文献工作台设置…");
	const prefs = await wait(() => {
		const target = Services.wm.getMostRecentWindow("zotero:pref");
		return target?.document.querySelector("#cg-rules fieldset")?.getBoundingClientRect().width && target;
	}, "workspace settings");
	await shot("settings", prefs);
	await realInput(prefs).key("w", { metaKey: true });
	await wait(() => prefs.closed, "closed workspace settings");
}
