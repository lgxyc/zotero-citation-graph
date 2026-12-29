/* global window, document */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

async function checkComposer(browser) {
	const page = await browser.newPage({ viewport: { width: 280, height: 530 }, colorScheme: "dark" });
	page.setDefaultTimeout(3500);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.addInitScript(() => {
		window.actions = [];
		window.addEventListener("message", ({ data }) => {
			if (data?.type === "chat") window.actions.push(data);
			if (data?.action === "ask") window.submitted = true;
		});
	});
	await page.goto(pathToFileURL("content/chat.html").href);
	const notify = data => page.evaluate(data => window.postMessage(data, "*"), data);
	const state = {
		type: "state", title: "Paper A", active: "a", busy: false, canCapture: true,
		sessions: [{ id: "a", title: "A", messages: [] }],
		models: [{ id: "example", efforts: ["low"], defaultEffort: "low" }],
		collections: [{ id: 8, title: "Ocean Studies" }]
	};
	await notify(state);
	const input = page.locator("#question");
	const panel = page.locator("#researchPanel");
	const plus = page.locator("#research");
	const button = name => panel.getByRole("button", { name, exact: true });
	async function last(action) {
		const item = await page.evaluate(() => new Promise(resolve => {
			function flush({ data }) {
				if (data.type !== "flush") return;
				window.removeEventListener("message", flush);
				resolve(window.actions.at(-1));
			}
			window.addEventListener("message", flush);
			window.postMessage({ type: "flush" }, "*");
		}));
		assert.equal(item.action, action);
		return item;
	}

	await plus.waitFor();
	for (const width of [450, 280]) {
		await page.setViewportSize({ width, height: 530 });
		await input.fill("读书笔记与摘录。".repeat(50));
		const [form, add, capture, settings, question, send] = await Promise.all(
			["#composer", "#research", "#capture", "#settings", "#question", "#send"].map(id => page.locator(id).boundingBox())
		);
		assert.equal(add.x, form.x);
		assert.ok(add.x + add.width <= capture.x && capture.x + capture.width <= settings.x);
		for (const tool of [add, capture, settings]) {
			assert.equal(tool.y, add.y);
			assert.ok(tool.y + tool.height <= form.y);
		}
		assert.ok(question.x - form.x <= 16 && question.x + question.width <= send.x);
		assert.ok(send.x + send.width >= form.x + form.width - 12 && send.y + send.height >= form.y + form.height - 12);
		assert.ok(await input.evaluate(el => el.scrollHeight > el.clientHeight));
	}

	await input.fill("比较@ice cap");
	await page.waitForFunction(() => window.actions.at(-1)?.query === "ice cap");
	assert.equal((await last("search")).query, "ice cap");
	const items = [{ id: 1, title: "Ice" }, { id: 2, title: "Icebergs", year: 2025 }];
	await notify({ type: "results", query: "ice cap", items });
	await notify({ type: "results", query: "ic", items: [] });
	await button("Icebergs · 2025").waitFor();
	await input.press("ArrowDown");
	await input.press("Enter");
	assert.deepEqual((await last("add")).ids, [2]);
	assert.equal(await input.inputValue(), "比较");
	assert.equal(await panel.isVisible(), false);
	await notify({ ...state, sources: [{ key: "B", title: "Icebergs" }, { key: "C", title: "Ocean ".repeat(30) }] });
	await page.getByRole("button", { name: "移除 Icebergs" }).click();
	assert.equal((await last("remove")).key, "B");
	await page.getByRole("button", { name: "移除全部附加文献" }).click();
	assert.equal((await last("remove")).key, "*");
	await notify(state);
	await plus.click();
	await panel.getByLabel("按分类加入").selectOption("8");
	assert.equal((await last("add")).collection, 8);
	await plus.click();
	await button("加入关联文献").click();
	assert.equal((await last("add")).related, true);

	await plus.click();
	await button("范围").click();
	await page.locator("#range").selectOption("pages");
	await page.locator("#pages").fill("1-3,5");
	await page.locator("#annotations").check();
	await page.locator("#mineru").check();
	await last("options");
	await page.keyboard.press("Escape");
	await page.locator("#settings").click();
	await page.locator("#reuseImages").check();
	const { options } = await last("options");
	assert.deepEqual(options, { range: "pages", pages: "1-3,5", annotations: true, mineru: true, section: "", reuseImages: true });
	await page.locator("#full").check();
	assert.equal((await last("options")).options.range, "full");
	await page.keyboard.press("Escape");
	await notify({ ...state, options });
	await page.getByRole("button", { name: "修改阅读范围" }).click();
	assert.equal(await page.locator("#full").isChecked(), false);
	assert.equal(await page.locator("#pages").inputValue(), "1-3,5");
	await page.locator("#range").selectOption("section");
	await last("options");
	await page.locator("#section").fill("Experiments");
	assert.equal((await last("options")).options.section, "Experiments");

	await button("指令").click();
	await button("＋ 自定义指令").click();
	await panel.locator("#commandName").fill("阅读笔记");
	await panel.locator("#commandPrompt").fill("解释采样方法。");
	assert.ok(await button("保存").isDisabled());
	await panel.locator("#commandName").fill("采样");
	await button("保存").click();
	const { commands } = await last("commands");
	assert.deepEqual(commands, [{ name: "采样", prompt: "解释采样方法。" }]);
	await page.keyboard.press("Escape");
	await notify({ ...state, commands, options: { range: "auto" } });
	await page.getByRole("button", { name: "修改阅读范围" }).waitFor({ state: "hidden" });
	await input.fill("/采");
	await input.press("Enter");
	assert.equal(await input.inputValue(), "解释采样方法。");
	await input.fill("/阅读");
	await input.press("Enter");
	assert.match(await input.inputValue(), /阅读笔记/);
	await input.fill("/比较");
	await input.press("Enter");
	await panel.getByLabel("搜索文献").waitFor();
	assert.match(await input.inputValue(), /逐篇比较/);
	await page.keyboard.press("Escape");
	await input.fill("/梳理批注");
	await input.press("Enter");
	await page.waitForFunction(() => window.actions.some(a => a.options?.range === "auto" && a.options.annotations));
	assert.equal(await page.evaluate(() => !!window.submitted), false);
	await input.fill("person@example.org");
	assert.equal(await panel.isVisible(), false);
	await plus.click();
	await button("指令").click();
	const bounds = await panel.boundingBox();
	assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 280 && bounds.y >= 0 && bounds.y + bounds.height <= 530);
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
	await button("编辑 采样").click();
	await button("删除").click();
	assert.deepEqual((await last("commands")).commands, []);
	await notify({ ...state, busy: true });
	await panel.waitFor({ state: "hidden" });
	assert.ok(await plus.isDisabled());
	assert.deepEqual(errors, []);
}

chromium.launch().then(async browser => {
	try {
		await checkComposer(browser);
	}
	finally {
		await browser.close();
	}
});
