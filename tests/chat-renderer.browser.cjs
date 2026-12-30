/* global window, document */
const assert = require("node:assert/strict");

async function checkChatRenderer(browser) {
	const page = await browser.newPage();
	await page.setContent("<article></article><aside></aside>");
	for (const path of ["content/lib/chat/markdown-it.min.js", "content/paper-markdown.js", "content/lib/chat/katex.min.js"])
		await page.addScriptTag({ path });
	await page.evaluate(() => {
		const parser = window.paperMarkdown();
		window.paperMarkdown = () => parser;
	});
	await page.addScriptTag({ path: "content/chat-renderer.js" });
	const mismatch = await page.evaluate(() => {
		const { renderAnswer } = window.ChatRenderer;
		const parser = window.paperMarkdown();
		const node = document.querySelector("article");
		const fresh = document.createElement("div");
		const examples = [
			"# 结果\n\n一段 $x$。\n\n另一段\n\n1. **第一点**\n2. 第二点\n   - 子项\n\n3. 第三点\n\n结论",
			"A\r\n\r\nB\r\n\r\nC\r\n\r\n- D\r\n- E\r\n\r\n1. F\r\n\r\n2. G",
			"段落\n\n$$\nf(x)\n=\n\nx^2\n\n+ 1\n\n$$ [p. 5]\n\n\\[\n\\frac{a}{b}\n\\] [p. 8]⟦原文⟧",
			"段落\n\n\\[\ny\n=\n\n1\n\n+ 2\n\n\\]\n\n标题\n===\n\n> 解释\n> \n> $x$",
			"段落\n\nB\n\nC\n#x\n\n---\n\n| 变量 | 值 |\n| --- | --- |\n| $x$ | 12 |\n\n- 解释",
			"说明\n\n~~~\n$$\n\n---\n\n[p. 2]\n~~~\n\n    代码\n\n    $x$\n\n文字",
			"引文 [p. 1]⟦<img src=x> & \"⟧\n\n[ref]: https://example.invalid\n\n第二段\n\n[ref]",
			"**替换** [S2 p. 2]⟦引文⟧\n\n<p>字面文本</p>\n\n![](https://example.invalid)\n\n$\\href{https://example.invalid}{x}$"
		];
		for (const text of examples) {
			for (let length = 0; length <= text.length; length++) {
				const prefix = text.slice(0, length);
				renderAnswer(node, prefix);
				fresh.innerHTML = parser.render(prefix);
				if (node.innerHTML !== fresh.innerHTML)
					return { prefix, expected: fresh.innerHTML, actual: node.innerHTML };
			}
		}
		return null;
	});
	assert.equal(mismatch, null, JSON.stringify(mismatch));
	assert.equal(await page.locator("article a, article img, article script").count(), 0);

	const results = await page.evaluate(() => {
		const { renderAnswer } = window.ChatRenderer;
		const node = document.querySelector("article");
		const side = document.querySelector("aside");
		const parser = window.paperMarkdown();
		const lengths = [];
		const parse = parser.parse.bind(parser);
		parser.parse = (text, env) => {
			lengths.push(text.length);
			return parse(text, env);
		};
		let renders = 0;
		const render = window.katex.renderToString;
		window.katex.renderToString = (...args) => {
			renders++;
			return render(...args);
		};
		const text = "**保留** $x$ [p. 1]⟦依据⟧\n\n中间段落\n\n末段";
		renderAnswer(node, text);
		const first = node.firstChild;
		const formula = first.querySelector("math");
		const button = first.querySelector("button");
		const range = document.createRange();
		range.selectNodeContents(first.querySelector("strong"));
		window.getSelection().addRange(range);
		renderAnswer(side, text.split("\n")[0]);
		const sideFirst = side.firstChild;
		renderAnswer(side, text);
		renderAnswer(node, text + "追加");
		renderAnswer(side, text + "侧聊");
		const completed = text + "追加";
		const states = [];
		for (const sources of [[{ pages: [1] }], [{ pages: [2] }], [{ pages: [1], quotes: [{ page: 1, text: "依据" }] }], []]) {
			renderAnswer(node, completed, sources);
			states.push([node.querySelector("button") === button, node.querySelector("p").textContent.split("[")[1]]);
		}
		const stable = first === node.firstChild && sideFirst === side.firstChild && formula === node.querySelector("math");
		const selection = window.getSelection().toString();
		const parsed = lengths.slice();
		const calls = renders;
		renderAnswer(node, "前缀\n\n[p. 1] [S2 p. 2] [S3 p. 1]", [{ pages: [1] }, { pages: [2] }]);
		const pages = Array.from(node.querySelectorAll("[data-page]"), b => b.dataset.page);
		window.katex.renderToString = () => { throw Error("Unavailable"); };
		renderAnswer(node, "$x$ <img>");
		const fallback = node.textContent;
		window.katex.renderToString = render;
		renderAnswer(node, "$x$ <img>");
		return { stable, selection, parsed, calls, states, pages, fallback, recovered: !!node.querySelector("math") && !node.querySelector("img") };
	});
	assert.ok(results.stable);
	assert.equal(results.selection, "保留");
	assert.equal(results.calls, 2);
	assert.equal(results.parsed.length, 5);
	assert.ok(results.parsed[3] < results.parsed[0] && results.parsed[4] < results.parsed[2]);
	assert.deepEqual(results.states, [[true, "p. 1] 待核对"], [false, "p. 1]（未匹配来源）"], [true, "p. 1]"], [true, "p. 1]"]]);
	assert.deepEqual(results.pages, ["2"]);
	assert.equal(results.fallback, "$x$ <img>");
	assert.ok(results.recovered);
}

module.exports = checkChatRenderer;
if (require.main === module) require("./browser.cjs")(checkChatRenderer);
