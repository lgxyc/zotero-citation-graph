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
	assert.equal(await preview.locator(".reading-marks").innerHTML(), "<span>✓ 已读</span>");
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
	assert.deepEqual(errors, []);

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
