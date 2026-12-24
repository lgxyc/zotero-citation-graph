/* global Zotero, IOUtils, PROFILE_DATA */
/* exported startup */
function startup() {
	Zotero.initializationPromise.then(async () => {
		const data = PROFILE_DATA;
		if (Zotero.DataDirectory.dir !== data) return;
		const report = text => IOUtils.writeUTF8(data + "/result", text);
		try {
			await checkGraph();
			await report("PASS Zotero " + Zotero.version + ": item pane, hover preview, network, timeline");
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
	for (const year of [2022, 2024, 2024, 2025, null]) {
		const item = new Zotero.Item("journalArticle");
		item.libraryID = Zotero.Libraries.userLibraryID;
		item.setField("title", "Sample " + year);
		if (year === 2025) item.setField("publicationTitle", "International Symposium on Fictional Distributed Data Systems");
		if (year) item.setField("date", String(year));
		item.setField("abstractNote", "Sample abstract. ".repeat(400));
		if (!items.length) {
			item.setField("title", "Atlas 2022");
			item.setField("abstractNote", "Glacier");
			item.setField("publicationTitle", "Fictional Quarterly");
			item.setCreators([{ creatorType: "author", firstName: "Robin", lastName: "Vale" }]);
		}
		item.addTag("Demo");
		if (items.length) item.addRelatedItem(items[1] || items[0]);
		await item.saveTx();
		items.push(item);
	}
	const body = win.document.createXULElement("vbox");
	win.document.documentElement.appendChild(body);
	await plugin.renderEgo(body, items[1]);
	const button = await waitFor(() => body.querySelector("browser")?.contentDocument?.querySelector("#open"), "item pane");
	const pane = button.ownerDocument;
	checkRelations(pane);
	if (pane.querySelectorAll(".entry").length !== 4) throw Error("Unexpected item pane entries");
	const heading = pane.querySelector("header h3").getBoundingClientRect();
	const open = button.getBoundingClientRect();
	if (heading.right > open.left || Math.abs(heading.y + heading.height / 2 - open.y - open.height / 2) > 1) {
		throw Error("Item pane heading alignment");
	}
	const entries = pane.querySelectorAll(".entry");
	if (pane.querySelector(".entry[title]")) throw Error("Duplicate native tooltip");
	const hover = entry => entry.dispatchEvent(new pane.defaultView.MouseEvent("mouseenter"));
	hover(entries[0]);
	const preview = await waitFor(() => win.document.querySelector(".citation-graph-preview"), "preview browser");
	const card = await waitFor(() => preview.style.visibility === "visible" && preview.contentDocument.querySelector("#paper-preview"), "floating preview");
	if (!card.querySelector("h2").textContent.includes("2022") || !card.querySelector(".paper-tags")) throw Error("Wrong preview");
	entries[0].dispatchEvent(new pane.defaultView.MouseEvent("mouseleave"));
	card.dispatchEvent(new preview.contentWindow.MouseEvent("mousemove", { bubbles: true }));
	await Zotero.Promise.delay(350);
	if (preview.style.visibility !== "visible") throw Error("Preview closed on pointer transfer");
	card.querySelector("summary").click();
	if (card.querySelector("details").open) throw Error("Abstract did not collapse");
	card.querySelector("[data-open-pdf]").click();
	await waitFor(() => card.textContent.includes("暂无 PDF"), "PDF action");
	hover(entries[1]);
	await waitFor(() => card.querySelector("h2").textContent.includes("2025"), "changed preview");
	const header = card.querySelector("header");
	const actions = [...header.querySelectorAll("button")];
	if (header.querySelector("strong").textContent !== items[3].getField("publicationTitle")
		|| header.querySelector("strong").getBoundingClientRect().bottom > actions[0].getBoundingClientRect().top
		|| header.scrollWidth > header.clientWidth || actions.some(action =>
		Math.abs(action.offsetTop - actions[0].offsetTop) > 2)) throw Error("Preview header overflow");
	card.querySelector(".dismiss").click();
	await waitFor(() => preview.style.visibility === "hidden", "preview dismissal");
	button.click();
	const doc = await waitFor(() => [...plugin._tabs.values()][0]?.iframe.contentDocument, "graph tab");
	await waitFor(() => doc.querySelector(".node.pinned") && doc.querySelector(".link.highlight"), "focused network");
	if (doc.querySelector("#panel .abstract summary")?.textContent !== "原文摘要"
		|| doc.querySelector("#panel .paper-tags li")?.textContent !== "Demo") throw Error("Missing paper details");
	const section = doc.querySelector("#panel .abstract details");
	for (const open of [false, true]) {
		section.open = open;
		const heading = doc.defaultView.getComputedStyle(section.querySelector("summary"));
		if (doc.defaultView.getComputedStyle(section).borderTopWidth !== "1px" || heading.borderTopWidth !== "0px" || heading.marginTop !== "0px") throw Error("Duplicate abstract divider");
	}
	const info = doc.querySelector("#panel .paper-info");
	const scroll = doc.querySelector("#panel .paper-body");
	checkRelations(scroll);
	const labels = [...info.querySelectorAll("header button")].map(button => button.textContent.trim());
	const y = info.querySelector(".paper-tags").getBoundingClientRect().top;
	scroll.scrollTop = scroll.scrollHeight;
	if (labels.join() !== "PDF,定位,×" || !scroll.scrollTop || y !== info.querySelector(".paper-tags").getBoundingClientRect().top) throw Error("Paper layout");
	doc.getElementById("lay-time").click();
	await waitFor(() => doc.querySelector(".timeline .lane") && doc.querySelector(".node.pinned"), "focused timeline");
	const search = doc.getElementById("search");
	if (search.placeholder !== "搜索标题、摘要、作者或刊会" || doc.getElementById("facets").textContent.includes("标题与摘要关键词")) throw Error("Search controls");
	function checkInput(input, value, count) {
		input.value = value;
		input.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
		const result = doc.getElementById("hits").textContent;
		if (result !== "命中 " + count + " / 5 篇") throw Error(value + " returned " + result);
	}
	for (const term of ["Atlas", "Glacier", "Vale", "Quarterly"]) checkInput(search, term, 1);
	const min = doc.querySelector(".facet-years input");
	checkInput(min, "2024", 0);
	checkInput(search, "", 3);
	doc.getElementById("reset-all").click();
	if (min.value || doc.getElementById("hits").textContent !== "命中 5 / 5 篇") throw Error("Reset filters");
}

function checkRelations(root) {
	const groups = [...root.querySelectorAll("section[data-relation]")].map(section =>
		[section.querySelector("h3").textContent, section.querySelectorAll("button[data-id]").length]);
	if (JSON.stringify(groups) !== JSON.stringify([["参考文献", 1], ["引用本文", 1], ["其他", 2]])) throw Error(JSON.stringify(groups));
}
