/* global window, document */
const assert = require("node:assert/strict");

async function checkReader(browser) {
	const page = await browser.newPage({ viewport: { width: 310, height: 520 }, colorScheme: "dark" });
	page.setDefaultTimeout(3000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setContent('<main style="height:490px"></main>');
	await page.addScriptTag({ path: "src/bilingual-view.js" });
	await page.evaluate(() => {
		const state = {
			language: "简体中文", glossary: "", pageIndex: 0, progress: 0,
			pages: [0, 1].map(index => ({
				index, paragraphs: Array.from({ length: 20 }, (_, i) => ({
					text: "Forest", translation: "<em>森林</em> " + i, colors: i === 1 ? ["#ffcc00"] : []
				})), busy: false, error: ""
			}))
		};
		window.calls = [];
		const view = window.BilingualView.mount(document.querySelector("main"), {
			languages: ["简体中文", "English"],
			setLanguage: language => {
				window.calls.push(language);
				window.update({ language });
				return true;
			},
			saveGlossary: glossary => {
				window.update({ glossary });
				return true;
			},
			locate: (page, index) => window.calls.push(["locate", page, index]),
			scroll: (page, progress, anchor) => window.calls.push(["scroll", page, progress, anchor]),
			exportPDF: bilingual => { window.calls.push(["export", bilingual]); return "已导出 PDF。"; },
			retryFailed: () => window.calls.push("retryFailed"),
			retry: page => window.calls.push(["retry", page])
		});
		window.dispose = () => view.dispose();
		window.update = fields => view.render(Object.assign(state, fields));
		window.update({});
	});
	const update = data => page.evaluate(data => window.update(data), data);
	const ui = page.locator(".cg-bilingual");
	const button = name => ui.getByRole("button", { name, exact: true });
	assert.ok(await ui.evaluate(node => node.scrollWidth <= node.clientWidth));
	assert.equal(await ui.locator("button:visible").count(), 1);
	assert.equal(await ui.locator(".cg-stripe").count(), 2);
	assert.doesNotMatch(await ui.innerText(), /Codex|翻译本页|逐段|原文|双语|译文|Forest/);
	assert.equal(await ui.locator("em").count(), 0);
	await ui.locator(".cg-target").nth(1).click();
	assert.deepEqual(await page.evaluate(() => window.calls), [["locate", 0, 1]]);
	await update({ pageIndex: 1, progress: 0.5 });
	const pages = ui.locator(".cg-pages");
	assert.ok(await pages.evaluate(el => {
		const rect = el.children[1].getBoundingClientRect();
		return Math.abs(rect.top + rect.height / 2 - el.getBoundingClientRect().top - el.clientHeight / 2) < 1;
	}));
	await page.evaluate(() => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
	assert.equal(await page.evaluate(() => window.calls.length), 1);
	await pages.evaluate(el => { el.scrollTop = 0; });
	await page.waitForFunction(() => window.calls.length > 1);
	assert.deepEqual(await page.evaluate(() => window.calls.at(-1).slice(0, 2)), ["scroll", 0]);
	const local = await page.evaluate(() => window.calls.at(-1)[3]);
	assert.ok(local.index > 0 && local.progress >= 0 && local.progress <= 1);
	await update({ pageIndex: 0, progress: 0.95, anchor: { index: 8, progress: 0.75 } });
	assert.ok(await pages.evaluate(el => {
		const rect = el.querySelectorAll(".cg-target")[8].getBoundingClientRect();
		return Math.abs(rect.top + rect.height * 0.75 - el.getBoundingClientRect().top - el.clientHeight / 2) < 1;
	}));
	await update({ edge: "start", pageIndex: 1 });
	assert.ok(await pages.evaluate(el => Math.abs(el.children[1].getBoundingClientRect().top - el.getBoundingClientRect().top) < 1));
	await update({ edge: "end" });
	assert.ok(await pages.evaluate(el => Math.abs(el.children[1].getBoundingClientRect().bottom - el.getBoundingClientRect().bottom) < 1));
	await update({ edge: null, pageIndex: 0 });
	await pages.evaluate(el => { el.scrollTop = 70; });
	await page.waitForFunction(() => window.calls.length > 2);
	await update({ followTranslation: true, total: 18, completed: 2, failed: 0 });
	assert.equal(await pages.evaluate(el => el.scrollTop), 70);
	assert.equal(await ui.getByRole("status").innerText(), "已翻译 2/18 页");
	await update({ completed: 17, failed: 1 });
	await button("重试 1 页").click();
	assert.equal(await page.evaluate(() => window.calls.at(-1)), "retryFailed");
	await update({ completed: 18, failed: 0, followTranslation: false, anchor: null });
	assert.equal(await ui.getByRole("status").count(), 0);
	assert.equal(await ui.locator("button:visible").count(), 1);
	await ui.getByRole("combobox").selectOption("English");
	assert.equal(await page.evaluate(() => window.calls.at(-1)), "English");
	await button("翻译设置").click();
	assert.match(await ui.innerText(), /整篇.*Codex.*暂停/);
	await button("导出双语 PDF").click();
	assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), ["export", true]);
	await button("导出译文 PDF").click();
	assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), ["export", false]);
	await ui.locator("textarea").fill("forest = 森林");
	await button("保存").click();
	await button("翻译设置").click();
	assert.equal(await ui.locator("textarea").inputValue(), "forest = 森林");
	await ui.locator("textarea").press("Escape");
	assert.equal(await ui.locator("textarea").isVisible(), false);
	await update({ pageHeight: 600, pageIndex: 1, progress: 0.375, pages: [0, 1].map(index => ({
		index, paragraphs: [{ translation: "短页", colors: [], heading: true }]
	})) });
	assert.equal(await pages.locator(".heading").count(), 2);
	assert.ok(await pages.evaluate(el => Math.abs(el.children[1].getBoundingClientRect().top - el.getBoundingClientRect().top) < 2));
	await update({ pageIndex: 2, pages: [1, 2, 3].map(index => ({ index, paragraphs: [], busy: true })) });
	assert.equal(await ui.locator(".cg-target").count(), 0);
	assert.match(await ui.getByRole("status").innerText(), /正在翻译/);
	assert.equal(await ui.locator("article:visible").count(), 1);
	assert.ok(await ui.locator("article:visible").evaluate(el => el.clientHeight < 100));
	await update({ pages: [2, 3].map(index => ({
		index, busy: index === 2, paragraphs: [{ translation: "第" + index + "页", colors: [] }]
	})) });
	assert.equal(await ui.locator("article:visible").count(), 1);
	assert.equal(await ui.locator("article:visible").innerText(), "第2页");
	await update({ pages: [{ index: 2, paragraphs: [], error: "翻译失败" }] });
	assert.equal(await ui.locator("article").getByRole("alert").innerText(), "翻译失败");
	await button("重试").click();
	assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), ["retry", 2]);
	await page.evaluate(() => window.dispose());
	assert.equal(await ui.count(), 0);
	await page.evaluate(() => {
		const view = window.BilingualView.selection(document, "<img>", ["简体中文", "English"], "简体中文",
			language => view.show(language), () => view.remove());
		view.show("<script>原文</script>");
	});
	const popup = page.locator(".cg-selection-translation");
	assert.equal(await popup.locator("img, script").count(), 0);
	assert.ok(await popup.evaluate(node => node.scrollWidth <= node.clientWidth));
	await popup.getByRole("combobox").selectOption("English");
	assert.equal(await popup.getByRole("status").innerText(), "English");
	await popup.getByRole("combobox").press("Escape");
	assert.equal(await popup.count(), 0);
	await page.addScriptTag({ path: "src/bilingual.js" });
	await page.addScriptTag({ path: "src/plugin.js" });
	await page.evaluate(() => {
		const pdf = { id: 21, isPDFAttachment: () => true };
		window.Zotero = { Items: { get: () => pdf }, Prefs: { get: () => "" } };
		window.ChatNotes = { addTranslation(win, item, entry) {
			if (win === window && item === pdf) window.added = entry;
			return "已发送至当前笔记";
		} };
		window.CitationGraph.renderSelectionPopup({ reader: { itemID: pdf.id, _window: window }, doc: document,
			params: { annotation: { text: "baseline", position: { pageIndex: 3, rects: [[10, 20, 50, 30]] } } },
			append: node => document.body.append(node) });
	});
	await page.getByRole("button", { name: "翻译选区" }).click();
	await popup.getByText("本地科研词典").waitFor();
	assert.deepEqual(await popup.locator("button").allTextContents(), ["关闭", "重试", "加入笔记", "用 Codex 翻译"]);
	await popup.getByRole("button", { name: "加入笔记" }).click();
	await popup.getByText("已发送至当前笔记").waitFor();
	const added = await page.evaluate(() => window.added);
	assert.equal(added.text, "baseline");
	assert.equal(added.page, 4);
	assert.match(added.translation, /基线/);
	assert.deepEqual(errors, []);
}

module.exports = checkReader;
if (require.main === module) require("./browser.cjs")(checkReader);
