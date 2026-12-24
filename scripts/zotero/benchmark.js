/* global Zotero, IOUtils, PROFILE_DATA, SAMPLE_SIZE */
/* exported startup */
function startup() {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		try {
			const result = await measure(SAMPLE_SIZE);
			await IOUtils.writeUTF8(data + "/result", "PASS " + Zotero.version + " " + JSON.stringify(result));
		}
		catch (error) {
			await IOUtils.writeUTF8(data + "/result", "FAIL " + error + "\n" + error.stack);
		}
	});
}

async function waitFor(find, label) {
	for (let i = 0; i < 1500; i++) {
		const value = find();
		if (value) return value;
		await Zotero.Promise.delay(5);
	}
	throw Error(label);
}

async function measure(size) {
	if (!Zotero.getMainWindow()) Zotero.openMainWindow();
	const win = await waitFor(() => Zotero.getMainWindow()?.Zotero_Tabs && Zotero.getMainWindow(), "window");
	const button = await waitFor(() => win.document.getElementById("citation-graph-toolbar"), "toolbar");
	const collections = [];
	for (const name of ["Alpha", "Beta"]) {
		const collection = new Zotero.Collection();
		collection.name = name;
		await collection.saveTx();
		collections.push(collection);
		await Zotero.DB.executeTransaction(async () => {
			const papers = [];
			for (let i = 0; i < size; i++) {
				const item = new Zotero.Item("journalArticle");
				item.setField("title", name + " Sample paper " + i);
				item.setField("date", String(2000 + i % 25));
				item.setField("abstractNote", "Fictional abstract.");
				item.setCollections([collection.id]);
				if (i) item.addRelatedItem(papers[name === "Alpha" ? i - 1 : Math.floor((i - 1) / 2)]);
				await item.save();
				papers.push(item);
			}
		});
	}
	await Zotero.Promise.delay(700);
	win.ZoteroPane.collectionsView.selectCollection(collections[0].id);
	await waitFor(() => win.ZoteroPane.getSelectedCollection()?.id === collections[0].id, "selection");
	await Zotero.Promise.delay(500);
	const results = { size };
	const tabs = Zotero.CitationGraph._tabs;
	let firstPositions;
	for (const action of ["first", "reopen", "switch"]) {
		const start = win.performance.now();
		let last = start, gap = 0;
		function pulse() {
			const now = win.performance.now();
			gap = Math.max(gap, now - last);
			last = now;
		}
		const timer = win.setInterval(pulse, 10);
		if (action === "switch") {
			const select = [...tabs.values()][0].iframe.contentDocument.querySelector("#scopes");
			select.value = "collection:" + collections[1].id;
			select.dispatchEvent(new select.ownerDocument.defaultView.Event("change"));
		}
		else button.click();
		const doc = await waitFor(() => [...tabs.values()][0]?.iframe.contentDocument?.querySelector(".node[transform]")?.ownerDocument, action);
		await waitFor(() => !doc.querySelector("#scopes").inert && doc.querySelector("#scopes").value === "collection:" + collections[Number(action === "switch")].id, "scope " + action);
		const frame = () => new Promise(resolve => win.requestAnimationFrame(() => resolve()));
		await frame();
		await frame();
		const nodes = doc.querySelectorAll(".node.paper[transform]");
		if (nodes.length !== size || doc.querySelectorAll("path.link[d]").length !== size - 1) throw Error("incomplete " + nodes.length);
		nodes[0].dispatchEvent(new doc.defaultView.MouseEvent("click", { bubbles: true }));
		const title = action === "switch" ? "Beta" : "Alpha";
		if (!doc.querySelector(".node.pinned") || !doc.querySelector("#panel .paper-info")?.textContent.includes(title)) throw Error("pin");
		pulse();
		win.clearInterval(timer);
		results[action] = { ms: Math.round(last - start), gap: Math.round(gap) };
		const positions = Array.from(nodes, n => n.getAttribute("transform")).join("|");
		if (action === "reopen" && positions !== firstPositions) throw Error("layout changed");
		if (action === "first") {
			firstPositions = positions;
			win.Zotero_Tabs.close([...tabs.keys()][0]);
			await Zotero.Promise.delay(500);
		}
	}
	return results;
}
