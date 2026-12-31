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
	const notify = data => page.evaluate(data => new Promise(resolve => {
		function delivered({ data: message }) {
			if (message.type !== data.type) return;
			window.removeEventListener("message", delivered);
			resolve();
		}
		window.addEventListener("message", delivered);
		window.postMessage(data, "*");
	}), data);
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
	assert.equal(await page.locator("#reuseImages").count(), 0);
	assert.equal(await page.locator("#sourceChips").innerText(), "");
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
	assert.equal((await visibleCommands()).at(-1), "MinerU");
	await input.press("ArrowDown");
	assert.ok((await visibleCommands()).includes("比较论文"));
	await input.press("ArrowDown");
	await input.press("ArrowDown");
	await input.press("ArrowUp");
	await input.press("Enter");
	assert.match(await input.inputValue(), /仅依据各篇摘要/);
	const cancel = page.getByRole("button", { name: "取消本次任务" });
	assert.equal(await cancel.count(), 0);
	assert.equal((await last("draft")).task, undefined);

	await input.fill("/");
	await button("＋ 自定义指令").click();
	await panel.locator("#commandName").fill("阅读笔记");
	await panel.locator("#commandPrompt").fill("解释采样方法。");
	assert.ok(await button("保存").isDisabled());
	await panel.locator("#commandName").fill("采样");
	await button("保存").click();
	const { commands } = await last("commands");
	assert.deepEqual(commands.at(-1), { name: "采样", prompt: "解释采样方法。" });
	await page.keyboard.press("Escape");
	await notify({ ...state, commands: { version: 1, commands } });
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
	assert.deepEqual((await last("commands")).commands.at(-1), { name: "采样", prompt: "说明样本来源。" });
	await button("编辑 摘要初筛").click();
	const original = await panel.locator("#commandPrompt").inputValue();
	assert.match(original, /^仅依据各篇摘要/);
	await panel.locator("#commandName").fill("自由提问");
	await panel.locator("#commandPrompt").fill("核对附录。");
	await button("保存").click();
	await button("自由提问").click();
	assert.equal(await input.inputValue(), "核对附录。");
	await input.fill("/");
	await button("编辑 论文精读").click();
	await button("删除").click();
	const changed = (await last("commands")).commands;
	await input.press("Escape");
	await notify({ ...state, commands: { version: 1, commands: changed } });
	await input.fill("/");
	assert.equal(await button("论文精读").count(), 0);
	assert.equal(await button("摘要初筛").count(), 0);
	await button("恢复默认值").click();
	await button("取消").click();
	await button("自由提问").waitFor();
	await button("恢复默认值").click();
	await button("确认恢复").click();
	await button("论文精读").waitFor();
	assert.equal(await button("摘要初筛").getAttribute("title"), original);
	assert.equal(await button("采样").getAttribute("title"), "说明样本来源。");
	await button("编辑 采样").click();
	await button("删除").click();
	assert.deepEqual((await last("commands")).commands, commands.slice(0, -1));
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
	assert.equal(await panel.isVisible(), false);
	assert.match(await input.inputValue(), /逐篇比较/);
	assert.equal(await page.evaluate(() => !!window.submitted), false);

	for (const [key, text] of [["摘要", "仅依据各篇摘要"], ["论文精", "逐篇精读全文"], ["批注", "按主题整理我的批注"], ["min", "本次使用本地 MinerU 解析缓存"]]) {
		await input.fill("提问 /" + key);
		await input.press("Enter");
		const draft = await last("draft");
		assert.equal(draft.task, undefined);
		assert.ok(draft.text.startsWith("提问 " + text));
		await input.press("Enter");
		const ask = await last("ask");
		assert.equal(ask.task, undefined);
		assert.equal(ask.question, draft.text.trim());
		assert.equal(await cancel.isVisible(), false);
	}
	await notify({ ...state, commands: { version: 1, commands: [] } });
	await input.fill("/");
	await panel.getByText("没有匹配的指令").waitFor();
	await button("恢复默认值").click();
	await button("确认恢复").click();
	await button("论文精读").waitFor();
	await input.press("Escape");
	await input.fill("");
	await notify({ ...state, commands: [{ name: "论文精读", prompt: "旧自定义内容" }] });
	await input.fill("/");
	assert.equal(await button("论文精读").getAttribute("title"), "旧自定义内容");
	await button("恢复默认值").click();
	await panel.getByText(/请先重命名/).waitFor();
	await button("取消").click();
	await button("编辑 论文精读").click();
	await panel.locator("#commandPrompt").fill("尚未保存的内容");
	await notify({ ...state, commands: { version: 1, revision: 5, commands: [{ name: "另一窗口", prompt: "已经保存" }] } });
	await panel.getByText(/其他窗口已更新指令/).waitFor();
	assert.equal(await panel.locator("#commandPrompt").inputValue(), "尚未保存的内容");
	assert.equal(await button("删除").count(), 0);
	assert.equal(await button("保存").count(), 0);
	await button("返回").click();
	assert.equal(await button("另一窗口").getAttribute("title"), "已经保存");
	await notify({ ...state, busy: true });
	await panel.waitFor({ state: "hidden" });
	assert.ok(await plus.isDisabled());
	await input.fill("/摘要");
	assert.equal(await panel.isVisible(), false);
	assert.deepEqual(errors, []);
}

module.exports = checkComposer;
if (require.main === module) require("./browser.cjs")(checkComposer);
