/* global window, document, DataTransfer, ClipboardEvent */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

async function checkChat(browser) {
	const page = await browser.newPage({ viewport: { width: 450, height: 760 } });
	page.setDefaultTimeout(3000);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.addInitScript(() => {
		window.actions = [];
		Object.defineProperty(window.navigator, "clipboard", { value: undefined });
		document.execCommand = command => {
			if (command !== "copy") return false;
			window.copied = document.activeElement.value;
			return true;
		};
		window.addEventListener("message", ({ data }) => {
			if (data.type === "chat") window.actions.push(data);
		});
	});
	await page.goto(pathToFileURL("content/chat.html").href);
	async function action(name) {
		await page.waitForFunction(name => window.actions.at(-1)?.action === name, name);
		return page.evaluate(() => window.actions.at(-1));
	}
	const notify = data => page.evaluate(data => window.postMessage(data, "*"), data);
	await action("ready");
	const state = {
		type: "state", title: "Example Paper", selection: "Selected passage", busy: false, active: "a",
		sessions: [{ id: "a", title: "A", messages: [] }, { id: "b", title: "B", messages: [] }],
		models: [{ id: "other", supportsImages: false, efforts: ["low"], defaultEffort: "low" },
			{ id: "test", efforts: ["low", "high"], defaultEffort: "low" }],
		preferredModel: "test", preferredEffort: "high"
	};
	await page.setViewportSize({ width: 280, height: 530 });
	await page.emulateMedia({ colorScheme: "dark" });
	await notify({ ...state, selection: state.selection.repeat(40) });
	const passage = page.locator("#passage");
	await passage.waitFor();
	const folded = await passage.boundingBox();
	await page.locator("#toggleSelection").press("Enter");
	assert.ok((await passage.boundingBox()).height > folded.height);
	assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth
		&& document.querySelector("#send").getBoundingClientRect().bottom <= window.innerHeight));
	await notify(state);
	await page.getByText("Selected passage", { exact: true }).waitFor();
	assert.equal(await page.locator("#toggleSelection").getAttribute("aria-expanded"), "false");
	assert.equal(await page.locator("#settings").textContent(), "test");
	await page.emulateMedia({ colorScheme: "light" });
	await page.setViewportSize({ width: 450, height: 760 });
	assert.deepEqual(await page.locator(".empty button").allTextContents(), ["解释选文", "梳理符号"]);
	await page.getByRole("button", { name: "解释选文" }).click();
	assert.match(await page.locator("#question").inputValue(), /选文/);
	assert.match((await action("draft")).text, /选文/);
	assert.deepEqual(await page.evaluate(() => window.actions.map(item => item.action)), ["ready", "draft"]);
	assert.equal(await page.locator("#model").inputValue(), "test");
	assert.equal(await page.locator("#effort").inputValue(), "high");
	assert.equal(await page.locator("#session").isVisible(), false);
	assert.equal(await page.locator("#model").isVisible(), false);
	assert.doesNotMatch(await page.locator("body").innerText(), /本机 Codex|Codex 云端/);
	await page.locator("#history").click();
	await page.locator("#historyTools .more").click();
	await page.locator("#exportSession").click();
	assert.equal((await action("exportSession")).id, "a");
	await page.locator("#history").click();
	await page.locator("#rename").click();
	await page.locator("#renameTitle").fill("  New title ");
	await page.locator("#renameTitle").press("Enter");
	assert.equal((await action("rename")).title, "New title");
	await page.locator("#clearSelection").click();
	await action("clearSelection");
	await notify({ ...state, selection: "" });
	await page.getByRole("button", { name: "概括主要贡献" }).click();
	assert.match(await page.locator("#question").inputValue(), /主要贡献/);
	await page.locator("#new").click();
	await action("new");
	await page.locator("#history").click();
	await page.locator("#session").selectOption("b");
	assert.equal((await action("switch")).id, "b");
	await page.locator("#settings").click();
	const settingsPanel = page.locator("#settingsPanel");
	assert.doesNotMatch(await settingsPanel.innerText(), /本机 Codex|云端/);
	assert.deepEqual(await settingsPanel.locator("label > select, label > input").evaluateAll(
		controls => controls.map(control => control.id)), ["model", "effort"]);
	await page.locator("#effort").selectOption("high");
	assert.doesNotMatch(await settingsPanel.innerText(), /使用全文|阅读范围/);
	await page.keyboard.press("Escape");
	assert.equal(await page.locator("#settingsPanel").isVisible(), false);
	const input = page.locator("#question");
	await input.fill("Question");
	const height = await input.evaluate(el => el.clientHeight);
	await input.fill("Question\n".repeat(8));
	assert.ok(await input.evaluate(el => el.clientHeight) > height);
	await input.fill("Question");
	await input.press("Shift+Enter");
	assert.equal(await input.inputValue(), "Question\n");
	await input.press("Enter");
	assert.deepEqual(await action("ask"), {
		type: "chat", action: "ask", id: "a", question: "Question", model: "test", effort: "high"
	});
	state.sessions[0].messages.push({ role: "user", text: "Question" });
	await notify({ ...state, busy: true });
	await page.locator("#stop").waitFor();
	assert.equal(await page.locator("#session").isDisabled(), true);
	await notify({ type: "delta", text: "**Answer** $x^2$ and \\(y\\) [p." });
	await notify({ type: "delta", text: " 3] <img src=x> ![image](https://example.invalid) `[p. 8]`" });
	await page.locator("[data-page]").click();
	assert.equal((await action("page")).page, 3);
	assert.equal(await page.locator(".assistant strong").textContent(), "Answer");
	assert.equal(await page.locator("math").count(), 2);
	assert.equal(await page.locator(".assistant img, .assistant a").count(), 0);
	await notify({ type: "delta", text: ' [p. 3]⟦The "winter" signal is ' });
	await notify({ type: "delta", text: 'turquoise.⟧ [p. 3]⟦A different passage <img src=x> & text.⟧' });
	const citations = page.locator("[data-page]");
	await citations.nth(1).click();
	await page.waitForFunction(() => window.actions.at(-1)?.quote === 'The "winter" signal is turquoise.');
	await citations.nth(2).click();
	await page.waitForFunction(() => window.actions.at(-1)?.quote === "A different passage <img src=x> & text.");
	assert.equal(await page.locator(".assistant img").count(), 0);
	assert.doesNotMatch(await page.locator(".assistant").innerText(), /turquoise|⟦/);
	const equation = [
		"更新公式", "\\[", "w^{r+1}", "=", "\\sum_{s\\in P^r}",
		"\\frac{n_s}{\\sum_{j\\in P^r}n_j}w_s^r.", "\\] [p. 5] [p. 6]"
	].join("\n");
	await notify({ type: "delta", text: "\n\n" + equation.split("=")[0] + "=" });
	await notify({ type: "delta", text: equation.split("=")[1] });
	await page.locator('[data-page="6"]').waitFor();
	assert.equal(await page.locator(".assistant h1").count(), 0);
	assert.equal(await page.locator("math mfrac").count(), 1);
	await page.locator("#stop").click();
	await action("stop");
	const restored = [
		equation, "$$", "\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}", "\\tag{5}", "$$",
		"\\[", "f(x)", "=", "\\begin{cases}x & x>0\\\\0 & x\\le 0\\end{cases}", "\\]",
		"", "Heading", "===", "~~~", equation, "~~~"
	].join("\n");
	await notify({ ...state, sessions: [{ id: "a", title: "A", messages: [{ role: "assistant", text: restored }] }] });
	await page.locator("pre code").waitFor();
	assert.equal(await page.locator("math[display=block]").count(), 3);
	assert.equal(await page.locator("math mtext").filter({ hasText: "(5)" }).count(), 1);
	assert.equal(await page.locator(".assistant h1").textContent(), "Heading");
	assert.equal(await page.locator(".assistant [data-page]").count(), 2);
	assert.equal(await page.locator("pre code").textContent(), equation + "\n");
	const formula = "x_{123}+".repeat(25) + "1";
	const columns = Array(8).fill("监测点温度").join("|");
	const wide = [
		"Inline $" + formula + "$ end.", "", "$$" + formula + "$$", "",
		"~~~", "y".repeat(250), "~~~", "", "https://example.invalid/" + "a".repeat(300), "",
		columns, Array(8).fill("---").join("|"), columns
	].join("\n");
	await notify({ ...state, sessions: [{ id: "a", title: "A", messages: [{ role: "assistant", text: wide }] }] });
	await page.locator(".assistant table").waitFor();
	for (const width of [450, 280]) {
		await page.setViewportSize({ width, height: 760 });
		await page.emulateMedia({ colorScheme: width === 280 ? "dark" : "light" });
		for (const selector of ["#messages", ".assistant", ".assistant p:last-of-type"]) {
			assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth), selector);
		}
		const regions = page.locator(".assistant :is(pre,table,.katex)");
		assert.equal(await regions.count(), 4);
		assert.ok(await regions.evaluateAll(nodes => nodes.every(el => {
			el.scrollLeft = el.scrollWidth;
			return el.scrollLeft > 0 && el.scrollHeight <= el.clientHeight;
		})));
	}
	await page.setViewportSize({ width: 450, height: 760 });
	await page.emulateMedia({ colorScheme: "light" });
	await notify({ ...state, error: "已停止生成" });
	await page.locator("#error").waitFor();
	assert.equal(await page.locator("#effort").inputValue(), "high");
	state.sessions[0].messages.push({ role: "assistant", text: "**Test** $x$ [p. 1]⟦A source sentence.⟧" });
	await notify(state);
	await page.locator(".copy").click();
	assert.equal(await page.evaluate(() => window.copied), "**Test** $x$ [p. 1]");
	assert.equal(await page.locator(".clipboard-source").count(), 0);
	assert.doesNotMatch(await page.locator("#messages").innerText(), /ChatGPT/);
	const count = await page.evaluate(() => window.actions.length);
	await page.locator(".reuse").click();
	assert.equal(await input.inputValue(), "Question");
	assert.equal((await action("draft")).text, "Question");
	assert.equal(await page.evaluate(() => window.actions.length), count + 1);
	assert.equal(await page.locator("#capture").isDisabled(), true);
	await notify({ ...state, canCapture: true });
	await page.locator("#capture").click();
	await action("capture");
	const image = await page.evaluate(() => ({ url: document.createElement("canvas").toDataURL(), page: 3, rect: [20, 10, 300, 200] }));
	await notify({ type: "capture", image });
	const thumbnails = page.locator("#attachments img");
	await thumbnails.first().waitFor();
	assert.match(await thumbnails.first().getAttribute("alt"), /3/);
	await input.fill("");
	await page.locator("#settings").click();
	await page.locator("#model").selectOption("other");
	assert.equal(await page.locator("#send").isDisabled(), true);
	assert.equal(await page.locator("#imageWarning").isVisible(), true);
	await page.locator("#model").selectOption("test");
	await page.keyboard.press("Escape");
	assert.equal(await page.locator("#send").isEnabled(), true);
	assert.equal(await thumbnails.count(), 1);
	await input.evaluate(async node => {
		const canvas = document.createElement("canvas");
		canvas.width = 3000;
		const blob = await new Promise(resolve => canvas.toBlob(resolve));
		const clipboardData = new DataTransfer();
		clipboardData.items.add(new File([blob], "shot.png", { type: "image/png" }));
		node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
	});
	await thumbnails.nth(1).waitFor();
	assert.equal(await thumbnails.nth(1).evaluate(async el => { await el.decode(); return el.naturalWidth; }), 2048);
	await notify({ type: "capture", image });
	await page.locator("#attachments .remove-image").last().click();
	await input.press("Enter");
	const withImages = await action("ask");
	assert.ok(withImages.question.length);
	assert.equal(withImages.images.length, 2);
	assert.deepEqual(withImages.images[0], image);
	assert.match(withImages.images[1].url, /^data:image\/png;base64,/);
	assert.equal(await thumbnails.count(), 0);
	await notify({ ...state, sessions: [{ id: "a", title: "A", messages: [
		{ role: "user", text: withImages.question, images: withImages.images }
	] }] });
	await page.locator(".image-page").first().click();
	assert.deepEqual(await action("imagePage"), { type: "chat", action: "imagePage", index: 0, imageIndex: 0 });
	await page.locator(".user img").first().click();
	await page.locator("#preview img").waitFor();
	await page.keyboard.press("Escape");
	await page.locator("#preview").waitFor({ state: "hidden" });
	await page.setViewportSize({ width: 280, height: 530 });
	await page.emulateMedia({ colorScheme: "dark" });
	const quotes = page.getByRole("button", { name: /^引用第/ });
	assert.equal(await quotes.count(), 2);
	const badge = await page.locator(".image-page").boundingBox();
	assert.ok(badge.y + badge.height <= (await quotes.first().boundingBox()).y);
	await input.fill("New topic");
	await quotes.last().click();
	await page.waitForFunction(() => window.actions.at(-1)?.images?.length === 1);
	assert.deepEqual((await action("draft")).images, [withImages.images[1]]);
	await quotes.first().press("Enter");
	await page.waitForFunction(() => window.actions.at(-1)?.images?.length === 2);
	await quotes.first().click();
	assert.ok(await input.evaluate(el => el === document.activeElement));
	assert.equal(await input.inputValue(), "New topic");
	assert.equal(await thumbnails.count(), 2);
	assert.deepEqual((await action("draft")).images, [withImages.images[1], image]);
	await thumbnails.last().click();
	await page.locator("#preview[open] img").waitFor();
	assert.equal(await page.locator("#preview img").getAttribute("src"), image.url);
	await page.keyboard.press("Escape");
	await page.locator(".remove-image").first().click();
	await input.press("Enter");
	assert.deepEqual((await action("ask")).images, [image]);
	await quotes.first().click();
	await page.locator(".remove-image").click();
	await page.waitForFunction(() => window.actions.at(-1)?.images?.length === 0);
	assert.deepEqual((await action("draft")).images, []);
	assert.equal(await page.locator(".user img").count(), 2);
	await input.fill("Text only");
	await input.press("Enter");
	assert.equal((await action("ask")).images, undefined);
	for (let i = 0; i < 5; i++) await notify({ type: "capture", image });
	await page.locator("#error").waitFor();
	await quotes.last().click();
	assert.match(await page.locator("#error").textContent(), /最多添加 4 张/);
	assert.equal(await thumbnails.count(), 4);
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
	await notify({ ...state, active: "b" });
	await thumbnails.first().waitFor({ state: "detached" });
	assert.equal(await page.locator("#send").isDisabled(), true);
	await page.emulateMedia({ colorScheme: "dark" });
	await notify({ ...state, title: "A long paper title ".repeat(15), sessions: [
		{ id: "a", title: "Discussion", messages: [
			{ role: "user", text: "Question" },
			{ role: "assistant", text: "A long answer. ".repeat(500) }
		] }
	] });
	const messages = page.locator("#messages");
	await page.waitForFunction(() => document.querySelector(".assistant")?.textContent.length > 3000);
	await messages.evaluate(el => { el.scrollTop = 0; });
	const latest = page.locator("#latest");
	await latest.waitFor();
	const [log, settings, down] = await Promise.all([messages, page.locator("#settings"), latest].map(el => el.boundingBox()));
	assert.ok(log.y + log.height <= down.y);
	assert.ok(settings.x + settings.width <= down.x && settings.y === down.y);
	await latest.click();
	await page.waitForFunction(() => {
		const el = document.getElementById("messages");
		return el.scrollHeight - el.scrollTop - el.clientHeight < 5;
	});
	for (const [trigger, panel] of [["#settings", "#settingsPanel"], ["#history", "#historyPanel"]]) {
		await page.locator(trigger).click();
		const bounds = await page.locator(panel).boundingBox();
		assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 280 && bounds.y >= 0 && bounds.y + bounds.height <= 530);
		await page.keyboard.press("Escape");
	}
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
	await notify({ ...state, active: "b", draft: { text: "Unsaved", images: [image] },
		floating: true, alwaysOnTop: true, memory: "Short summary",
		sessions: [state.sessions[0], { id: "b", title: "A long title ".repeat(10), pinned: true, messages: [
			{ role: "user", text: "Original", context: { options: { range: "abstract" } } },
			{ role: "assistant", text: "Result **is** clear [S2 p. 4]⟦Second source <b>sentence</b>⟧", sources: [
				{ title: "First", pages: [3] },
				{ title: "Second", pages: [4], excerpts: [{ page: 4, text: "An excerpt" }] }
			] }
		] }]
	});
	await page.locator("#alwaysOnTop").waitFor();
	assert.equal(await input.inputValue(), "Unsaved");
	assert.equal(await thumbnails.count(), 1);
	assert.equal(await page.locator("#alwaysOnTop").getAttribute("aria-pressed"), "true");
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
	await page.locator("#alwaysOnTop").click();
	await action("alwaysOnTop");
	await page.locator("#float").click();
	await action("float");
	await page.locator("#history").click();
	assert.ok(await page.locator("#historyPanel").evaluate(node => node.scrollWidth <= node.clientWidth));
	assert.equal(await page.locator("#session optgroup").first().getAttribute("label"), "置顶");
	await page.locator("#searchHistory").fill("Result");
	assert.equal((await action("searchHistory")).query, "Result");
	await notify({ type: "historyResults", query: "Result", ids: ["b"] });
	await notify({ type: "historyResults", query: "Res", ids: [] });
	await page.waitForFunction(() => document.querySelector("#session").options.length === 1);
	assert.equal(await page.locator("#session").inputValue(), "b");
	await page.locator("#pin").click();
	assert.equal((await action("pin")).id, "b");
	await page.locator("#historyTools .more").click();
	await page.locator("#deleteSession").click();
	await page.locator("#cancelDelete").click();
	await page.keyboard.press("Escape");
	const source = page.locator(".assistant [data-page]");
	await source.hover();
	await page.locator("#citationPreview").waitFor();
	assert.match(await page.locator("#citationPreview").innerText(), /Second source <b>sentence/);
	assert.equal(await page.locator("#citationPreview b").count(), 0);
	await source.click();
	assert.deepEqual(await action("page"), { type: "chat", action: "page", index: 1, source: 2, page: 4,
		quote: "Second source <b>sentence</b>" });
	await page.locator(".sources summary").click();
	assert.match(await page.locator(".sources").innerText(), /An excerpt/);
	await page.locator(".answer-actions .more").click();
	await page.locator(".retry").click();
	assert.equal((await action("retry")).index, 1);
	await page.locator(".answer-actions .more").click();
	await page.locator(".branch").click();
	assert.equal((await action("branch")).index, 1);
	await page.locator(".assistant p").evaluate(node => {
		const range = document.createRange();
		range.selectNodeContents(node.firstChild);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});
	await page.locator(".note").click();
	assert.equal((await action("note")).selection.trim(), "Result");
	await page.locator(".assistant p").evaluate(node => {
		const range = document.createRange();
		range.setStart(node.firstChild, 0);
		range.setEnd(node.childNodes[2], 6);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
	});
	await page.locator(".note").click();
	await page.waitForFunction(() => window.actions.filter(item => item.action === "note").length === 2);
	assert.equal((await action("note")).selection, "Result **is** clear");
	await page.locator(".reuse").click();
	assert.equal((await action("draft")).task, undefined);
	const cancelTask = page.getByRole("button", { name: "取消本次任务" });
	assert.equal(await cancelTask.count(), 0);
	const saved = await input.inputValue();
	await page.locator(".revise").click();
	await page.locator("#cancelRevision").click();
	assert.equal(await input.inputValue(), saved);
	assert.equal(await thumbnails.count(), 1);
	await page.locator(".revise").click();
	assert.equal(await input.inputValue(), "Original");
	assert.equal(await cancelTask.count(), 0);
	await input.fill("Updated");
	await input.press("Enter");
	const revision = await action("ask");
	assert.equal(revision.editIndex, 0);
	assert.equal(revision.task, undefined);
	await notify({ type: "restoreDraft", draft: { text: "Updated", editIndex: 0 } });
	await page.locator("#revision").waitFor();
	assert.equal(await input.inputValue(), "Updated");
	await page.locator("#cancelRevision").click();
	assert.equal(await input.inputValue(), "");
	await page.locator("#close").click();
	await action("close");
	assert.deepEqual(errors, []);
}

module.exports = checkChat;
if (require.main === module) require("./browser.cjs")(checkChat);
