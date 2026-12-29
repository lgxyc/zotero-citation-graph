/* global window, document */
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { writeFileSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const fixture = require("./research-notes-fixture.cjs");

module.exports = async function noteExport(browser) {
	const { first, annotation, newSession, events } = fixture();
	const session = newSession();
	const page = await browser.newPage({ viewport: { width: 390, height: 620 } });
	page.setDefaultTimeout(3000);
	const network = [];
	page.on("request", r => { if (/^https?:/.test(r.url())) network.push(r.url()); });
	await page.goto(pathToFileURL("content/research-notes.html").href);
	await page.exposeFunction("handle", data => session.handle(data));
	const context = await session.context(first, []);
	await page.evaluate(context => {
		window.addEventListener("message", async ({ data }) => {
			if (data.type !== "research-notes" || !data.id) return;
			const result = await window.handle(data);
			window.postMessage({ type: "notes-response", id: data.id, result }, "*");
		});
		window.postMessage({ type: "notes-context", context }, "*");
	}, context);
	const editor = page.locator("#editor");
	await editor.fill("![external](https://example.invalid/x)\n\n<iframe src='https://example.invalid/y'>");
	await page.locator("#preview").click();
	assert.equal(await page.locator("#rendered img, #rendered iframe").count(), 0);
	await page.locator("#preview").click();
	annotation.data.image = await page.evaluate(() => {
		const canvas = document.createElement("canvas");
		canvas.width = 420;
		canvas.height = 100;
		const ctx = canvas.getContext("2d");
		ctx.fillStyle = "#eff5fc";
		ctx.fillRect(0, 0, 420, 100);
		ctx.fillStyle = "#175da4";
		ctx.font = "15px sans-serif";
		for (const [i, label] of ["A · 1200 m", "B · 1800 m"].entries()) {
			ctx.fillText(label, 16, 37 + i * 35);
			ctx.fillRect(110, 24 + i * 35, 174 + i * 88, 14);
		}
		return canvas.toDataURL();
	});
	await editor.fill("# 观测报告 · Atlas\n\n## 海拔变化\n\n以 $h_i$ 表示第 $i$ 个观测点的海拔。\n\n");
	await editor.press("Control+End");
	await page.locator("#insert").click();
	await page.locator("#excerpt").click();
	await page.locator("#results button").filter({ hasText: annotation.annotationComment }).click();
	for (const format of ["pdf", "png"]) {
		await page.locator("#more").click();
		await page.locator("#export-" + format).click();
		await page.waitForFunction(format => new RegExp("已导出 " + format + "|error").test(document.querySelector("#status").outerHTML), format.toUpperCase());
		assert.match(await page.locator("#status").innerText(), new RegExp("已导出 " + format.toUpperCase()));
	}
	const html = events.find(e => e[0] === "pdf")[1];
	assert.match(html, /<math /);
	assert.match(html, /<img src="data:image\/png;base64,/);
	assert.doesNotMatch(html, /<iframe|<script|<img src="https/);
	const print = await browser.newPage();
	await print.setContent(html);
	const pdf = await print.pdf({ format: "A4" });
	assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
	const png = Buffer.from(events.find(e => e[0] === "png")[1]);
	assert.equal(png.readUInt32BE(16), 1520);
	assert.ok(png.readUInt32BE(20) > 350);
	assert.ok(png.length > 15000);
	assert.deepEqual(network, []);
	assert.ok(await page.locator("#save").isEnabled());
	if (process.env.RESEARCH_EVIDENCE) {
		writeFileSync(join(process.env.RESEARCH_EVIDENCE, "note-output.png"), png);
		writeFileSync(join(process.env.RESEARCH_EVIDENCE, "note-chromium-print.pdf"), pdf);
	}
};
