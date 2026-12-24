import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
	page.setDefaultTimeout(8000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(new URL("../content/graph.html?dev#ego", import.meta.url).href);
	assert.match(await page.locator(".entry.focus").innerText(), /Nova/);
	await page.locator(".entry").filter({ hasText: "Atlas" }).waitFor();
	await page.getByRole("button", { name: "完整图谱" }).click();

	const atlas = page.locator(".node").filter({ hasText: "Atlas" }).locator(".hit");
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
		await content.evaluate(el => { el.style.maxHeight = "120px"; });
		assert.equal(await content.evaluate(el => globalThis.getComputedStyle(el).scrollbarWidth), "none");
		const top = await header.boundingBox();
		await content.hover();
		const remaining = () => content.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
		assert.ok(await remaining() > 1);
		for (let step = 0; step < 12 && await remaining() > 1; step++) {
			await page.mouse.wheel(0, await remaining());
			await content.evaluate(el => new Promise(resolve => {
				const win = el.ownerDocument.defaultView;
				win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve()));
			}));
		}
		assert.ok(await remaining() <= 1, `Preview has ${await remaining()}px left to scroll`);
		assert.deepEqual(await header.boundingBox(), top);
		await header.locator(".dismiss").click();
		await card.waitFor({ state: "hidden" });
	}
} finally {
	await browser.close();
}
