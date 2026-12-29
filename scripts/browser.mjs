import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
	page.setDefaultTimeout(8000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(new URL("../content/graph.html?dev#ego", import.meta.url).href);
	assert.deepEqual(await page.locator(".ego section").evaluateAll(groups => groups.map(group =>
		[group.querySelector("h3").textContent, ...Array.from(group.querySelectorAll(".entry"), b => b.dataset.id)]
	)), [["参考文献", "12", "1"], ["引用本文", "4", "10"], ["其他", "3"]]);
	assert.equal(await page.locator(".ego .entry").count(), 5);
	const itemColors = await relationColors(".ego .entry span", "::before");
	await page.setViewportSize({ width: 260, height: 540 });
	const heading = await page.locator(".ego header h3").boundingBox();
	const open = await page.locator("#open").boundingBox();
	assert.ok(heading.x + heading.width < open.x && open.y < 10);
	assert.ok(Math.abs(heading.y + heading.height / 2 - open.y - open.height / 2) < 1);
	await page.setViewportSize({ width: 1360, height: 900 });
	await page.locator(".entry").filter({ hasText: "Atlas" }).waitFor();
	const entry = page.locator(".entry");
	const preview = page.locator("#paper-preview");
	assert.equal(await page.locator(".entry[title]").count(), 0);
	await entry.nth(1).hover({ position: { x: 12, y: 10 } });
	await preview.waitFor({ timeout: 1000 });
	assert.match(await preview.locator("h2").innerText(), /Atlas/);
	assert.deepEqual(await preview.locator(".reading-marks > *").allTextContents(), ["✓ 已读"]);
	await preview.hover();
	await page.waitForTimeout(300);
	await preview.locator("summary").first().click();
	assert.equal(await preview.locator("details").first().evaluate(el => el.open), false);
	const previewSummary = preview.locator("[data-note-summary]");
	await previewSummary.dblclick();
	const draft = preview.getByRole("textbox", { name: "笔记摘要" });
	const previous = await draft.inputValue();
	assert.ok(await preview.locator("[data-select]").evaluate(button => button.inert));
	await draft.fill("未保存");
	await entry.last().hover({ position: { x: 12, y: 10 } });
	await page.waitForTimeout(400);
	assert.equal(await draft.inputValue(), "未保存");
	assert.ok(await draft.isVisible());
	await draft.press("Escape");
	assert.equal(await previewSummary.innerText(), previous);
	assert.equal(await preview.locator("[data-select]").evaluate(button => button.inert), false);
	await preview.locator("[data-open-pdf]").click();
	await preview.getByText("暂无 PDF").waitFor();
	await entry.nth(2).hover({ position: { x: 12, y: 10 } });
	await entry.last().hover({ position: { x: 12, y: 10 } });
	await preview.locator("h2").filter({ hasText: "Orbit" }).waitFor();
	await preview.locator(".dismiss").click();
	await preview.waitFor({ state: "hidden" });
	for (const [venue, abbreviation, group] of [
		["IEEE Transactions on Information Forensics and Security", "TIFS"],
		["IEEE Transactions on Neural Networks and Learning Systems", "TNNLS"],
		["IEEE Transactions on Dependable and Secure Computing", "TDSC"],
		["Neural Information Processing Systems (NeurIPS)", "NeurIPS"],
		["IEEE INFOCOM", "INFOCOM"],
		["ASIACRYPT", "ASIACRYPT"],
		["ASIACRYPT", "ASIACRYPT", "未归入文件夹"],
		["International Symposium on Fictional Distributed Data Systems", "ISFDDS"],
		["示例文献管理与知识组织研究学报", null]
	]) {
		await preview.evaluate((card, { venue, group }) => {
			globalThis.CitationGraphPage.renderPreview(card, {
				title: group ? "Example" : "01-003-Example", venue, group, year: 2022, authors: [], abstract: "Example"
			}, { openPDF: async () => false }, () => { card.hidden = true; });
		}, { venue, group });
		const name = preview.locator("header strong");
		if (abbreviation) assert.equal(await name.textContent(), abbreviation);
		assert.deepEqual(await preview.locator("header button").allInnerTexts(), ["PDF", "定位", "×"]);
		for (const missing of [false, true]) {
			if (missing) {
				await preview.locator("[data-open-pdf]").click();
				await preview.getByText("暂无 PDF").waitFor();
			}
			const clippedAt = await preview.evaluate((card, { abbreviation, group }) => {
				const header = card.querySelector("header");
				const name = header.querySelector("strong");
				const year = header.querySelector("time");
				const id = header.querySelector(":scope > span");
				const buttons = header.querySelectorAll("button");
				const rank = { TIFS: "A", TNNLS: "B", TDSC: "A", NeurIPS: "A", INFOCOM: "A", ASIACRYPT: "B" }[abbreviation];
				const badges = [...card.querySelectorAll("small[data-ccf]")];
				if (year.textContent !== "2022" || id.textContent !== (group || "01-003")) throw Error("Missing preview metadata");
				if (group && id.title !== group) throw Error("Missing full collection name");
				for (let width = 398; width >= 244; width--) {
					card.style.width = width + "px";
					const visible = badges.filter(badge => badge.offsetWidth);
					if (visible.length !== (rank ? 1 : 0) || (rank && visible[0].textContent !== "CCF " + rank)) {
						throw Error(`Unexpected CCF badge for ${abbreviation} at ${width}px`);
					}
					const row = id.getBoundingClientRect();
					const center = row.top + row.height / 2;
					if (header.scrollWidth > header.clientWidth || name.clientHeight > id.clientHeight + 1
						|| (abbreviation && name.scrollWidth > name.clientWidth)
						|| (!group && id.scrollWidth > id.clientWidth)
						|| [year, ...buttons].some(el => el.scrollWidth > el.clientWidth)) return width;
					for (const el of header.children) {
						if (el.hasAttribute("data-ccf") && !el.offsetWidth) continue;
						const rect = el.getBoundingClientRect();
						if (!rect.width || !el.contains(header.ownerDocument.elementFromPoint(rect.left + rect.width / 2, center))) return width;
					}
				}
				return null;
			}, { abbreviation, group });
			assert.equal(clippedAt, null, `Preview header at ${clippedAt}px for ${venue} (${missing ? "暂无 PDF" : "PDF"})`);
		}
		await name.hover();
		assert.equal(await name.getAttribute("title"), venue);
		await preview.locator(".dismiss").click();
	}
	await preview.evaluate(card => {
		globalThis.CitationGraphPage.renderPreview(card, {
			title: "Example", authors: [], noteSummary: "此前的内容", summarySource: "source"
		}, {
			setPreviewEditing() {},
			async saveNoteSummary() { throw Error("来源笔记已更改"); }
		}, () => { card.hidden = true; });
	});
	await previewSummary.dblclick();
	await draft.fill("保留我的输入");
	await preview.locator("[data-save-summary]").click();
	assert.equal(await preview.getByRole("alert").innerText(), "来源笔记已更改");
	assert.equal(await draft.inputValue(), "保留我的输入");
	await preview.locator("[data-cancel-summary]").click();
	assert.equal(await previewSummary.innerText(), "此前的内容");
	await preview.locator(".dismiss").click();
	await page.getByRole("button", { name: "完整图谱" }).click();

	const atlas = page.locator(".node").filter({ hasText: "Atlas" }).locator(".hit");
	assert.deepEqual(await page.locator("#options details, #tools").evaluateAll(groups => groups.filter(group => {
		const style = group.ownerDocument.defaultView.getComputedStyle(group);
		return style.borderTopWidth !== "0px" || style.borderBottomWidth !== "0px";
	}).map(group => group.id || group.querySelector("summary").textContent)), []);
	await atlas.waitFor();
	assert.match(await page.locator("#sub").innerText(), /12 篇文献/);
	await checkWorkspace();
	const category = page.locator("#legend button").first();
	await category.click();
	assert.equal(await page.locator("#hits").innerText(), "命中 8 / 12 篇");
	await category.click();
	assert.equal(await page.locator("#hits").innerText(), "命中 12 / 12 篇");
	await page.emulateMedia({ reducedMotion: "reduce" });
	const scale = () => page.locator("#magnification").evaluate(node => parseInt(node.value));
	const fitted = await scale();
	await page.locator("#zoom-in").click();
	assert.ok(await scale() > fitted);
	for (let i = 0; i < 4; i++) await page.locator("#zoom-out").click();
	assert.ok(await scale() < 70);
	const meta = atlas.locator("..").locator("text.t > tspan").first();
	assert.ok(await meta.isHidden());
	await page.locator("#search").fill("Atlas");
	assert.ok(await meta.isVisible());
	assert.ok((await meta.boundingBox()).height >= 10);
	await page.locator("#search").press("Escape");
	await page.locator("#fit").click();
	assert.equal(await scale(), fitted);
	assert.ok(await meta.isVisible());
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await atlas.hover();
	const card = page.locator("#paper-preview");
	await card.waitFor();
	assert.equal(await card.locator(".paper-tags li").innerText(), "图表示学习");
	let abstract = await card.locator("#preview-abstract").innerText();
	assert.ok(abstract.includes("需要人工核对的案例。"));
	await checkCardPath();
	await atlas.hover();
	await card.locator("[data-note-summary]").dblclick();
	const cardDraft = card.getByRole("textbox", { name: "笔记摘要" });
	await cardDraft.fill("保留 <标签> & 引号");
	await page.mouse.move(2, 2);
	await page.waitForTimeout(350);
	await card.locator("[data-save-summary]").click();
	await cardDraft.waitFor({ state: "hidden" });
	assert.equal(await card.locator("[data-note-summary]").textContent(), "保留 <标签> & 引号");
	await card.locator(".dismiss").click();
	await atlas.click();
	const panel = page.locator("#panel");
	await panel.waitFor();
	assert.equal(await panel.locator(".abstract").innerText(), abstract.replace(previous, "保留 <标签> & 引号"));
	const sections = panel.locator(".abstract details");
	assert.equal(await sections.count(), 2);
	assert.equal(await sections.first().locator("summary").innerText(), "原文摘要");
	const info = panel.locator(".paper-info");
	const scroll = panel.locator(".paper-body");
	assert.deepEqual(await info.locator("header button").allInnerTexts(), ["PDF", "定位", "×"]);
	const bounds = await info.boundingBox();
	await scroll.evaluate(el => { el.style.maxHeight = "100px"; el.scrollTop = el.scrollHeight; });
	assert.ok(await scroll.evaluate(el => el.scrollTop > 0));
	assert.deepEqual(await info.boundingBox(), bounds);
	await scroll.evaluate(el => { el.style.maxHeight = ""; el.scrollTop = 0; });
	await sections.first().locator("summary").click();
	assert.equal(await panel.locator("details[open] summary").innerText(), "笔记摘要");
	const summary = panel.locator("[data-note-summary]");
	await summary.press("Enter");
	const editor = panel.getByRole("textbox", { name: "笔记摘要" });
	assert.equal(await editor.inputValue(), "保留 <标签> & 引号");
	await editor.fill("  ");
	await editor.press("Control+Enter");
	await panel.getByRole("alert").waitFor();
	await editor.fill("比较时间窗口 / 地区");
	await editor.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true, bubbles: true });
	assert.ok(await editor.isVisible());
	await editor.press("Meta+Enter");
	await editor.waitFor({ state: "hidden" });
	assert.equal(await summary.textContent(), "比较时间窗口 / 地区");
	assert.equal(await panel.locator(".note").textContent(), "摘要：比较时间窗口 / 地区");
	await sections.first().locator("summary").click();
	const actions = panel.locator(".paper-action");
	assert.deepEqual(await actions.allInnerTexts(), ["PDF", "定位"]);
	for (const colorScheme of ["dark", "light"]) {
		await page.emulateMedia({ colorScheme });
		const styles = await actions.evaluateAll(buttons => buttons.map(button => {
			const style = button.ownerDocument.defaultView.getComputedStyle(button);
			return [style.color, style.backgroundColor, button.offsetHeight];
		}));
		assert.deepEqual(styles[0], styles[1]);
		assert.notEqual(styles[0][0], styles[0][1]);
	}
	assert.equal(await panel.locator(".paper-tags li").innerText(), "图表示学习");
	assert.equal(await page.locator(".link.highlight[data-relation]").count(), 2);
	assert.ok(await page.locator(".node.dim").count() > 0);

	await page.getByRole("button", { name: "时间线" }).click();
	await page.locator(".timeline .lane").first().waitFor();
	assert.match(await page.locator(".node.pinned").textContent(), /Atlas/);
	await panel.locator(".rel button").filter({ hasText: "Nova" }).click();
	assert.match(await page.locator(".node.pinned").textContent(), /Nova/);
	assert.deepEqual(await relationColors("#panel .rel .dot"), itemColors);
	await page.keyboard.press("Escape");
	await panel.waitFor({ state: "hidden" });
	abstract = abstract.replace(previous, "比较时间窗口 / 地区");
	await atlas.hover();
	await card.waitFor();
	await checkCardPath();
	await page.locator(".node").filter({ hasText: "Nova" }).locator(".hit").click();
	await page.getByRole("button", { name: "关系图" }).click();
	assert.equal(await page.locator(".lane").count(), 0);
	assert.match(await page.locator(".node.pinned").textContent(), /Nova/);
	await page.keyboard.press("Escape");
	await panel.waitFor({ state: "hidden" });
	assert.equal(await page.locator(".node.pinned").count(), 0);
	assert.equal(await page.locator('input[type="search"]:visible').count(), 1);
	await page.locator("#sidebar-toggle").click();
	assert.ok(await page.locator("#sidebar").isHidden());
	assert.equal((await page.locator(".canvas").boundingBox()).width, page.viewportSize().width);
	await page.keyboard.press("/");
	const query = page.locator("#search");
	assert.ok(await query.isVisible());
	assert.ok(await query.evaluate(input => input === input.ownerDocument.activeElement));
	await query.fill("2022");
	assert.equal(await page.locator("#cursor").innerText(), "3 篇");
	await query.press("ArrowUp");
	assert.equal(await page.locator("#cursor").innerText(), "3 / 3");
	assert.match(await page.locator(".node.pinned").textContent(), /Wave/);
	assert.ok(await panel.isVisible());
	await page.locator("#next-match").click();
	assert.equal(await page.locator("#cursor").innerText(), "1 / 3");
	assert.match(await page.locator(".node.pinned").textContent(), /Echo/);
	await query.press("ArrowDown");
	assert.equal(await page.locator("#cursor").innerText(), "2 / 3");
	assert.match(await page.locator(".node.pinned").textContent(), /Iris/);
	await query.press("Escape");
	assert.equal(await query.inputValue(), "");
	assert.ok(await panel.isVisible());
	for (let i = 0; i < 6; i++) await page.locator("#zoom-in").click();
	const zoomed = await scale();
	await query.fill("2022");
	for (let i = 0; i < 3; i++) {
		await query.press("ArrowDown");
		const selected = await page.locator(".node.pinned").boundingBox();
		const view = await page.locator("#svg").boundingBox();
		assert.ok(selected.x >= view.x && selected.x + selected.width <= view.x + view.width
			&& selected.y >= view.y && selected.y + selected.height <= view.y + view.height,
			"Selected search result must stay inside the zoomed view");
		assert.equal(await scale(), zoomed);
	}
	await query.fill("Unknown term");
	assert.ok(await page.locator("#next-match").isDisabled());
	assert.ok(await page.locator("#prev-match").isDisabled());
	await query.fill("");
	await page.setViewportSize({ width: 900, height: 780 });
	await checkWorkspace();
	await page.setViewportSize({ width: 420, height: 690 });
	for (const selector of [".workspace", "#sidebar", ".tabs"]) {
		assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth), selector);
	}
	await page.goto(new URL("../content/graph.html#full", import.meta.url).href);
	await page.evaluate(() => globalThis.CitationGraphPage.start({
		getGraph: async () => { throw Error("Unavailable"); }, log() {}
	}));
	await page.locator("#notice").waitFor();
	assert.ok(await query.isDisabled());
	await page.locator("#fit").click();
	await checkVenueFilters();
	await checkExcerpts();
	await checkDiscovery();
	assert.deepEqual(errors, []);

	async function checkDiscovery() {
		await page.setViewportSize({ width: 520, height: 700 });
		await page.goto(new URL("../content/graph.html?discovery#full", import.meta.url).href);
		await page.evaluate(() => globalThis.CitationGraphPage.start({
			getGraph: async () => JSON.stringify({ name: "Example", groups: [], edges: [],
				nodes: ["1", "2"].map(id => ({ id, title: "Sample " + id, authors: [], notes: [] })) }),
			openResearch() {},
			log() {},
			async discover(kind, arg) {
				if (kind === "shared") return { rows: [{ token: "1/0", title: "<img> Glacier " + arg.join("/"), identifier: "10.1234/test" }] };
				if (kind === "import") return "Imported " + arg.join(",");
				if (kind === "calendar") return { rows: [{ title: "North", key: "sample", sub: "SC", rank: "A", due: Date.now() + 3600000 }] };
				if (kind === "star") return true;
				throw Error("Service unavailable");
			}
		}));
		await page.locator("#discover").click();
		const dialog = page.locator("#discovery");
		const query = dialog.locator("#query");
		await query.click();
		await dialog.getByText("Service unavailable").waitFor();
		await dialog.locator("#kind").selectOption("shared");
		await query.click();
		await dialog.getByText("<img> Glacier 1/2").waitFor();
		assert.equal(await dialog.locator("img").count(), 0);
		await dialog.locator("article input").check();
		await dialog.locator("#collect").click();
		await dialog.getByText("Imported 1/0").waitFor();
		await dialog.locator("#kind").selectOption("calendar");
		await query.click();
		await dialog.getByText("☆ 收藏").click();
		await dialog.locator("#only").check();
		await dialog.getByText("★ 已收藏").waitFor();
		await dialog.locator("#rank").selectOption("B");
		assert.equal(await dialog.locator("article").count(), 0);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
	}

	async function checkExcerpts() {
		await page.setViewportSize({ width: 1200, height: 780 });
		await page.goto(new URL("../content/graph.html?annotations#full", import.meta.url).href);
		await page.evaluate(() => {
			const annotations = [
				{ id: "11", paperID: "1", type: "highlight", color: "#ffd400", tags: ["结果"], text: "Signal <i>blue</i>", comment: "结论", pageLabel: "2" },
				{ id: "12", paperID: "2", type: "underline", color: "#2ea8e5", tags: ["方法"], text: "Sensor", comment: "观测条件", pageLabel: "4" }
			];
			let colors = "{}";
			globalThis.CitationGraphPage.start({
				mode: "full",
				getGraph: async () => JSON.stringify({
					name: "Demo", groups: [], edges: [],
					nodes: ["1", "2", "3"].map(id => ({ id, title: "Demo " + id, authors: [], notes: [] }))
				}),
				getAnnotations: async id => JSON.stringify(annotations.filter(a => !id || a.paperID === id)),
				openAnnotation: async id => { globalThis.openedExcerpt = id; return true; },
				getAnnotationColors: () => colors,
				saveAnnotationColors: json => { colors = json; globalThis.savedColors = JSON.parse(json); return true; },
				log() {}
			});
		});
		await page.locator("#lay-excerpts").click();
		const entries = page.locator("#excerpt-list [data-annotation]");
		await entries.nth(1).waitFor();
		assert.equal(await entries.count(), 2);
		assert.equal(await entries.locator("i").count(), 0);
		await page.locator("#excerpt-color").selectOption("#ffd400");
		assert.equal(await entries.count(), 1);
		assert.match(await entries.innerText(), /Signal <i>blue<\/i>/);
		await page.locator("#excerpt-color").selectOption({ index: 0 });
		await page.locator("#excerpt-type").selectOption("underline");
		await page.locator("#excerpt-tag").selectOption("方法");
		await page.locator("#excerpt-search").fill("观测");
		assert.equal(await entries.count(), 1);
		await entries.click();
		assert.equal(await page.evaluate(() => globalThis.openedExcerpt), "12");
		await page.locator("#excerpt-search").fill("missing");
		assert.equal(await entries.count(), 0);
		await page.locator("#excerpt-search").fill("");
		await page.locator("#excerpt-colors").click();
		await page.locator('#excerpt-settings input[data-color="#2ea8e5"]').fill("测量");
		await page.locator("#excerpt-settings button[type=submit]").click();
		await page.waitForFunction(() => globalThis.savedColors?.["#2ea8e5"] === "测量");
		await page.locator("#lay-time").click();
		await page.locator("#excerpts").waitFor({ state: "hidden" });
		await page.locator("#lay-force").click();
	}

	async function checkVenueFilters() {
		const journal = "Journal of Example Systems";
		const conference = "Conference on Sample Design (CSD)";
		const records = [
			{ venue: journal, journalAbbreviation: "JEX" }, { venue: journal },
			{ venue: "Journal of Example Studies" },
			{ venue: "Example Proceedings", conferenceName: conference },
			...Array.from({ length: 5 }, (_, i) => ({
				itemType: "conferencePaper",
				venue: i ? "Proceedings of the " + (2020 + i) + " ACM SIGSAC Conference on Computer and Communications Security" : "CCS"
			})),
			...Array.from({ length: 6 }, (_, i) => ({ venue: "Sample " + i }))
		];
		await page.evaluate(records => globalThis.CitationGraphPage.start({
			getGraph: async () => JSON.stringify({
				name: "Demo", groups: [], edges: [],
				nodes: records.map((record, i) => ({ ...record, id: String(i), title: "Demo " + i, authors: [], notes: [] }))
			}), log() {}
		}), records);
		assert.ok(await query.isEnabled());
		await page.getByText("期刊与会议", { exact: true }).click();
		const search = page.getByPlaceholder("搜索期刊与会议");
		const labels = page.locator(".facet-options label[title]");
		await search.fill("CCS");
		assert.equal(await labels.locator("input").evaluate(input => input.nextSibling.textContent), "CCS");
		assert.equal(await labels.locator("small[data-ccf]").innerText(), "CCF A");
		assert.equal(await labels.locator("..").locator(".status-count").innerText(), "5");
		await labels.click();
		assert.equal(await page.locator("#hits").innerText(), "命中 5 / 15 篇");
		await page.locator(".facet-chips button").click();
		await search.fill("JEX");
		assert.deepEqual(await labels.allTextContents(), ["JES / JEX"]);
		assert.equal(await labels.getAttribute("title"), journal);
		await labels.click();
		assert.equal(await page.locator("#hits").innerText(), "命中 2 / 15 篇");
		await page.locator(".facet-chips button").click();
		await search.fill("JES");
		assert.deepEqual(await labels.evaluateAll(items => items.map(item => item.title).sort()), ["Journal of Example Studies", journal]);
		for (const term of [conference, "Example Proceedings", "csd"]) {
			await search.fill(term);
			assert.deepEqual(await labels.allTextContents(), ["CSD"]);
			assert.equal(await labels.getAttribute("title"), conference);
		}
		await labels.click();
		assert.ok((await page.locator(".facet-chips button").getAttribute("title")).endsWith(conference));
	}

	async function relationColors(selector, pseudo) {
		const bars = await page.locator(selector).evaluateAll((elements, pseudo) => elements.map(element => {
			const style = globalThis.getComputedStyle(element, pseudo);
			return { color: style.backgroundColor, width: parseFloat(style.width), height: parseFloat(style.height) };
		}), pseudo);
		assert.equal(bars.length, 5);
		assert.ok(bars.every(bar => bar.width > 0 && bar.height >= 3 * bar.width));
		const colors = bars.map(bar => bar.color);
		assert.equal(new Set(colors).size, 3);
		return colors;
	}

	async function checkWorkspace() {
		const rect = selector => page.locator(selector).boundingBox();
		const [source, sidebar, reload, layout, legend, finder, zoom] = await Promise.all([
			".source", "#sidebar", "#reload", ".layout-switch", ".legend", ".finder", ".zoom"
		].map(rect));
		const right = box => box.x + box.width;
		assert.equal(sidebar.x, 0);
		assert.equal(right(source), right(sidebar));
		assert.equal(right(sidebar) - right(reload), layout.x - right(sidebar));
		assert.equal(layout.x, legend.x);
		assert.equal(right(finder), right(zoom));
		assert.equal(layout.y, finder.y);
		assert.equal(layout.height, finder.height);
	}

	async function checkCardPath() {
		const body = await atlas.locator("..").locator(".body").boundingBox();
		const preview = await card.boundingBox();
		const right = preview.x > body.x;
		const edge = right ? preview.x : preview.x + preview.width;
		const gap = right ? edge - body.x - body.width : body.x - edge;
		assert.ok(Math.abs(gap - 8) < 2, `Preview gap: ${gap}px`);
		const x = edge + (right ? -2 : 2);
		const y = preview.y + preview.height / 2;
		await page.mouse.move(x, y, { steps: 12 });
		// Simulate crossing another node in a dense graph while still inside the corridor.
		await page.locator(".node").filter({ hasText: "Nova" }).evaluate((node, point) => {
			node.dispatchEvent(new globalThis.MouseEvent("mouseenter", point));
		}, { clientX: x, clientY: y });
		await page.waitForTimeout(350);
		assert.equal(await card.locator("#preview-abstract").innerText(), abstract);
		assert.ok(await card.isVisible());
		await page.mouse.move(preview.x + preview.width / 2, y);
		await page.waitForTimeout(300);
		assert.ok(await card.isVisible());
		const header = card.locator("header");
		assert.equal(await header.locator("[data-open-pdf] + [data-select] + .dismiss").count(), 1);
		const content = card.locator(".preview-body");
		await header.hover();
		await content.evaluate(el => {
			el.style.maxHeight = "120px";
			el.scrollTop = 0;
		});
		assert.equal(await content.evaluate(el => globalThis.getComputedStyle(el).scrollbarWidth), "none");
		const top = await header.boundingBox();
		await content.hover();
		const distance = await content.evaluate(el => {
			el.scrollTop = 0;
			return el.scrollHeight - el.clientHeight;
		});
		assert.ok(distance > 1, `Expected a scrollable preview, got ${distance}px`);
		await page.mouse.wheel(0, distance);
		await page.waitForFunction(() => {
			const el = globalThis.document.querySelector("#paper-preview .preview-body");
			return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
		});
		assert.deepEqual(await header.boundingBox(), top);
		await header.locator(".dismiss").click();
		await card.waitFor({ state: "hidden" });
	}
} finally {
	await browser.close();
}
