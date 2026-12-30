/* global document, window */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

async function checkChatScroll(browser) {
	const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
	page.setDefaultTimeout(3000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(pathToFileURL("content/chat.html").href);
	const notify = data => page.evaluate(data => window.postMessage(data, "*"), data);
	const settle = () => page.evaluate(() => new Promise(resolve =>
		window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
	const text = Array.from({ length: 40 }, (_, i) =>
		"Plot " + i + "." + " Compare winter and spring readings from the next station.".repeat(4)).join("\n\n");
	const messages = [{ role: "user", text: "Explain the measurements." }, { role: "assistant", text }];
	const state = {
		type: "state", title: "Fictional observations", selection: "", active: "a", busy: true,
		sessions: [{ id: "a", title: "Seasons", messages }], models: [{ id: "model" }]
	};
	const thread = { id: "one", index: 1, title: "Plots", quote: "Plot 20.", messages, busy: true };
	const show = side => notify({ type: "sideState", active: "a", sideThreads: [thread], side });
	const main = page.locator("#messages");
	const side = page.locator("#sideMessages");
	const gap = log => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
	const mark = log => log.locator(".assistant p").nth(20).evaluate(p => p.scrollIntoView({ block: "start" }));
	async function checkPosition(...logs) {
		await settle();
		for (const log of logs) {
			const offset = await log.evaluate(el =>
				el.querySelectorAll(".assistant p")[20].getBoundingClientRect().top - el.getBoundingClientRect().top);
			assert.ok(Math.abs(offset) < 2, "Reading position shifted by " + offset + "px");
		}
	}

	await notify(state);
	await main.locator(".assistant p").first().waitFor();
	await page.locator("#question").fill("Line\n".repeat(8));
	await settle();
	assert.ok(await gap(main) < 2);
	await mark(main);
	await page.locator("#latest").waitFor();
	await page.setViewportSize({ width: 450, height: 700 });
	await checkPosition(main);
	// Zotero resizes the host pane before delivering the open/close state.
	await page.setViewportSize({ width: 900, height: 700 });
	await show(thread);
	await side.locator(".assistant p").first().waitFor();
	await checkPosition(main);
	await mark(side);
	await page.locator("#sideLatest").waitFor();
	await notify({ type: "delta", text: "\n\nNew comparison" });
	await notify({ type: "sideDelta", id: thread.id, text: "\n\nNew details" });
	await side.getByText("New details").waitFor();
	await checkPosition(main, side);
	await page.locator("#sideDivider").press("ArrowLeft");
	await checkPosition(main, side);
	await page.locator("#sideExpand").click();
	await checkPosition(side);
	await page.locator("#sideExpand").click();
	await checkPosition(main, side);
	await page.setViewportSize({ width: 310, height: 650 });
	await checkPosition(side);
	await page.locator("#sideLatest").click();
	await settle();
	assert.ok(await gap(side) < 2);
	await show(null);
	await side.waitFor({ state: "hidden" });
	await checkPosition(main);
	await page.locator("#latest").click();
	await settle();
	assert.ok(await gap(main) < 2);

	const paragraph = "One station reported a larger change. ".repeat(280);
	messages[1].text = paragraph + "**Marker** " + paragraph;
	await notify({ ...state, busy: false });
	const marker = main.locator("strong");
	await marker.waitFor();
	await settle();
	await marker.evaluate(node => node.scrollIntoView({ block: "start" }));
	await settle();
	await page.setViewportSize({ width: 730, height: 650 });
	await settle();
	const shift = await marker.evaluate(node => node.getBoundingClientRect().top
		- document.getElementById("messages").getBoundingClientRect().top);
	assert.ok(Math.abs(shift) < 65, "Lost the reading line inside a long paragraph");
	assert.deepEqual(errors, []);
}

module.exports = checkChatScroll;
if (require.main === module) require("./browser.cjs")(checkChatScroll);
