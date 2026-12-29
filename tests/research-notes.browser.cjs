/* global window, document, innerWidth */
const assert = require("node:assert/strict");
const { resolve, join } = require("node:path");
const { pathToFileURL } = require("node:url");
const fixture = require("./research-notes-fixture.cjs");

module.exports = async function researchNotes(browser) {
	const { first, second, annotation, newSession, events, records } = fixture();
	const page = await browser.newPage({ viewport: { width: 510, height: 790 } });
	page.setDefaultTimeout(3500);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	let session;
	await page.exposeFunction("handleRequest", request => session.handle(request));
	await page.addInitScript(() => {
		window.addEventListener("message", async ({ data }) => {
			if (data?.type !== "research-notes" || !data.id) return;
			const reply = { type: "notes-response", id: data.id };
			try { reply.result = await window.handleRequest(data); }
			catch (error) { reply.error = error.message; }
			window.postMessage(reply, "*");
		});
	});
	async function activate(pdf, items = []) {
		const context = await session.context(pdf, items);
		await page.evaluate(context => window.postMessage({ type: "notes-context", context }, "*"), context);
		await page.getByText("阅读中 · " + context.title).waitFor();
	}
	async function reopen() {
		session = newSession();
		await page.goto(pathToFileURL(resolve("content/research-notes.html")).href);
		await activate(first);
	}
	async function screenshot(name) {
		if (process.env.RESEARCH_EVIDENCE) await page.screenshot({ path: join(process.env.RESEARCH_EVIDENCE, "notes-" + name + ".png") });
	}
	const click = name => page.getByRole("button", { name, exact: true }).click();
	const editor = page.locator("#editor");
	const saved = () => page.getByText("已保存到 Zotero").waitFor();
	const find = async query => {
		await click("查找笔记");
		await page.getByRole("searchbox").fill(query);
		await page.locator("#results button").first().click();
	};
	await reopen();
	const chart = label => page.evaluate(label => {
		const canvas = document.createElement("canvas");
		canvas.width = 320;
		canvas.height = 68;
		const ctx = canvas.getContext("2d");
		ctx.fillStyle = "#edf3f8";
		ctx.fillRect(0, 0, 320, 68);
		ctx.fillStyle = "#174671";
		ctx.font = "14px sans-serif";
		ctx.fillText(label, 12, 21);
		ctx.fillRect(12, 32, label.includes("A.") ? 213 : 131, 9);
		ctx.fillRect(12, 48, label.includes("A.") ? 122 : 175, 9);
		return canvas.toDataURL();
	}, label);
	annotation.data.image = await chart("A. Altitude range");
	await editor.fill("# 雪线变化\n\n## 观测条件\n\n基于 $h_i$ 分组。");
	await editor.press("Control+s");
	await saved();
	await activate(second);
	await page.getByText("笔记归属 · Atlas · 雪线观测").waitFor();
	await activate(first);
	await click("新建独立笔记");
	await editor.fill("# 高海拔样地比较\n\n不同分组下的 $h_i$ 记录。\n\n");
	await editor.pressSequentially("[[");
	await page.getByRole("searchbox").fill("雪线变化");
	await click("↳ 观测条件");
	await page.waitForFunction(() => document.querySelector("#editor").value.includes("zotero://select/"));
	await click("插入批注");
	await page.locator("#results button").first().click();
	await page.waitForFunction(() => document.querySelector("#editor").value.includes("不同高度的观测点"));
	await activate(second, [{ url: await chart("B. Seasonal range"), page: 9, text: "表 1 · 季节观测" }]);
	await page.waitForFunction(() => document.querySelector("#editor").value.includes("季节观测"));
	await click("保存");
	await saved();
	await reopen();
	await find("高海拔样地比较");
	await click("预览");
	await page.locator("math").waitFor();

	await page.waitForFunction(() => [...document.images].filter(img => img.naturalWidth === 320).length === 2);
	await screenshot("evidence");
	await page.getByRole("button", { name: /Atlas .*p\. 5/ }).click();
	await page.getByRole("button", { name: /Boreal .*p\. 9/ }).click();
	await click("导出 .md");
	await page.getByText("已导出 Markdown 笔记").waitFor();
	assert.equal(events[0][1], first.id);
	assert.equal(events[0][2].annotationID, annotation.key);
	assert.equal(events[1][1], second.id);
	assert.equal(events[1][2].pageIndex, 8);
	assert.match(events[2][1], /data:image\/png/);
	await click("雪线变化 · 观测条件");
	await page.locator("h2:focus").waitFor();
	await click("反向链接");
	await page.locator("#results button").filter({ hasText: "高海拔样地比较" }).waitFor();
	await screenshot("backlinks");
	await page.keyboard.press("Escape");
	await click("源码");
	await editor.fill("本地更改");
	const note = [...records.values()].find(n => n.isNote() && n.parentID);
	note.html = "<p>外部更改</p>";
	await click("保存");
	await page.getByText(/笔记已变更/).waitFor();
	assert.equal(await editor.inputValue(), "本地更改");
	assert.equal(note.html, "<p>外部更改</p>");
	await page.setViewportSize({ width: 320, height: 520 });
	assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
	await screenshot("conflict");
	await reopen();
	const comparison = [{ text: "两篇研究使用不同的分组。" }, { key: first.key, text: "按海拔分组", page: 5 },
		{ key: second.parentItem.key, text: "按季节分组" }];
	await activate(first, comparison);
	await page.getByText("独立笔记 · 未保存").waitFor();
	assert.match(await editor.inputValue(), /Boreal/);
	await editor.fill("# 草稿应保留");
	await activate(first, comparison);
	await click("追加到当前笔记");
	await page.waitForFunction(() => document.querySelector("#editor").value.includes("按季节分组"));
	assert.match(await editor.inputValue(), /^# 草稿应保留/);
	await activate(first, comparison);
	await click("保存当前笔记并新建独立笔记");
	await page.waitForFunction(() => !document.querySelector("#editor").value.includes("草稿应保留"));
	assert.ok([...records.values()].some(n => n.isNote() && !n.parentID && n.html.includes("草稿应保留")));
	assert.deepEqual(errors, []);
};
if (require.main === module) require("./browser.cjs")(module.exports);
