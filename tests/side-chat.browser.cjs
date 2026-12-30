/* global document, window */
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

async function checkSideChat(browser) {
	const page = await browser.newPage({ viewport: { width: 920, height: 700 } });
	page.setDefaultTimeout(3500);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.addInitScript(() => {
		window.actions = [];
		window.addEventListener("message", ({ data }) => {
			if (data.type === "chat") window.actions.push(data);
		});
	});
	await page.goto(pathToFileURL("content/chat.html").href);
	const notify = data => page.evaluate(data => window.postMessage(data, "*"), data);
	async function action(name) {
		await page.waitForFunction(name => window.actions.at(-1)?.action === name, name);
		return page.evaluate(() => window.actions.splice(0).at(-1));
	}
	await action("ready");
	const picture = await page.evaluate(() => document.createElement("canvas").toDataURL());
	const turns = [
		{ role: "user", text: "Explain the winter observations.", images: [{ url: picture, page: 3 }, { url: picture, page: 7 }] },
		{ role: "assistant", text: "The sampling interval is $t^2$.\n\n".repeat(60) },
		{ role: "user", text: "Continue." },
		{ role: "assistant", text: "In spring", interrupted: true }
	];
	const state = {
		type: "state", title: "A fictional study", selection: "", active: "a", busy: true,
		sessions: [{ id: "a", title: "Observations", messages: turns }],
		models: [{ id: "model", efforts: ["low", "high"], defaultEffort: "high" }],
		draft: { text: "Keep this draft" }, side: null, sideThreads: []
	};
	const original = { id: "one", index: 1, title: "Interval", quote: "", draft: "", messages: [], busy: false };
	const second = { ...original, id: "two", title: "Spring", quote: "In spring", index: 3, draft: "Another draft" };
	const show = (side, sideThreads = [original, second]) => notify({ type: "sideState", active: "a", sideThreads, side });
	const main = page.locator("#messages");
	const panel = page.locator("#sideChat");
	const question = page.locator("#sideQuestion");
	const output = page.locator("#sideMessages .assistant");
	const divider = page.locator("#sideDivider");
	await notify(state);
	await main.locator(".sideOpen").first().click();
	assert.deepEqual(await action("sideOpen"), { type: "chat", action: "sideOpen", session: "a", index: 1, quote: "" });
	await show(original);
	await question.waitFor();
	const [left, right, grip] = await Promise.all([main, panel, divider].map(el => el.boundingBox()));
	assert.ok(left.x + left.width <= right.x && left.width > 270 && right.width > 270);
	const center = grip.x + grip.width / 2;
	await page.mouse.move(center, 240);
	await page.mouse.down();
	await page.mouse.move(center + 48, 240, { steps: 5 });
	await page.mouse.up();
	assert.ok((await main.boundingBox()).width > left.width + 30);
	await divider.press("ArrowLeft");
	assert.ok((await main.boundingBox()).width < left.width + 30);
	await page.locator("#sideExpand").click();
	assert.ok((await panel.boundingBox()).width > 890);
	await page.locator("#sideExpand").click();
	await divider.waitFor();

	const scroll = await main.evaluate(el => el.scrollTop = 755);
	await page.locator("#sideImageChoice summary").click();
	const imageChoices = page.locator("#sideImages .quote-image");
	assert.equal(await imageChoices.count(), 2);
	await imageChoices.first().click();
	await imageChoices.last().click();
	await imageChoices.first().click();
	await page.locator("#sideImages img").last().click();
	await page.locator("#preview[open]").waitFor();
	assert.equal(await page.locator("#preview img").getAttribute("alt"), "第 7 页截图");
	await page.keyboard.press("Escape");
	assert.ok(await panel.isVisible());
	await question.fill("Why squared?");
	assert.equal((await action("sideDraft")).text, "Why squared?");
	await question.press("Shift+Enter");
	assert.equal(await question.inputValue(), "Why squared?\n");
	await question.press("Enter");
	const request = await action("sideAsk");
	assert.deepEqual(request.imageIndices, [1]);
	assert.equal(await page.locator("#sideImages [aria-pressed=true]").count(), 0);
	assert.deepEqual([request.session, request.id, request.question, request.model, request.effort],
		["a", "one", "Why squared?", "model", "high"]);
	const user = { role: "user", text: request.question, imageIndices: request.imageIndices };
	const running = { ...original, busy: true, messages: [user, { role: "assistant", text: "", interrupted: true }] };
	await show(running);
	await page.locator("#sideStop").waitFor();
	assert.deepEqual(await panel.locator(".user img").evaluateAll(images => images.map(img => img.alt)), ["第 7 页截图"]);
	await notify({ type: "delta", text: " the snow melted." });
	await notify({ type: "sideDelta", id: second.id, text: "Wrong thread" });
	await notify({ type: "sideDelta", id: original.id, text: "**Time** squared" });
	await output.locator("strong").waitFor();
	assert.equal(await output.innerText(), "Time squared");
	assert.equal(await main.locator(".assistant").last().innerText(), "In spring the snow melted.");
	assert.equal(await main.evaluate(el => el.scrollTop), scroll);
	assert.equal(await page.locator("#question").inputValue(), "Keep this draft");
	await page.locator("#sideStop").click();
	assert.equal((await action("sideStop")).id, original.id);
	await show({ ...original, messages: [user], error: "Connection lost" });
	await page.locator("#sideRetry").click();
	const retried = await action("sideRetry");
	assert.equal(retried.id, original.id);
	assert.deepEqual(retried.imageIndices, []);
	const done = { ...original, messages: [{ ...user, imageIndices: [] }, {
		role: "assistant", text: "$t^2$ [S2 p. 4]⟦Sample time⟧",
		sources: [{ title: "First", pages: [3] }, { title: "Second", pages: [4], quotes: [{ page: 4, text: "Sample time" }] }]
	}] };
	await show(done);
	await output.locator("math").waitFor();
	assert.equal(await panel.locator(".user img").count(), 0);
	const disclosure = panel.locator(".sources");
	await disclosure.locator("summary").click();
	const formula = await output.locator("math").elementHandle();
	await show({ ...done, error: "Offline" });
	await page.getByText("Offline").waitFor();
	assert.ok(await disclosure.evaluate(node => node.open));
	assert.ok(await formula.evaluate(node => node.isConnected));
	await disclosure.locator("summary").click();
	await page.locator("#sideMessages .note").click();
	assert.equal((await action("sideNote")).index, 1);
	await output.locator("[data-formula]").evaluate(node => {
		const range = document.createRange();
		range.selectNode(node);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});
	const note = page.locator("#sideMessages .note");
	assert.ok(await note.isEnabled());
	if (process.env.RESEARCH_EVIDENCE) {
		await note.hover();
		await panel.screenshot({ path: join(process.env.RESEARCH_EVIDENCE, "side-formula.png") });
	}
	await note.click();
	assert.equal((await action("sideNote")).selection, "$t^2$");
	await output.locator("[data-page]").focus();
	await page.locator("#citationPreview").waitFor();
	assert.match(await page.locator("#citationPreview").innerText(), /Sample time/);
	await page.keyboard.press("Escape");
	assert.ok(await page.locator("#citationPreview").isHidden());
	assert.equal(await output.locator("[data-page]").getAttribute("aria-describedby"), null);
	assert.ok(await panel.isVisible());
	await output.locator("[data-page]").click();
	assert.deepEqual(await action("sidePage"), {
		type: "chat", action: "sidePage", session: "a", id: original.id, index: 1, page: 4, source: 2, quote: "Sample time"
	});
	await question.fill("Can you give an example?");
	await page.locator("#sideSend").click();
	assert.equal((await action("sideAsk")).question, "Can you give an example?");
	await main.locator(".assistant").last().evaluate(el => {
		el.scrollIntoView({ block: "nearest" });
		const range = document.createRange();
		range.setStart(el.querySelector("p").firstChild, 0);
		range.setEnd(el.querySelector("p").firstChild, 9);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});
	await page.locator("#sideSelection").waitFor();
	await notify({ type: "delta", text: " Continued." });
	await page.locator("#sideSelection").click();
	const selected = await action("sideOpen");
	assert.deepEqual([selected.session, selected.index, selected.quote], ["a", 3, "In spring"]);
	await main.getByText("In spring the snow melted. Continued.").waitFor();
	await show(second);
	await page.locator("#sideHistory").click();
	await page.locator("#sideList button").filter({ hasText: "Interval" }).click();
	assert.equal((await action("sideOpen")).id, original.id);
	await show(done);
	await output.locator("math").waitFor();
	await page.locator("#sideHistory").click();
	await page.locator("#sideList button").filter({ hasText: "Spring" }).click();
	assert.equal((await action("sideOpen")).id, second.id);
	await show(second);
	await page.locator("#sideQuote").getByText("In spring").waitFor();
	assert.equal(await question.inputValue(), second.draft);
	assert.equal(await output.count(), 0);
	await page.setViewportSize({ width: 300, height: 510 });
	await page.emulateMedia({ colorScheme: "dark" });
	await divider.waitFor({ state: "hidden" });
	assert.ok((await panel.boundingBox()).width >= 295);
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth
		&& document.documentElement.scrollHeight <= window.innerHeight));
	await page.locator("#sideNew").click();
	const fresh = await action("sideOpen");
	assert.deepEqual([fresh.index, fresh.quote, fresh.id], [second.index, second.quote, undefined]);
	await page.locator("#sideClose").click();
	assert.equal((await action("sideClose")).id, second.id);
	await show(null);
	await panel.waitFor({ state: "hidden" });
	assert.equal(await page.locator("#question").inputValue(), "Keep this draft");
	await main.locator(".sideOpen").first().click();
	assert.equal((await action("sideOpen")).id, original.id);
	await show(done);
	await output.locator("math").waitFor();
	await page.locator("#sideHistory").click();
	const remove = page.locator("#sideList .row").filter({ hasText: "Spring" }).getByRole("button", { name: "删除这条侧聊" });
	await remove.click();
	await page.locator("#sideList").getByRole("button", { name: "确认删除" }).click();
	assert.equal((await action("sideDelete")).id, second.id);
	await show(done, [{ ...original, quote: "$t^2$", subtitle: "Why squared?" }]);
	await page.locator("#sideHistory").click();
	await page.locator("#sideList").waitFor();
	assert.equal(await page.locator("#sideList .row").count(), 1);
	assert.equal(await page.locator("#sideList math").count(), 1);
	assert.equal(await page.locator("#sideList small").innerText(), "Why squared?");
	await notify({ ...state, busy: false, active: "b", draft: {}, sessions: [{ id: "b", title: "Other", messages: [] }] });
	await panel.waitFor({ state: "hidden" });
	await show(second);
	await notify({ type: "sideDelta", id: second.id, text: "Late token" });
	await page.evaluate(() => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
	assert.ok(await panel.isHidden());
	assert.equal(await main.locator(".sideOpen").count(), 0);
	assert.deepEqual(errors, []);
}

module.exports = checkSideChat;
if (require.main === module) require("./browser.cjs")(checkSideChat);
