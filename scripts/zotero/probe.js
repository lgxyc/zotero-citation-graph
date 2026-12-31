/* global Zotero, runProbe */
/* exported startup */
function startup() {
	runProbe(async data => {
		await checkGraph();
		await checkPreferences();
		await checkNativeNote(data);
		return "Zotero " + Zotero.version + ": item pane, hover preview, note summary writeback, network, timeline, preferences, native note insertion";
	});
}

async function waitFor(find, description) {
	for (let i = 0; i < 200; i++) {
		const value = await find();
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
		if (year === 2024) {
			item.setField("publicationTitle", "Journal of Example Systems");
			if (items.length === 1) item.setField("journalAbbreviation", "JEX");
		}
		if (year === 2025) item.setField("publicationTitle", "IEEE Transactions on Dependable and Secure Computing");
		if (year) item.setField("date", String(year));
		item.setField("abstractNote", "Sample abstract. ".repeat(400));
		if (!items.length) {
			item.setField("title", "Atlas 2022");
			item.setField("abstractNote", "Glacier");
			item.setField("publicationTitle", "IEEE Transactions on Neural Networks and Learning Systems");
			item.setCreators([{ creatorType: "author", firstName: "Robin", lastName: "Vale" }]);
		}
		item.addTag("Demo");
		if (items.length) item.addRelatedItem(items[1] || items[0]);
		await item.saveTx();
		items.push(item);
	}
	const source = new Zotero.Item("note");
	source.libraryID = items[0].libraryID;
	source.parentID = items[0].id;
	source.setNote('<div data-schema-version="9"><p><strong>摘要：</strong>初稿 &#x26; &alpha;</p><p>核对 <a href="https://example.org/data">数据</a></p></div>');
	await source.saveTx();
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
	function checkVenue(item, abbreviation) {
		const labels = [...card.querySelectorAll("small[data-ccf]")].filter(el => el.offsetWidth);
		if (labels.length !== 1 || labels[0].textContent !== (abbreviation === "TNNLS" ? "CCF B" : "CCF A")) {
			throw Error("Incorrect CCF badge for " + abbreviation);
		}
		const venue = card.querySelector("header strong");
		if (venue.textContent !== abbreviation || venue.title !== item.getField("publicationTitle")
			|| venue.scrollWidth > venue.clientWidth) throw Error("Incorrect preview venue for " + abbreviation);
	}
	if (!card.querySelector("h2").textContent.includes("2022") || !card.querySelector(".paper-tags")) throw Error("Wrong preview");
	checkVenue(items[0], "TNNLS");
	entries[0].dispatchEvent(new pane.defaultView.MouseEvent("mouseleave"));
	card.dispatchEvent(new preview.contentWindow.MouseEvent("mousemove", { bubbles: true }));
	await Zotero.Promise.delay(350);
	if (preview.style.visibility !== "visible") throw Error("Preview closed on pointer transfer");
	card.querySelector("summary").click();
	if (card.querySelector("details").open) throw Error("Abstract did not collapse");
	card.querySelector("[data-open-pdf]").click();
	await waitFor(() => card.textContent.includes("暂无 PDF"), "PDF action");
	const originalWidth = preview.style.width;
	const group = card.querySelector("header > span");
	if (!group.title || group.title !== group.textContent) throw Error("Missing preview collection name");
	for (const width of [307, 269, 244]) {
		preview.style.width = width + "px";
		await waitFor(() => card.offsetWidth === width, "preview width " + width);
		checkVenue(items[0], "TNNLS");
	}
	preview.style.width = originalWidth;
	await checkSummary(card, source, items[0]);
	hover(entries[1]);
	await waitFor(() => card.querySelector("h2").textContent.includes("2025"), "changed preview");
	checkVenue(items[3], "TDSC");
	const header = card.querySelector("header");
	const actions = [...header.querySelectorAll("button")];
	const name = header.querySelector("strong").getBoundingClientRect();
	const pdf = actions[0].getBoundingClientRect();
	if (!name.width || name.right > pdf.left || Math.abs(name.y + name.height / 2 - pdf.y - pdf.height / 2) > 1
		|| header.scrollWidth > header.clientWidth || actions.some(action =>
		Math.abs(action.offsetTop - actions[0].offsetTop) > 2)) throw Error("Preview header overflow");
	card.querySelector(".dismiss").click();
	await waitFor(() => preview.style.visibility === "hidden", "preview dismissal");
	button.click();
	const doc = await waitFor(() => {
		const current = [...plugin._tabs.values()][0]?.iframe.contentDocument;
		return current?.querySelector(".node.pinned") && current.querySelector(".link.highlight") && current;
	}, "focused network");
	for (const [title, expected, rank] of [["Atlas 2022", "TNNLS · 2022", "B"], ["Sample 2025", "TDSC · 2025", "A"]]) {
		const label = doc.querySelector(`.node[aria-label^="${title}"] text.t`);
		const metadata = label?.querySelector("tspan[x]") || label?.firstChild;
		if (metadata?.textContent !== expected || label.querySelector("[data-ccf]")?.textContent !== "CCF " + rank) {
			throw Error("Incorrect graph venue for " + title);
		}
	}
	if (doc.querySelector("#panel .abstract summary")?.textContent !== "原文摘要"
		|| doc.querySelector("#panel .paper-tags li")?.textContent !== "Demo") throw Error("Missing paper details");
	const section = doc.querySelector("#panel .abstract details");
	for (const open of [false, true]) {
		section.open = open;
		const heading = doc.defaultView.getComputedStyle(section.querySelector("summary"));
		const style = doc.defaultView.getComputedStyle(section);
		if (style.borderTopWidth !== "0px" || parseFloat(style.marginTop) < 10 || heading.borderTopWidth !== "0px"
			|| heading.marginTop !== "0px") throw Error("Unexpected abstract divider or spacing");
	}
	const info = doc.querySelector("#panel .paper-info");
	const scroll = doc.querySelector("#panel .paper-body");
	checkRelations(scroll);
	const labels = [...info.querySelectorAll("header button")].map(button => button.textContent.trim());
	const y = info.querySelector(".paper-tags").getBoundingClientRect().top;
	scroll.scrollTop = scroll.scrollHeight;
	if (labels.join() !== "PDF,定位,Codex,×" || !scroll.scrollTop || y !== info.querySelector(".paper-tags").getBoundingClientRect().top) {
		throw Error("Paper layout: " + labels.join());
	}
	doc.getElementById("lay-time").click();
	await waitFor(() => doc.querySelector(".timeline .lane") && doc.querySelector(".node.pinned"), "focused timeline");
	const outlets = [...doc.querySelectorAll("#facets details")].find(el => el.querySelector("summary").textContent === "期刊与会议");
	outlets.open = true;
	const option = await waitFor(() => [...outlets.querySelectorAll("label")].find(el =>
		el.querySelector("input")?.nextSibling?.textContent === "TDSC" && el.querySelector("small[data-ccf]")?.textContent === "CCF A"), "venue filter");
	const aliases = [...outlets.querySelectorAll("label")].find(el => el.title === "Journal of Example Systems");
	if (aliases?.textContent !== "JES / JEX") throw Error("Missing venue abbreviation");
	aliases.querySelector("input").click();
	if (doc.getElementById("hits").textContent !== "命中 2 / 5 篇") throw Error("Incorrect venue group");
	doc.querySelector(".facet-chips button").click();
	if (option.title !== items[3].getField("publicationTitle")) throw Error("Missing filter venue name");
	option.querySelector("input").click();
	if (doc.getElementById("hits").textContent !== "命中 1 / 5 篇"
		|| !doc.querySelector(".facet-chips button").textContent.endsWith("TDSC")) throw Error("Incorrect venue filter");
	doc.querySelector(".facet-chips button").click();
	outlets.open = false;
	const search = doc.getElementById("search");
	if (search.placeholder !== "搜索标题、摘要、作者或刊会" || doc.getElementById("facets").textContent.includes("标题与摘要关键词")) throw Error("Search controls");
	function checkInput(input, value, count) {
		input.value = value;
		input.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
		const result = doc.getElementById("hits").textContent;
		if (result !== "命中 " + count + " / 5 篇") throw Error(value + " returned " + result);
	}
	for (const term of ["Atlas", "Glacier", "Vale", "TDSC", "TNNLS", "Neural Networks"]) checkInput(search, term, 1);
	const min = doc.querySelector(".facet-years input");
	checkInput(min, "2024", 0);
	checkInput(search, "", 3);
	doc.getElementById("reset-all").click();
	if (min.value || doc.getElementById("hits").textContent !== "命中 5 / 5 篇") throw Error("Reset filters");
	checkInput(search, "Atlas", 1);
	search.dispatchEvent(new doc.defaultView.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
	if (doc.getElementById("cursor").textContent !== "1 / 1"
		|| !doc.querySelector("#panel h2").textContent.includes("Atlas")) throw Error("Keyboard result navigation");
	const panel = doc.getElementById("panel");
	panel.querySelector("[data-note-summary]").dispatchEvent(new doc.defaultView.MouseEvent("dblclick", { bubbles: true }));
	const draft = panel.querySelector("textarea");
	draft.value = "保留草稿";
	source.setNote(source.getNote().replace("修订", "外部编辑"));
	await source.saveTx({ skipSelect: true });
	panel.querySelector("[data-save-summary]").click();
	await waitFor(() => panel.querySelector("[role=alert]")?.textContent, "conflict warning");
	if (draft.value !== "保留草稿" || !draft.isConnected || !source.getNote().includes("外部编辑")) {
		throw Error("Concurrent edit overwritten or draft lost");
	}
	panel.querySelector("[data-cancel-summary]").click();
	await checkPaneHeight(win, plugin, items[3]);
}

async function checkPaneHeight(win, plugin, item) {
	await win.Zotero_Tabs.select("zotero-pane");
	const pane = win.ZoteroPane;
	await pane.selectItem(item.id);
	const find = selector => [...win.document.querySelectorAll(selector)].find(el => el.dataset.pane === plugin._paneID);
	const nav = await waitFor(() => find("#zotero-view-item-sidenav .btn[data-pane]"), "pane navigation");
	nav.dispatchEvent(new win.MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
	const section = await waitFor(() => find("#zotero-item-details item-pane-custom-section"), "registered section");
	const frame = await waitFor(() => section.querySelector("browser.citation-graph-ego"), "related papers");
	const viewport = section.parentElement;
	const fitted = count => {
		const app = frame.contentDocument?.querySelector(".ego");
		if (!app?.querySelector("#open") || app.querySelectorAll(".entry").length !== count) return false;
		const area = viewport.getBoundingClientRect();
		const box = section.getBoundingClientRect();
		return box.top >= area.top - 1 && Math.abs(area.bottom - box.bottom) < 2
			&& Math.abs(frame.clientHeight - app.clientHeight) <= 1 && app;
	};
	const short = await waitFor(() => fitted(1), "short list without trailing space");
	if (short.querySelectorAll("section").length !== 1 || short.querySelector(".rel-empty")) throw Error("Empty groups");

	const details = win.document.getElementById("zotero-item-details");
	details.pinnedPane = plugin._paneID;
	const empty = new Zotero.Item("journalArticle");
	empty.setField("title", "No connections");
	await empty.saveTx({ skipSelect: true });
	const many = new Zotero.Item("journalArticle");
	many.setField("title", "Long list");
	for (let i = 0; i < 40; i++) {
		const ref = new Zotero.Item("journalArticle");
		ref.setField("title", "Reference " + i);
		await ref.saveTx({ skipSelect: true });
		many.addRelatedItem(ref);
	}
	await many.saveTx({ skipSelect: true });
	await pane.selectItem(many.id);
	const list = await waitFor(() => fitted(40), "long list within the sidebar");
	list.scrollTop = list.scrollHeight;
	const last = [...list.querySelectorAll(".entry")].at(-1);
	if (!list.scrollTop || last.getBoundingClientRect().bottom > frame.clientHeight + 1) throw Error("Last entry clipped");
	await pane.selectItem(empty.id);
	const blank = await waitFor(() => fitted(0), "empty list after long list");
	if (blank.querySelectorAll(".rel-empty").length !== 1 || blank.querySelector("section")
		|| frame.clientHeight > blank.clientHeight + 2 || details.pinnedPane !== plugin._paneID) throw Error("Empty pane or pin");
	viewport.scrollTop = viewport.scrollHeight;
	await waitFor(() => fitted(0), "no blank screen after scrolling to the end");
	details.pinnedPane = null;
}

async function checkSummary(card, source, parent) {
	const stored = () => Zotero.DB.valueQueryAsync("SELECT note FROM itemNotes WHERE itemID=?", [source.id]);
	const before = await stored();
	const edit = () => {
		const text = card.querySelector("[data-note-summary]");
		text.dispatchEvent(new card.ownerDocument.defaultView.MouseEvent("dblclick", { bubbles: true }));
		return card.querySelector("textarea");
	};
	const editor = edit();
	if (editor.value !== "初稿 & α") throw Error("Wrong note in editor");
	editor.value = "修订 <A> & B";
	card.querySelector("[data-save-summary]").click();
	await waitFor(() => !card.querySelector("textarea") || card.querySelector("[role=alert]")?.textContent, "save note");
	if (card.querySelector("textarea")) throw Error(card.querySelector("[role=alert]").textContent);
	const expected = before.replace("初稿 &#x26; &alpha;", "修订 &lt;A&gt; &amp; B");
	if (await stored() !== expected || parent.getNotes().length !== 1 || parent.getField("abstractNote") !== "Glacier") {
		throw Error("Expected only the original summary text to change");
	}
	const again = edit();
	if (again.value !== "修订 <A> & B") throw Error("Stale summary");
	again.value = "已取消";
	card.querySelector("[data-cancel-summary]").click();
	if (card.querySelector("textarea") || await stored() !== expected) throw Error("Cancel changed the note");
}

function checkRelations(root) {
	const groups = [...root.querySelectorAll("section[data-relation]")].map(section =>
		[section.querySelector("h3").textContent, section.querySelectorAll("button[data-id]").length]);
	if (JSON.stringify(groups) !== JSON.stringify([["参考文献", 1], ["引用本文", 1], ["其他", 2]])) throw Error(JSON.stringify(groups));
}

async function checkPreferences() {
	const plugin = Zotero.CitationGraph;
	const win = Zotero.Utilities.Internal.openPreferences(plugin._prefPaneID);
	const list = await waitFor(() => win.document.querySelector("#cg-rules fieldset")?.parentNode, "reading editor");
	const action = label => [...win.document.querySelectorAll("#cg-actions button")].find(b => b.textContent === label).click();
	const edit = (input, value) => {
		input.value = value;
		input.dispatchEvent(new win.Event(input.localName === "select" ? "change" : "input", { bubbles: true }));
	};
	if (!list.getBoundingClientRect().width) throw Error("Hidden reading editor");
	action("新增状态");
	const box = () => list.lastElementChild;
	edit(box().querySelector("input"), "Discussion");
	if (!box().querySelector("legend").textContent.includes("Discussion")) throw Error("Missing live preview");
	edit(box().querySelector("select option[value=field]").parentNode, "field");
	if (box().querySelector("option[value=title]").parentNode.value !== "title") throw Error("Missing title choice");
	edit(box().querySelector("option[value=contains]").parentNode, "contains");
	edit(box().lastElementChild.querySelector("input"), "Sample");
	action("保存阅读设置");
	const state = plugin.readingConfig().states.at(-1);
	if (state.name !== "Discussion" || state.conditions[0].field !== "title"
		|| state.conditions[0].operator !== "contains" || state.conditions[0].value !== "Sample") throw Error("Reading rule not saved " + win.document.getElementById("cg-feedback").textContent);
	action("恢复初始配置");
	if (list.querySelectorAll("fieldset").length !== 3 || plugin.readingConfig().states.at(-1).name !== "Discussion") {
		throw Error("Reset should only change the draft");
	}
	win.close();
}

// Offline integration probe. Fixture setup and button clicks are synthetic.
async function checkNativeNote(data) {
	const win = Zotero.getMainWindow();
	const item = new Zotero.Item("journalArticle");
	item.setField("title", "Winter field station");
	await item.saveTx();
	const pdf = await Zotero.Attachments.importFromFile({ file: data + "/../sample.pdf", parentItemID: item.id });
	const note = new Zotero.Item("note");
	note.libraryID = pdf.libraryID;
	note.parentID = item.id;
	note.setNote('<div data-schema-version="9"><p><strong>Original field notes</strong></p></div>');
	await note.saveTx();
	const reader = await Zotero.Reader.open(pdf.id);
	const doc = await waitFor(() => reader._iframeWindow?.document.querySelector(".citation-graph-bilingual")?.ownerDocument, "reader toolbar");
	const pane = win.ZoteroContextPane;
	pane.collapsed = false;
	pane.context.mode = "notes";
	const context = await waitFor(() => pane.context._getCurrentNotesContext(), "reader notes");
	context._setPinnedNote(note);
	const instance = await waitFor(() => pane.activeEditor?.getCurrentInstance(), "native note editor");
	await instance._initPromise;
	const buttons = [];
	Zotero.CitationGraph.renderSelectionPopup({ reader, doc, append: button => buttons.push(button),
		params: { annotation: { text: "baseline", position: { pageIndex: 0 } } } });
	buttons.find(button => button.textContent === "翻译选区").click();
	const popup = doc.querySelector(".cg-selection-translation");
	if (!popup?.textContent.includes("本地科研词典")) throw Error("Expected local definition");
	const add = [...popup.querySelectorAll("button")].find(button => button.textContent === "加入笔记");
	if (!add || add.hidden) throw Error("Missing note action");
	add.click();
	const html = await waitFor(async () => {
		const status = popup.querySelector("small").textContent;
		if (!add.disabled && status !== "本地科研词典") throw Error(status);
		const value = await Zotero.DB.valueQueryAsync("SELECT note FROM itemNotes WHERE itemID=?", [note.id]);
		return value.includes("基线") && value;
	}, "native editor autosave");
	if (item.getNotes().length !== 1 || !html.includes("Original field notes") || !html.includes("baseline")
		|| !html.includes("基线") || !html.includes("zotero://open-pdf/library/items/" + pdf.key + "?page=1"))
		throw Error("Native note mismatch: " + html + " / " + popup.querySelector("small").textContent);
}
