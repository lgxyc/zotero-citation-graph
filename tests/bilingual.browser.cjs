/* global window, document */
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

async function checkReader(browser) {
	const page = await browser.newPage({ viewport: { width: 310, height: 520 }, colorScheme: "dark" });
	page.setDefaultTimeout(3000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setContent('<main style="height:490px"></main>');
	await page.addScriptTag({ path: "src/bilingual-view.js" });
	await page.evaluate(() => {
		const state = {
			mode: "parallel", pageIndex: 0, pageCount: 2, paragraphs: Array.from({ length: 20 }, (_, i) => ({
				text: "<em>Forest</em> " + i, translation: "森林 " + i, colors: i === 1 ? ["#ffcc00"] : []
			})), glossary: "", busy: false, error: "", activeIndex: 0
		};
		window.calls = [];
		const view = window.BilingualView.mount(document.querySelector("main"), {
			close: () => view.dispose(),
			setMode: mode => window.update({ mode }),
			go: pageIndex => window.update({ pageIndex }),
			translate: () => window.update({ busy: true }),
			saveGlossary: glossary => {
				window.update({ glossary });
				return true;
			},
			locate: activeIndex => {
				window.calls.push(activeIndex);
				window.update({ activeIndex });
			}
		});
		window.update = fields => view.render(Object.assign(state, fields));
		window.update({});
	});
	const update = data => page.evaluate(data => window.update(data), data);
	const ui = page.locator(".cg-bilingual");
	const button = name => ui.getByRole("button", { name, exact: true });
	assert.ok(await ui.evaluate(node => node.scrollWidth <= node.clientWidth));
	assert.equal(await ui.locator(".cg-source").count(), 0);
	assert.equal(await ui.locator(".cg-stripe").count(), 1);
	assert.match(await ui.innerText(), /Codex/);
	assert.ok(await button("上一页").isDisabled());
	await button("下一页").click();
	assert.ok(await button("下一页").isDisabled());
	await button("逐段").click();
	assert.equal(await ui.locator(".cg-source").first().innerText(), "<em>Forest</em> 0");
	assert.equal(await ui.locator("em").count(), 0);
	await button("译文").click();
	assert.equal(await ui.locator(".cg-source").count(), 0);
	await button("双语").click();
	await ui.locator(".cg-paragraph").nth(1).click();
	assert.deepEqual(await page.evaluate(() => window.calls), [1]);
	await update({ activeIndex: 19 });
	assert.ok(await ui.locator(".cg-pages").evaluate(el => el.scrollTop > 0));
	await ui.locator(".cg-pages").evaluate(el => { el.scrollTop = 0; });
	await page.waitForFunction(() => window.calls.length > 1);
	await button("术语表").click();
	await ui.locator("textarea").fill("forest = 森林");
	assert.ok(await ui.locator(".cg-translate").isDisabled());
	await button("保存").click();
	await button("术语表").click();
	assert.equal(await ui.locator("textarea").inputValue(), "forest = 森林");
	await button("取消").click();
	await update({ paragraphs: [{ text: "Forest", translation: "", colors: [] }] });
	await button("翻译本页").click();
	assert.ok(await ui.locator(".cg-translate").isDisabled());
	await update({ busy: false, error: "翻译失败" });
	assert.equal(await ui.getByRole("alert").innerText(), "翻译失败");
	await button("原文").click();
	assert.equal(await ui.count(), 0);
	assert.deepEqual(errors, []);
}

chromium.launch().then(async browser => {
	try {
		await checkReader(browser);
	}
	finally {
		await browser.close();
	}
});
