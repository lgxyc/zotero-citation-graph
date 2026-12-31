/* global window, document */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

module.exports = async function chatTranscript(browser) {
	const page = await browser.newPage({ viewport: { width: 410, height: 690 } });
	page.setDefaultTimeout(3500);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(pathToFileURL("content/chat.html").href);
	const emit = data => page.evaluate(data => window.dispatchEvent(new window.MessageEvent("message", { data })), data);
	const answer = {
		role: "assistant", text: "**结果** $x^2$ [p. 3]⟦measured value⟧\n\n后续段落",
		sources: [{ title: "Observation", pages: [3], annotationPages: [2, 4], quotes: [{ page: 3, text: "measured value" }] }]
	};
	const turns = [{ role: "user", text: "如何计算？" }, answer];
	const state = { type: "state", active: "a", title: "Sample", models: [{ id: "test" }],
		sessions: [{ id: "a", title: "Calculation", messages: turns }] };
	await emit(state);
	const log = page.locator("#messages");
	const disclosure = log.locator(".sources");
	const citation = log.locator(".assistant [data-page]");
	await citation.focus();
	const preview = page.locator("#citationPreview");
	await preview.waitFor();
	assert.match(await preview.innerText(), /Observation .*p. 3\nmeasured value/);
	await page.keyboard.press("Escape");
	assert.ok(await preview.isHidden());
	assert.equal(await citation.getAttribute("aria-describedby"), null);
	await disclosure.locator("summary").press("Enter");
	assert.match(await disclosure.innerText(), /批注页码 2、4/);
	assert.equal(await disclosure.locator("[data-page]").count(), 1);
	await log.locator("strong").evaluate(node => window.getSelection().selectAllChildren(node));
	await page.locator("#sideSelection").waitFor();
	const original = await log.locator(".user, .assistant, math, .sources, .answer-actions").elementHandles();
	await emit(state);
	assert.ok(await disclosure.evaluate(node => node.open));
	for (const node of original) assert.ok(await node.evaluate(node => node.isConnected));
	assert.equal(await page.evaluate(() => window.getSelection().toString()), "结果");

	answer.sources[0].quotes = [];
	answer.warnings = ["核对引文"];
	await emit(state);
	assert.match(await disclosure.innerText(), /核对引文/);
	assert.ok(await disclosure.evaluate(node => node.open));
	assert.match(await citation.innerText(), /待核对/);
	assert.equal(await page.evaluate(() => window.getSelection().toString()), "结果");

	// The final block may change. An earlier selection should not block the stream.
	await emit({ ...state, busy: true });
	await emit({ type: "delta", text: "继续。" });
	await log.getByText("后续段落继续。").waitFor();
	assert.equal(await page.evaluate(() => window.getSelection().toString()), "结果");
	await log.locator("p").last().evaluate(node => window.getSelection().selectAllChildren(node));
	await page.waitForFunction(() => window.getSelection().toString() === "后续段落继续。");
	await page.evaluate(() => new Promise(resolve => window.requestAnimationFrame(resolve)));
	answer.text += "继续。完成。";
	await emit(state);
	assert.equal(await page.evaluate(() => window.getSelection().toString()), "后续段落继续。");
	await page.evaluate(() => window.getSelection().removeAllRanges());
	await log.getByText("后续段落继续。完成。").waitFor();
	await emit({ type: "delta", text: "过期消息" });
	await emit({ ...state, active: "b", sessions: [{ id: "b", title: "Other", messages: turns }] });
	assert.ok(!await disclosure.evaluate(node => node.open));
	assert.doesNotMatch(await log.innerText(), /过期消息/);

	// Keep both messages and the send button reachable during error recovery.
	await page.setViewportSize({ width: 280, height: 530 });
	const url = await page.evaluate(() => document.createElement("canvas").toDataURL());
	const images = [1, 2, 3, 4].map(page => ({ page, url }));
	const draft = { text: "详细解释\n".repeat(12), images };
	const messages = [{ ...turns[0], images }, answer];
	const error = "连接失败，请检查 Codex 是否可用。".repeat(9);
	await emit({ ...state, error, draft, selection: "测量方法".repeat(60),
		sessions: [{ ...state.sessions[0], messages }], sources: [{ key: "a", title: "山地观测" }] });
	async function checkBounds(log, send) {
		assert.ok(await log.evaluate(node => node.clientHeight >= 80));
		assert.ok(await send.evaluate(node => node.getBoundingClientRect().bottom <= window.innerHeight));
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth
			&& document.documentElement.scrollHeight <= window.innerHeight));
	}
	await checkBounds(log, page.locator("#send"));
	await emit({ type: "sideState", active: "a", side: {
		id: "one", index: 1, title: "Interval", quote: "$x^2$", messages: [answer], error, draft: draft.text
	} });
	await page.locator("#sideImageChoice summary").click();
	await checkBounds(page.locator("#sideMessages"), page.locator("#sideSend"));
	assert.deepEqual(errors, []);
};
