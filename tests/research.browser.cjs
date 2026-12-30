/* global window, document */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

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
	assert.equal(await panel.getByRole("button", { name: /^(范围|文献|指令)$/ }).count(), 0);
	assert.equal(await page.locator("#full,#range,#pages,#section,#annotations,#mineru").count(), 0);
	const search = panel.getByLabel("搜索文献");
	assert.ok(await search.evaluate(el => el === document.activeElement));
	await search.fill("Ice");
	await page.waitForFunction(() => window.actions.at(-1)?.query === "Ice");
	await notify({ type: "results", query: "Ice", items });
	await button("Ice").click();
	assert.deepEqual((await last("add")).ids, [1]);
	assert.equal(await input.inputValue(), "比较");

	await notify({ ...state, options: { range: "pages", pages: "1-3", annotations: true, mineru: true, reuseImages: true } });
	await page.locator("#settings").click();
	assert.ok(await page.locator("#reuseImages").isChecked());
	assert.equal(await page.locator("#sourceChips").innerText(), "");
	await page.locator("#reuseImages").uncheck();
	assert.deepEqual((await last("options")).options, { reuseImages: false });
	await page.keyboard.press("Escape");

	for (const text of ["person@example.org", "https://example.org/研究", "/tmp/papers", "methods/results"]) {
		await input.fill(text);
		assert.equal(await panel.isVisible(), false);
	}
	await input.fill("/不存在");
	await panel.getByText("没有匹配的指令").waitFor();
	await input.press("Enter");
	assert.equal(await input.inputValue(), "/不存在");
	await input.press("Escape");
	assert.equal(await panel.isVisible(), false);
	await input.fill("/");
	const bounds = await panel.boundingBox();
	assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 280 && bounds.y >= 0 && bounds.y + bounds.height <= 530);
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
	const visibleCommands = () => panel.evaluate(el => {
		const box = el.getBoundingClientRect();
		return [...el.querySelectorAll(".research-item")].filter(button => {
			const rect = button.getBoundingClientRect();
			return rect.top >= box.top && rect.bottom <= box.bottom;
		}).map(button => button.textContent);
	});
	assert.equal((await visibleCommands()).length, 6);
	await input.press("ArrowUp");
	assert.ok((await visibleCommands()).includes("翻译选文"));
	await input.press("ArrowDown");
	assert.ok((await visibleCommands()).includes("比较论文"));
	await input.press("ArrowDown");
	await input.press("ArrowDown");
	await input.press("ArrowUp");
	await input.press("Enter");
	assert.match(await input.inputValue(), /仅依据各篇摘要/);
	const cancel = page.getByRole("button", { name: "取消本次任务" });
	assert.ok(await page.locator("#reuseImages").isDisabled());
	await cancel.click();
	assert.ok(await page.locator("#reuseImages").isEnabled());
	assert.equal((await last("draft")).task, "");
	assert.match(await input.inputValue(), /仅依据各篇摘要/);

	await input.fill("/");
	await button("＋ 自定义指令").click();
	await panel.locator("#commandName").fill("阅读笔记");
	await panel.locator("#commandPrompt").fill("解释采样方法。");
	assert.ok(await button("保存").isDisabled());
	await panel.locator("#commandName").fill("采样");
	await button("保存").click();
	const { commands } = await last("commands");
	assert.deepEqual(commands, [{ name: "采样", prompt: "解释采样方法。" }]);
	await page.keyboard.press("Escape");
	await notify({ ...state, commands });
	await input.fill("前文 后文");
	await input.press("ArrowLeft");
	await input.press("ArrowLeft");
	await page.keyboard.insertText("/采");
	await button("采样").click();
	assert.equal(await input.inputValue(), "前文 解释采样方法。后文");
	assert.equal(await input.evaluate(el => el.selectionStart), "前文 解释采样方法。".length);
	await input.fill("/");
	await button("编辑 采样").click();
	await panel.locator("#commandPrompt").fill("说明样本来源。");
	await button("保存").click();
	assert.deepEqual((await last("commands")).commands, [{ name: "采样", prompt: "说明样本来源。" }]);
	await button("编辑 采样").click();
	await button("删除").click();
	assert.deepEqual((await last("commands")).commands, []);
	await page.keyboard.press("Escape");

	await input.fill("/");
	await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
	assert.equal(await input.inputValue(), "/");
	const ime = await page.context().newCDPSession(page);
	await ime.send("Input.imeSetComposition", { text: "yue", selectionStart: 3, selectionEnd: 3 });
	await ime.send("Input.insertText", { text: "阅读" });
	await button("阅读笔记").waitFor();
	await input.press("Enter");
	assert.match(await input.inputValue(), /阅读笔记/);
	await input.fill("@文献 /解释");
	await input.press("Enter");
	assert.match(await input.inputValue(), /^@文献 沿用原文记号/);
	await input.fill("/比较");
	await input.press("Enter");
	await search.waitFor();
	assert.match(await input.inputValue(), /逐篇比较/);
	await page.keyboard.press("Escape");
	await input.fill("/MinerU");
	await input.press("Enter");
	assert.equal(await input.inputValue(), "");
	assert.ok(await cancel.isVisible());
	assert.ok(await page.locator("#send").isDisabled());
	await input.fill("请解释图二");
	assert.equal((await last("draft")).task, "mineru");
	await cancel.click();
	assert.equal((await last("draft")).task, "");
	assert.equal(await input.inputValue(), "请解释图二");
	await input.fill("/梳理批注");
	await input.press("Enter");
	assert.equal((await last("draft")).task, "annotations");
	await input.fill("");
	assert.equal((await last("draft")).task, "");
	assert.equal(await cancel.isVisible(), false);
	assert.equal(await page.evaluate(() => !!window.submitted), false);

	for (const [key, task] of [["摘要", "abstract"], ["论文精", "full"], ["批注", "annotations"], ["min", "mineru"]]) {
		await input.fill("提问 /" + key);
		await input.press("Enter");
		await cancel.waitFor();
		const draft = await last("draft");
		assert.equal(draft.task, task);
		if (task === "mineru") assert.equal(draft.text, "提问 ");
		await input.press("Enter");
		const ask = await last("ask");
		assert.equal(ask.task, task);
		assert.equal(ask.question, draft.text.trim());
		assert.equal(await cancel.isVisible(), false);
		await input.fill("普通追问");
		await input.press("Enter");
		assert.equal((await last("ask")).task, "");
	}
	await input.fill("/");
	await notify({ ...state, busy: true });
	await panel.waitFor({ state: "hidden" });
	assert.ok(await plus.isDisabled());
	assert.deepEqual(errors, []);
}

module.exports = checkComposer;
if (require.main === module) require("./browser.cjs")(checkComposer);
