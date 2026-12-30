/* global window, document */
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

module.exports = async function noteSelections(browser) {
	const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
	page.setDefaultTimeout(3000);
	await page.goto(pathToFileURL("content/chat.html").href);
	const list = "- **First** result.\n- Second result.";
	const paragraph = "First sentence [p. 1]⟦The first was active.⟧ and next.";
	const answer = { role: "assistant", text: ["Before.", "- Omitted\n" + list + "\n- Omitted too", paragraph, "After."].join("\n\n"),
		sources: [{ title: "Paper", key: "FIRST", pages: [1], quotes: [{ page: 1, text: "The first was active." }] }] };
	await page.evaluate(answer => {
		window.saved = [];
		window.addEventListener("message", ({ data }) => {
			if (data.action === "note" || data.action === "sideNote") window.saved.push(data);
		});
		window.postMessage({ type: "state", active: "a", title: "Fiction", models: [],
			sessions: [{ id: "a", title: "A", messages: [answer] }], sideThreads: [] }, "*");
		window.postMessage({ type: "sideState", active: "a", sideThreads: [],
			side: { id: "one", title: "Side", index: 0, messages: [answer] } }, "*");
	}, answer);
	const cases = {
		items: list,
		paragraph,
		partial: "sentence [p. 1]⟦The first was active.⟧ and",
		end: "sentence [p. 1]⟦The first was active.⟧",
		word: "Second"
	};
	for (const [area, action] of [["#messages", "note"], ["#sideMessages", "sideNote"]]) {
		const log = page.locator(area);
		for (const [selection, expected] of Object.entries(cases)) {
			await log.locator(".assistant").evaluate((node, selection) => {
				const range = document.createRange();
				const items = node.querySelectorAll("li");
				const p = node.querySelector("[data-page]").parentElement;
				if (selection === "items") {
					range.setStart(items[1].querySelector("strong").firstChild, 0);
					range.setEnd(items[2].firstChild, items[2].firstChild.length);
				}
				else if (selection === "word") {
					range.setStart(items[2].firstChild, 0);
					range.setEnd(items[2].firstChild, 6);
				}
				else if (selection === "paragraph") range.selectNodeContents(p);
				else {
					range.setStart(p.firstChild, 6);
					if (selection === "partial") range.setEnd(p.lastChild, 4);
					else range.setEndAfter(p.querySelector("button"));
				}
				window.getSelection().removeAllRanges();
				window.getSelection().addRange(range);
				window.saved = [];
			}, selection);
			if (process.env.RESEARCH_EVIDENCE && ["items", "paragraph"].includes(selection))
				await page.screenshot({ path: join(process.env.RESEARCH_EVIDENCE, action + "-" + selection + ".png") });
			await log.locator(".note").click();
			await page.waitForFunction(() => window.saved.length || document.querySelector("#error").textContent);
			const saved = await page.evaluate(() => window.saved.map(({ action, selection }) => [action, selection]));
			assert.deepEqual(saved, [[action, expected]], area + " " + selection);
		}
	}
};
