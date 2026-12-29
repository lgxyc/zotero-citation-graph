/* global Zotero */
/* exported checkRealGraph */
async function checkRealGraph({ win, graph: doc, graphTab: tabID, item, other, wait, shot, record, click, type, key }) {
	const tabs = win.Zotero_Tabs;
	if (doc.querySelectorAll(".node.paper[transform]").length !== 2 || doc.querySelectorAll("path.link:not(.shared)[d]").length !== 1)
		throw Error("Expected two papers and one relationship");
	const find = selector => doc.querySelector(selector);
	if (find("svg.timeline")) await click(find("#lay-force"));
	await wait(() => find("#lay-force[aria-pressed=true]") && !find("svg.timeline"), "force layout");
	const titles = [item, other].map(paper => paper.getField("title"));
	const node = title => [...doc.querySelectorAll(".node.paper")].find(el =>
		el.getAttribute("aria-label").split(" · ")[0] === title);
	const [attention, bert] = titles.map(node);
	if (!attention || !bert) throw Error("Unexpected paper labels");
	const width = find("#svg").clientWidth;
	await click(find("#sidebar-toggle"));
	await wait(() => find("#sidebar").hidden && find("#sidebar-toggle[aria-expanded=false]")
		&& find("#svg").clientWidth > width, "collapse sidebar");
	await click(find("#sidebar-toggle"));
	await wait(() => !find("#sidebar").hidden && find("#sidebar-toggle[aria-expanded=true]")
		&& find("#svg").clientWidth === width, "expand sidebar");
	const zoom = () => parseInt(find("#magnification").value, 10);
	const fitted = zoom();
	await click(find("#zoom-in"));
	const enlarged = await wait(() => zoom() > fitted && zoom(), "zoom in");
	await click(find("#zoom-out"));
	await wait(() => zoom() === fitted, "zoom out");
	await click(find("#zoom-out"));
	const reduced = await wait(() => zoom() < fitted && zoom(), "zoom below fit");
	await click(find("#fit"));
	await wait(() => zoom() === fitted, "fit graph to window");
	await click(find("#settings-tab"));
	await wait(() => !find("#settings").hidden && find("#settings-tab[aria-pressed=true]"), "graph settings");
	const arrows = find("#arrows");
	const previous = arrows.checked;
	for (const enabled of [!previous, previous]) {
		await click(arrows);
		await wait(() => arrows.checked === enabled && !!find("path.link[marker-end]") === enabled
			&& find("#paper-key").textContent === (enabled ? "较早 → 较晚" : "关联文献"), "graph arrows " + enabled);
		if (enabled !== previous) await shot("settings");
	}
	await click(find("#graph-tab"));
	await wait(() => !find("#filters").hidden, "show filters");
	await record("graph-controls", { fitted, enlarged, reduced, restored: zoom(), arrowsRestored: arrows.checked });
	const year = find('.distribution button[aria-label^="2017"]');
	const matches = (shown, hidden) => find("#hits").textContent === "命中 1 / 2 篇"
		&& !shown.classList.contains("excluded") && hidden.classList.contains("excluded");
	await click(year);
	await wait(() => year.getAttribute("aria-pressed") === "true" && matches(attention, bert), "2017 filter");
	await shot("year-filter");
	await click(find("#reset-all"));
	await wait(() => !find(".node.excluded") && year.getAttribute("aria-pressed") === "false", "clear year filter");
	await click(find("#search"));
	await type("bert");
	await wait(() => matches(bert, attention) && find("#cursor").textContent === "1 篇", "BERT search");
	await shot("search");
	await key("Escape");
	await wait(() => !find("#search").value && !find(".node.excluded"), "clear search");
	await click(find("#animate"));
	await wait(() => find("svg.playing") && bert.classList.contains("future") && attention.classList.contains("new-year")
		&& find("#year").textContent === "2017 年", "start playback");
	await click(find("#animate"));
	await wait(() => !find("svg.playing, .node.future") && find("#year").textContent === "全部年份", "stop playback");
	await click(attention.querySelector(".hit"));
	await wait(() => attention.classList.contains("pinned") && doc.querySelector("path.link.highlight")
		&& doc.querySelector("#panel h2.title")?.textContent === titles[0]
		&& doc.querySelector("#panel .rel button")?.title === titles[1], "selected paper and related paper");
	await shot("graph");
	await click(find("#lay-time"));
	await wait(() => doc.querySelector(".timeline .lane") && doc.querySelector(".node.pinned")
		&& doc.querySelectorAll(".yearaxis g").length === 2, "focused timeline");
	const positions = titles.map((title, index) => {
		const year = 2017 + index;
		const column = [...doc.querySelectorAll(".yearaxis g")].find(g => g.textContent === String(year));
		const x = node(title).getScreenCTM().e;
		if (!column || Math.abs(column.getScreenCTM().e - x) > 1) throw Error("Wrong year for " + title);
		return { title, year, x };
	});
	if (!(positions[0].x < positions[1].x)) throw Error("Incorrect timeline order");
	await shot("timeline");
	await click(find("#lay-force"));
	await wait(() => !find(".timeline, .lane") && attention.classList.contains("pinned"), "return to force layout");
	await click(find("#reload"));
	await wait(() => !year.isConnected && !find("#scopes").inert && !find("#app").inert
		&& find("#panel h2.title")?.textContent === titles[0] && node(titles[0])?.classList.contains("pinned")
		&& find("path.link.highlight[d]") && find('.distribution button[aria-label^="2017"]'), "refresh preserves selected paper");
	await record("graph", { papers: positions, relationships: 1, selected: titles[0],
		filterYear: 2017, search: "bert", playback: "started and stopped", refresh: "selection retained" });
	const abstract = find("#panel .abstract details[open] > summary");
	if (abstract) await click(abstract);
	await click(find("#panel .rel button"));
	await wait(() => find("#panel h2.title")?.textContent === titles[1] && node(titles[1]).classList.contains("pinned")
		&& find("#panel .rel button")?.title === titles[0], "switch to related paper");
	await shot("related");
	await click(find("#panel [data-select]"));
	await wait(() => tabs.selectedID === "zotero-pane" && win.ZoteroPane.getSelectedItems().length === 1
		&& win.ZoteroPane.getSelectedItems()[0].id === other.id, "locate related paper");
	await shot("located");
	await record("locate", { title: other.getField("title") });
	await click(win.document.getElementById("citation-graph-toolbar"));
	await wait(() => tabs.selectedID === tabID && node(titles[1]).classList.contains("pinned"), "return to the same graph");
	await key("w", Zotero.isMac ? { metaKey: true } : { ctrlKey: true });
	await wait(() => tabs.selectedID === "zotero-pane" && !Zotero.CitationGraph._tabs.has(tabID), "return to library");
}
