/* global window, document */
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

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
		window.releases = 0;
		window.controller = window.SideSelection.mount(messages,
			(index, quote) => window.opened.push({ index, quote }), () => window.releases++);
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

chromium.launch().then(async browser => {
	try {
		await checkSelection(browser);
	}
	finally {
		await browser.close();
	}
});
