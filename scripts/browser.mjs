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
	await preview.locator("[data-open-pdf]").click();
	await preview.getByText("暂无 PDF").waitFor();
	await entry.nth(2).hover({ position: { x: 12, y: 10 } });
	await entry.last().hover({ position: { x: 12, y: 10 } });
	await preview.locator("h2").filter({ hasText: "Orbit" }).waitFor();
	await preview.locator(".dismiss").click();
	await preview.waitFor({ state: "hidden" });
	const venue = "International Symposium on Fictional Distributed Data Systems";
	await preview.evaluate((card, venue) => {
		globalThis.CitationGraphPage.renderPreview(card, {
			title: "01-003-Example", venue, year: 2022, group: "01-003", authors: [], abstract: "Example"
		}, { openPDF: async () => false }, () => { card.hidden = true; });
	}, venue);
	assert.equal(await preview.locator("strong").textContent(), venue);
	for (const width of [398, 340, 280, 260]) {
		if (width === 280) {
			await preview.locator("[data-open-pdf]").click();
			await preview.getByText("暂无 PDF").waitFor();
		}
		await preview.evaluate((card, width) => { card.style.width = width + "px"; }, width);
		assert.ok(await preview.locator("header").evaluate(header => {
			const name = header.querySelector("strong");
			const id = header.querySelector("span");
			return name.scrollWidth <= name.clientWidth && header.scrollWidth <= header.clientWidth
				&& id.textContent === "01-003" && id.scrollWidth <= id.clientWidth
				&& name.getBoundingClientRect().bottom <= id.getBoundingClientRect().top
				&& header.querySelector("time").textContent.includes("2022")
				&& [...header.querySelectorAll("button")].every(button => {
					const rect = button.getBoundingClientRect();
					return button.contains(header.ownerDocument.elementFromPoint(rect.left + rect.width / 2,
						id.getBoundingClientRect().top + id.clientHeight / 2));
				});
		}), "Preview header at " + width);
	}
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
	const meta = atlas.locator("..").locator("tspan");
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
	const abstract = await card.locator("#preview-abstract").innerText();
	assert.ok(abstract.includes("需要人工核对的案例。"));
	await checkCardPath();
	await atlas.click();
	const panel = page.locator("#panel");
	await panel.waitFor();
	assert.equal(await panel.locator(".abstract").innerText(), abstract);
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
	assert.deepEqual(errors, []);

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
