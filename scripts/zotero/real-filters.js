/* global Zotero */
/* exported checkRealFilters */
async function checkRealFilters({ win, graph, graphTab, item, other, companion, drag, wait, click, type, key, shot, record }) {
	const find = selector => graph.querySelector(selector);
	const papers = [item, other, companion];
	const nodes = papers.map(paper => [...graph.querySelectorAll(".node.paper")].find(node =>
		node.getAttribute("aria-label").startsWith(paper.getField("title"))));
	const [attention, bert, tensor] = nodes;
	if (!attention || !bert || !tensor) throw Error("Missing graph papers");
	async function expectHits(...expected) {
		await wait(() => find("#hits").textContent === "命中 " + expected.length + " / 3 篇"
			&& nodes.every(node => node.classList.contains("excluded") !== expected.includes(node)), "matching nodes " + expected.length);
	}
	await expectHits(...nodes);
	const canvas = find("#svg");
	await shot("before-pan");
	const rect = canvas.getBoundingClientRect();
	const hit = (fx, fy) => graph.elementFromPoint(rect.left + rect.width * fx, rect.top + rect.height * fy);
	if (hit(.15, .2) !== canvas) throw Error("Graph background obscured");
	const original = nodes.map(node => node.getScreenCTM().e);
	await drag(canvas, 72, 40, .15, .2);
	await record("pan", { original, delta: nodes.map((node, i) => node.getScreenCTM().e - original[i]) });
	await wait(() => nodes.every((node, i) => Math.abs(node.getScreenCTM().e - original[i] - 72) < 2), "pan graph");
	await click(find("#fit"));
	await wait(() => nodes.every((node, i) => Math.abs(node.getScreenCTM().e - original[i]) < 2), "restore view");
	await click(find("#lay-time"));
	await wait(() => find(".timeline .lane"), "timeline before dragging");
	const before = attention.getScreenCTM().f;
	const edge = find(".link:not(.shared)").getAttribute("d");
	await drag(attention.querySelector(".hit"), 0, 64);
	await wait(() => Math.abs(attention.getScreenCTM().f - before - 64) < 2
		&& find(".link:not(.shared)").getAttribute("d") !== edge && !find(".node.pinned"), "drag paper and redraw link");
	await shot("drag");
	await record("drag", { pan: 72, nodeDeltaY: attention.getScreenCTM().f - before });
	await click(find("#lay-force"));
	await wait(() => !find(".timeline"), "force layout");

	const [min, max] = graph.querySelectorAll(".facet-years input");
	await click(min);
	await type("2018");
	await expectHits(bert, tensor);
	await click(max);
	await type("2017");
	await expectHits();
	await click(find(".facet-chips button"));
	await expectHits(...nodes);
	if (min.value || max.value) throw Error("Year range still active");

	const results = {};
	async function facet(name, value, included) {
		const summary = [...graph.querySelectorAll("#facets summary")].find(el => el.textContent === name);
		if (!summary) throw Error("Missing " + name);
		const section = summary.parentElement;
		if (!section.open) await click(summary);
		if (name === "作者") {
			await click(section.querySelector("input[type=search]"));
			await type("devlin");
			await wait(() => section.querySelectorAll(".facet-options label").length === 1, "search author");
		}
		const row = await wait(() => [...section.querySelectorAll(".facet-options > div")].find(el =>
			el.querySelector("label").textContent.includes(value)), "filter " + name + " " + value);
		const label = row.querySelector("label").textContent;
		await click(row.querySelector("input"));
		await expectHits(...included);
		if (row.dataset.mode !== "include" || !find(".facet-chips button[data-mode=include]")) throw Error("Missing include chip for " + label);
		if (name === "作者") {
			await click(max);
			await type("2017");
			await expectHits();
			await shot("intersection");
			await click(find(".facet-chips button"));
			await expectHits(bert);
		}
		if (name === "标签") {
			const second = [...section.querySelectorAll("label")].find(el => el.textContent === "Pre-training");
			await click(second.querySelector("input"));
			await expectHits(attention, bert);
			await shot("union");
			await click(second.querySelector("input"));
			await expectHits(attention);
		}
		await click(row.querySelector("button"));
		await expectHits(...nodes.filter(node => !included.includes(node)));
		if (row.dataset.mode !== "exclude" || !find(".facet-chips button[data-mode=exclude]")) throw Error("Missing exclude chip for " + label);
		if (name === "标签") await shot("exclude");
		await click(find(".facet-chips button"));
		await expectHits(...nodes);
		await click(summary);
		results[name] = { label, include: included.length, exclude: nodes.length - included.length };
	}
	await facet("阅读状态", "未读", nodes);
	await facet("期刊与会议", "ARXIV", nodes);
	await facet("作者", "Devlin", [bert]);
	await facet("文献类型", "期刊论文", nodes);
	await facet("标签", "Self-attention", [attention]);
	await record("facets", results);

	const shared = find("#shared");
	await click(shared.closest("details").querySelector("summary"));
	const authors = () => graph.querySelectorAll(".node.author");
	const links = () => graph.querySelectorAll(".link.shared[d]");
	const vaswani = () => find('.node.author[aria-label="Ashish Vaswani"]');
	await wait(() => shared.checked && vaswani() && links().length === 2 * authors().length, "shared authors and links");
	await click(shared);
	await wait(() => !shared.checked && !authors().length && !links().length, "hide shared authors");
	await click(shared);
	await wait(() => shared.checked && vaswani() && links().length === 2 * authors().length, "show shared authors");
	await click(vaswani().querySelector(".hit"));
	await expectHits(attention, tensor);
	const clear = find("#clear-author");
	if (clear.hidden || !clear.textContent.includes("Ashish Vaswani")) throw Error("Missing author filter");
	await shot("authors");
	await click(clear);
	await expectHits(...nodes);
	await click(shared);
	await key("Tab");
	const select = find("#author-filter");
	if (graph.activeElement !== select) throw Error("Cannot focus author selector");
	await type("jakob");
	await expectHits(attention, tensor);
	if (!clear.textContent.includes("Jakob Uszkoreit")) throw Error("Wrong shared author");
	await click(clear);
	await expectHits(...nodes);
	await click(shared);
	await wait(() => vaswani() && links().length === 2 * authors().length, "restore shared authors");
	await record("shared-authors", { authors: authors().length, links: links().length, selected: ["Ashish Vaswani", "Jakob Uszkoreit"], papers: [item, companion].map(paper => paper.getField("title")) });
	await key("w", { metaKey: true });
	await wait(() => win.Zotero_Tabs.selectedID === "zotero-pane" && !Zotero.CitationGraph._tabs.has(graphTab), "close filters graph");
}
