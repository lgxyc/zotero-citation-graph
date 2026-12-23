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
	assert.ok(abstract.endsWith("需要人工核对的案例。"));
	await atlas.click();
	const panel = page.locator("#panel");
	await panel.waitFor();
	assert.equal(await panel.locator(".abstract").innerText(), abstract);
	assert.equal(await panel.locator(".paper-tags li").innerText(), "图表示学习");
	assert.equal(await page.locator(".link.highlight[data-relation]").count(), 2);
	assert.ok(await page.locator(".node.dim").count() > 0);

	await page.getByRole("button", { name: "时间线" }).click();
	await page.locator(".timeline .lane").first().waitFor();
	assert.match(await page.locator(".node.pinned").textContent(), /Atlas/);
	await panel.locator(".rel button").filter({ hasText: "Nova" }).click();
	assert.match(await page.locator(".node.pinned").textContent(), /Nova/);
	await page.getByRole("button", { name: "关系图" }).click();
	assert.equal(await page.locator(".lane").count(), 0);
	assert.match(await page.locator(".node.pinned").textContent(), /Nova/);
	await page.keyboard.press("Escape");
	await panel.waitFor({ state: "hidden" });
	assert.equal(await page.locator(".node.pinned").count(), 0);
	assert.deepEqual(errors, []);
} finally {
	await browser.close();
}
