/* global Zotero, IOUtils, PROFILE_DATA */
/* exported startup */
function startup() {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		const report = text => IOUtils.writeUTF8(data + "/result", text);
		try {
			await checkGraph();
			await report("PASS Zotero " + Zotero.version + ": item pane, network, timeline");
		}
		catch (error) {
			await report("FAIL " + error + "\n" + error.stack);
		}
	});
}

async function waitFor(find, description) {
	for (let i = 0; i < 200; i++) {
		const value = find();
		if (value) return value;
		await Zotero.Promise.delay(100);
	}
	throw Error("Missing " + description);
}

async function checkGraph() {
	const plugin = await waitFor(() => Zotero.CitationGraph, "installed plugin");
	if (!Zotero.getMainWindow()) Zotero.openMainWindow();
	const win = await waitFor(() => Zotero.getMainWindow()?.Zotero_Tabs && Zotero.getMainWindow(), "library window");
	const items = [];
	for (const year of [2022, 2024]) {
		const item = new Zotero.Item("journalArticle");
		item.libraryID = Zotero.Libraries.userLibraryID;
		item.setField("title", "Sample " + year);
		item.setField("date", String(year));
		item.setField("abstractNote", "Sample abstract");
		item.addTag("Demo");
		if (items.length) item.addRelatedItem(items[0]);
		await item.saveTx();
		items.push(item);
	}
	const body = win.document.createXULElement("vbox");
	win.document.documentElement.appendChild(body);
	await plugin.renderEgo(body, items[1]);
	const button = await waitFor(() => body.querySelector("browser")?.contentDocument?.querySelector("#open"), "item pane");
	button.click();
	const doc = await waitFor(() => [...plugin._tabs.values()][0]?.iframe.contentDocument, "graph tab");
	await waitFor(() => doc.querySelector(".node.pinned") && doc.querySelector(".link.highlight"), "focused network");
	if (doc.querySelector("#panel .abstract")?.textContent !== "Sample abstract"
		|| doc.querySelector("#panel .paper-tags li")?.textContent !== "Demo") throw Error("Missing paper details");
	doc.getElementById("lay-time").click();
	await waitFor(() => doc.querySelector(".timeline .lane") && doc.querySelector(".node.pinned"), "focused timeline");
}
