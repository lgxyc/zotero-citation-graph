/* global window, document */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

module.exports = async function chatControls(browser) {
	const page = await browser.newPage({ viewport: { width: 290, height: 500 }, colorScheme: "dark" });
	page.setDefaultTimeout(3000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(pathToFileURL("content/chat.html").href);
	await page.evaluate(() => {
		window.actions = [];
		window.addEventListener("message", ({ data }) => {
			if (data.type === "chat") window.actions.push(data);
		});
	});
	const state = {
		type: "state", title: "示例论文", active: "a", models: [{ id: "test" }],
		sessions: [{ id: "a", title: "示例会话", messages: [] }]
	};
	const render = next => page.evaluate(next => window.postMessage(next, "*"), next);
	await render(state);
	const input = page.locator("#question");
	const first = page.getByRole("button", { name: "概括主要贡献" });
	const second = page.getByRole("button", { name: "讲解核心方法" });
	await first.click();
	const contribution = await input.inputValue();
	await second.click();
	const method = await input.inputValue();
	assert.match(method, /核心方法/);
	assert.ok(contribution && !method.includes(contribution));
	await second.click();
	assert.equal(await input.inputValue(), method);
	await input.fill(method + "\n只讲第 2 节。");
	await first.click();
	assert.equal(await input.inputValue(), "只讲第 2 节。\n" + contribution);
	await second.click();
	const edited = "  我想追问\n\n" + method + " ";
	await input.fill(edited);
	await first.click();
	assert.equal(await input.inputValue(), edited + "\n" + contribution);
	await second.click();
	const draft = edited + "\n" + method;
	assert.equal(await input.inputValue(), draft);
	await page.waitForFunction(text => window.actions.at(-1)?.text === text, draft);

	state.sessions[0].messages = [
		{ role: "user", text: "第一个问题" }, { role: "assistant", text: "虚构的回答。\n\n".repeat(16) },
		{ role: "user", text: "第二个问题" }, { role: "assistant", text: "最后一段" }
	];
	await render(state);
	const bar = page.locator("#messages .answer-actions").last();
	const more = bar.locator(".more");
	const menu = bar.getByRole("menu");
	const focused = selector => bar.locator(selector).evaluate(node => node === document.activeElement);
	await more.scrollIntoViewIfNeeded();
	await page.locator("#messages .assistant p").last().evaluate(node => window.getSelection().selectAllChildren(node));
	await more.click();
	assert.equal(await page.evaluate(() => window.getSelection().toString()), "最后一段");
	assert.equal(await more.getAttribute("aria-expanded"), "true");
	assert.equal(await menu.getByRole("menuitem").count(), 2);
	assert.ok(await menu.evaluate(node => {
		const rect = node.getBoundingClientRect();
		return rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight;
	}));
	assert.ok(await focused(".retry"));
	for (const [key, selector] of [["ArrowUp", ".branch"], ["ArrowDown", ".retry"], ["End", ".branch"],
		["Home", ".retry"], ["Escape", ".more"], ["ArrowUp", ".branch"]]) {
		await page.keyboard.press(key);
		assert.ok(await focused(selector), key);
	}
	await page.keyboard.press("Tab");
	assert.equal(await more.getAttribute("aria-expanded"), "false");
	assert.ok(!await focused(".more"));
	await more.press("Enter");
	await input.focus();
	assert.ok(await menu.isHidden());
	await more.click();
	await page.locator("#messages").evaluate(log => { log.scrollTop = 0; });
	await menu.waitFor({ state: "hidden" });

	await render({ ...state, models: [] });
	await page.waitForFunction(() => document.querySelector("#messages .retry:disabled"));
	await more.press("ArrowDown");
	assert.ok(await focused(".branch"));
	await page.keyboard.press("Enter");
	await page.waitForFunction(() => window.actions.at(-1)?.action === "branch");
	assert.equal(await page.evaluate(() => window.actions.at(-1).index), 3);
	assert.ok(await menu.isHidden());
	assert.deepEqual(errors, []);
};
