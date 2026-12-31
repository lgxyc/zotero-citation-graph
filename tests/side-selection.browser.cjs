/* global window, document */
const assert = require("node:assert/strict");

async function checkSelection(browser) {
	const page = await browser.newPage({ viewport: { width: 320, height: 500 } });
	page.setDefaultTimeout(2500);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setContent(`<header></header><div id="messages">
		<div class="user" data-index="0">Question</div>
		<div class="assistant" data-index="1"><p>Read <strong>the theorem</strong> carefully.</p>
			<p id="inline"></p><div id="display"></div></div>
		<div class="assistant" data-index="3">Another answer</div>
	</div><footer></footer>`);
	for (const path of ["content/chat.css", "content/side-selection.css"]) await page.addStyleTag({ path });
	for (const path of ["content/lib/chat/katex.min.js", "content/side-selection.js"]) await page.addScriptTag({ path });
	await page.evaluate(() => {
		const messages = document.getElementById("messages");
		const math = (tex, displayMode) => window.katex.renderToString(tex, { output: "mathml", displayMode });
		document.querySelector("#inline").innerHTML = "Use " + math("x^2", false) + " here.";
		document.querySelector("#display").innerHTML = math("\\frac{a}{b}", true);
		window.opened = [];
		window.quotes = [{ kind: "pdf" }];
		window.releases = 0;
		window.controller = window.SideSelection.mount(messages,
			(index, quote) => window.opened.push({ index, quote }), () => window.releases++, quote => {
				window.quotes.push(quote);
				window.controller.markDraft(window.quotes);
			});
		window.select = (start, end = start) => {
			const range = document.createRange();
			range.selectNodeContents(document.querySelector(start));
			if (end !== start) range.setEndAfter(document.querySelector(end));
			window.getSelection().removeAllRanges();
			window.getSelection().addRange(range);
		};
	});
	const button = page.locator("#sideSelection");
	const select = (start, end) => page.evaluate(([a, b]) => window.select(a, b), [start, end]);
	const open = async quote => {
		await button.click();
		assert.deepEqual(await page.evaluate(() => window.opened.at(-1)), { index: 1, quote });
		await button.waitFor({ state: "hidden" });
	};
	await select("strong");
	await button.waitFor();
	assert.equal(await page.evaluate(() => window.getSelection().toString()), "the theorem");
	assert.ok(await page.evaluate(() => window.controller.holds(document.querySelector(".assistant"))));
	await page.evaluate(() => {
		const messages = document.getElementById("messages");
		messages.replaceChildren(...Array.from(messages.children, child => child.cloneNode(true)));
	});
	await page.waitForFunction(() => window.getSelection().toString() === "the theorem");
	await open("the theorem");
	assert.equal(await page.evaluate(() => window.releases), 1);
	const term = await page.locator("strong").boundingBox();
	await page.mouse.move(term.x + 1, term.y + term.height / 2);
	await page.mouse.down();
	await page.mouse.move(term.x + term.width - 1, term.y + term.height / 2, { steps: 5 });
	assert.equal(await button.isVisible(), false);
	await page.mouse.up();
	await button.waitFor();
	assert.equal(await page.evaluate(() => window.getSelection().toString()), "the theorem");
	await page.keyboard.press("Tab");
	assert.equal(await page.evaluate(() => document.activeElement.id), "sideSelection");
	await page.keyboard.press("Enter");
	assert.equal(await page.evaluate(() => window.opened.length), 2);
	await page.locator("#display math").click();
	await open("$$\\frac{a}{b}$$");
	await select("#inline");
	await open("Use $x^2$ here.");
	await select("#inline mi");
	await open("$x^2$");
	const comment = page.locator("#selectionComment");
	const confirm = page.locator("#confirmSelection");
	const badges = page.locator(".answer-quote-number");
	await select("strong");
	await comment.waitFor();
	assert.ok(!await comment.evaluate(node => node === document.activeElement));
	await comment.fill("取消本次选择");
	await page.keyboard.press("Escape");
	await button.waitFor({ state: "hidden" });
	await select("strong");
	await page.locator("#cancelSelection").click();
	await button.waitFor({ state: "hidden" });
	await select("strong");
	await comment.fill("放弃本次输入");
	await page.locator("footer").click();
	await button.waitFor({ state: "hidden" });
	await select("#inline mi");
	await comment.waitFor();
	assert.equal(await comment.inputValue(), "");
	await confirm.click();
	await select("strong");
	await comment.fill("定义是什么？");
	assert.ok(await page.evaluate(() => window.CSS.highlights.has("pending-quote")));
	await page.evaluate(() => {
		const answer = document.querySelector(".assistant");
		answer.replaceWith(answer.cloneNode(true));
	});
	assert.ok(await comment.evaluate(node => node === document.activeElement));
	await page.keyboard.press("Enter");
	assert.deepEqual(await badges.allTextContents(), ["2", "3"]);
	const badge = await badges.last().boundingBox();
	assert.ok(badge.x + badge.width <= (await page.locator(".assistant").first().boundingBox()).x);
	assert.deepEqual(await page.evaluate(() => window.quotes.slice(1).map(({ index, text, comment }) =>
		[index, text, comment])), [[1, "$x^2$", ""], [1, "the theorem", "定义是什么？"]]);
	assert.equal(await page.evaluate(() => window.CSS.highlights.get("draft-quotes").size), 2);
	assert.ok(!await page.evaluate(() => window.CSS.highlights.has("pending-quote")));
	await page.evaluate(() => {
		const other = document.querySelector(".assistant:last-child");
		other.innerHTML = "<p>the theorem</p><p style='margin-block:800px' id='second'>the theorem</p>";
		document.querySelector("#second").scrollIntoView({ block: "center" });
	});
	await page.evaluate(() => {
		const range = document.createRange();
		range.selectNodeContents(document.querySelector("#second").firstChild);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});
	await confirm.click();
	assert.equal(await page.evaluate(() => window.quotes.at(-1).index), 3);
	await page.evaluate(() => {
		const other = document.querySelector(".assistant:last-child");
		const redraw = other.cloneNode(true);
		redraw.querySelector("#second").textContent += " continues to stream";
		other.replaceWith(redraw);
		document.getElementById("messages").scrollTop = 0;
	});
	await badges.last().waitFor({ state: "hidden" });
	await page.setViewportSize({ width: 280, height: 400 });
	assert.ok(await page.evaluate(() => window.controller.locate(window.quotes.at(-1))));
	await badges.last().waitFor();
	assert.equal(await page.evaluate(() => [...window.CSS.highlights.get("draft-quotes")].at(-1).toString()), "the theorem");
	const second = await page.locator("#second").boundingBox();
	assert.ok(Math.abs(second.y - 200) < 40);
	await page.evaluate(() => {
		document.querySelector("#second").textContent = "a different theorem";
	});
	assert.ok(!await page.evaluate(() => window.controller.locate(window.quotes.at(-1))));
	assert.deepEqual(await badges.allTextContents(), ["2", "3"]);
	await page.evaluate(() => {
		window.controller.markDraft([]);
		document.getElementById("messages").scrollTop = 0;
	});
	assert.equal(await badges.count(), 0);
	assert.ok(!await page.evaluate(() => window.CSS.highlights.has("draft-quotes")));
	await page.emulateMedia({ colorScheme: "dark" });
	await select("strong");
	await button.waitFor();
	await page.keyboard.press("Escape");
	assert.equal(await button.isVisible(), false);
	await select(".user");
	await page.waitForFunction(() => window.getSelection().toString() === "Question");
	assert.equal(await button.isVisible(), false);
	await select("strong", ".assistant:last-child");
	await page.evaluate(() => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
	assert.equal(await button.isVisible(), false);
	await select("strong");
	await button.waitFor();
	await page.evaluate(() => window.getSelection().removeAllRanges());
	await button.waitFor({ state: "hidden" });
	await select("strong");
	await button.waitFor();
	await page.evaluate(() => {
		const answer = document.querySelector(".assistant");
		const other = answer.cloneNode(true);
		other.querySelector("strong").textContent = "other words";
		answer.replaceWith(other);
	});
	await button.waitFor({ state: "hidden" });
	assert.deepEqual(errors, []);
}

module.exports = checkSelection;
if (require.main === module) require("./browser.cjs")(checkSelection);
