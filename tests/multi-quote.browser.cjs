/* global document, window */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

async function checkMultiQuote(browser) {
	const page = await browser.newPage({ viewport: { width: 302, height: 520 } });
	page.setDefaultTimeout(3000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.addInitScript(() => {
		window.actions = [];
		window.addEventListener("message", ({ data }) => {
			if (data.type === "chat") window.actions.push(data);
		});
	});
	await page.goto(pathToFileURL("content/chat.html").href);
	const action = async name => {
		await page.waitForFunction(name => window.actions.at(-1)?.action === name, name);
		return page.evaluate(() => window.actions.at(-1));
	};
	const messages = [{ role: "user", text: "Question" }, { role: "assistant", text: "A **river** flows." }];
	const state = { type: "state", title: "River", selection: "", active: "a",
		sessions: [{ id: "a", title: "First", messages }, { id: "b", title: "Second", messages: [] }],
		models: [{ id: "model", efforts: ["low"] }], draft: { text: "Original", quotes: [] } };
	const render = async patch => {
		await page.evaluate(data => window.postMessage(data, "*"), { ...state, ...patch });
	};
	await render();
	const input = page.locator("#question");
	await input.fill("Compare");
	await action("draft");
	const pdf = { id: "p", kind: "pdf", text: "One long passage ".repeat(12), comment: "", position: { pageIndex: 3 } };
	state.draft.quotes.push(pdf);
	await render();
	const row = page.locator(".draft-quote");
	await row.waitFor();
	assert.equal(await input.inputValue(), "Compare");
	assert.equal(await page.evaluate(() => document.activeElement.id), "question");
	const bold = page.locator(".assistant strong");
	await bold.selectText();
	await page.locator("#selectionComment").fill("A question");
	await page.locator("#confirmSelection").click();
	const { id, quote } = await action("quoteAnswer");
	assert.equal(id, "a");
	assert.equal(quote.text, "river");
	assert.equal(quote.comment, "A question");
	state.draft.quotes.push({ id: "a1", ...quote });
	await render();
	await row.nth(1).waitFor();
	assert.deepEqual(await page.locator(".answer-quote-number").allTextContents(), ["2"]);
	assert.equal(await page.evaluate(() => window.actions.some(m => m.action === "ask")), false);
	const first = row.first();
	const preview = first.locator(".quote-preview");
	const folded = (await preview.boundingBox()).height;
	await preview.click();
	assert.ok((await preview.boundingBox()).height > folded);
	await preview.click();
	await first.locator(".quote-locate").click();
	assert.equal((await action("quoteLocate")).quoteId, "p");
	await first.locator(".quote-edit").click();
	await first.locator("input").fill("How far?");
	await first.locator("input").press("Enter");
	assert.equal((await action("quoteEdit")).comment, "How far?");
	pdf.comment = "How far?";
	await render();
	await page.getByText("How far?", { exact: true }).waitFor();
	await first.locator(".quote-edit").click();
	await first.locator("input").fill("discard");
	await first.locator("input").press("Escape");
	await first.locator(".quote-remove").click();
	assert.equal((await action("quoteRemove")).quoteId, "p");
	state.draft.quotes.shift();
	await render();
	await page.waitForFunction(() => document.querySelector(".answer-quote-number")?.textContent === "1");
	await row.locator(".quote-locate").click();
	assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
	await render({ active: "b", draft: { text: "Other" } });
	await row.waitFor({ state: "hidden" });
	assert.equal(await page.locator(".answer-quote-number").count(), 0);
	assert.equal(await input.inputValue(), "Other");
	await render();
	await row.waitFor();
	await input.fill("");
	await page.locator("#send").click();
	assert.match((await action("ask")).question, /按编号/);
	state.draft.quotes[0].comment = "A question ".repeat(35);
	messages.push({ role: "user", text: "Compare", context: state.draft }, { role: "assistant", text: "Done" });
	await render({ draft: undefined });
	await row.waitFor({ state: "hidden" });
	assert.equal(await page.locator(".answer-quote-number").count(), 0);
	assert.match(await page.locator(".sent-quote").textContent(), /A question.*river/);
	const label = page.locator(".sent-quote summary");
	await label.click();
	assert.ok(await label.evaluate(el => el.scrollWidth <= el.clientWidth));
	await label.click();
	// Closing Markdown changes the DOM but must keep the selected occurrence.
	messages.push({ role: "user", text: "Continue" }, { role: "assistant", text: "river and **river", interrupted: true });
	await render({ busy: true, draft: undefined });
	await page.getByText("river and **river", { exact: true }).waitFor();
	await page.locator(".assistant").last().evaluate(answer => {
		const node = answer.querySelector("p").firstChild;
		const range = document.createRange();
		range.setStart(node, node.length - 5);
		range.setEnd(node, node.length);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});
	await page.locator("#confirmSelection").click();
	const streamed = (await action("quoteAnswer")).quote;
	await render({ busy: true, draft: { quotes: [{ ...streamed, id: "stream" }] } });
	await page.locator(".answer-quote-number").waitFor();
	await page.evaluate(() => window.postMessage({ type: "delta", text: "** flows past another river." }, "*"));
	await page.locator(".assistant").last().locator("strong").waitFor();
	await row.locator(".quote-locate").click();
	assert.equal(await page.locator("#error").textContent(), "");
	assert.ok(await page.evaluate(() => {
		const [range] = window.CSS.highlights.get("draft-quotes");
		return range.toString() === "river" && range.startContainer.parentElement.tagName === "STRONG";
	}));
	assert.deepEqual(errors, []);
}

module.exports = checkMultiQuote;
if (require.main === module) require("./browser.cjs")(checkMultiQuote);
