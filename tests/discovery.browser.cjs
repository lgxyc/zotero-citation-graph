/* global window, PaperDiscovery */
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { join } = require("node:path");

module.exports = async function discovery(browser) {
	const page = await browser.newPage({ viewport: { width: 465, height: 640 } });
	page.setDefaultTimeout(3500);
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(pathToFileURL("content/graph.html").href + "#full");
	await page.addScriptTag({ path: "src/discovery.js" });
	await page.evaluate(async () => {
		const seed = { id: "1", title: "Glacier survey", libraryID: 1, authors: [], notes: [] };
		const papers = new Map([["1", seed]]);
		const discover = PaperDiscovery.session();
		let requests = 0;
		window.Zotero = {
			Items: { get: () => ({ libraryID: 1, getField: () => "10.9999/ice" }) },
			getMainWindow: () => window,
			launchURL: url => { window.opened = url; },
			HTTP: { async request(_, url, options) {
				const params = new window.URL(url).searchParams;
				if (url.includes("huggingface.co")) {
					const items = ["Glacier <script>", "Ocean", "Geological " + "Survey".repeat(55)].map((title, i) => ({
						paper: { title, summary: "A fictional coastal study.", upvotes: i + 1, id: "2501.1234" + i,
							githubRepo: i ? null : "https://github.com/example/coast" }
					}));
					return { responseText: JSON.stringify(items) };
				}
				if (params.has("search")) {
					if (++requests === 1) return new Promise((_, reject) => options.cancellerReceiver(() => reject(Error())));
					if (requests === 2) throw Object.assign(Error(), { status: 429 });
					if (params.get("cursor") === "*") return { responseText: JSON.stringify({
						results: [{ title: "Autumn", id: "https://openalex.org/W31" }], meta: { next_cursor: "second" }
					}) };
				}
				const first = params.get("filter")?.startsWith("doi:");
				const data = first ? { id: "https://openalex.org/W3", doi: "10.9999/ice" }
					: { id: "https://openalex.org/W32", title: "Winter", referenced_works: ["https://openalex.org/W3"] };
				return { responseText: JSON.stringify({ results: [data] }) };
			} }
		};
		await window.CitationGraphPage.start({
			getGraph: async () => JSON.stringify({ name: "Arctic", groups: [], edges: [], nodes: [seed] }),
			openResearch() {}, log() {}, discover: (kind, arg) => discover(papers, kind, arg)
		});
	});
	await page.locator("#discover").click();
	const dialog = page.locator("#discovery");
	const query = dialog.locator("#query");
	const rows = dialog.locator("article");
	const capture = async name => {
		if (process.env.RESEARCH_EVIDENCE) await page.screenshot({ path: join(process.env.RESEARCH_EVIDENCE, "discovery-" + name + ".png") });
	};
	await dialog.locator("#kind").selectOption("popular");
	await dialog.locator("#period").selectOption("week");
	await query.click();
	await rows.nth(2).waitFor();
	await dialog.locator("#sort").selectOption("votes");
	assert.match(await rows.first().textContent(), /Geological/);
	assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
	await dialog.locator("#code-only").check();
	assert.equal(await rows.count(), 1);
	await rows.first().getByText("GitHub").click();
	assert.equal(await page.evaluate(() => window.opened), "https://github.com/example/coast");
	await rows.first().getByText("阅读 PDF").click();
	assert.equal(await page.evaluate(() => window.opened), "https://arxiv.org/pdf/2501.12340");
	await rows.first().locator("summary").click();
	await capture("rankings");
	await dialog.locator("#kind").selectOption("search");
	await dialog.locator("#keywords").fill("winter");
	await query.click();
	await dialog.locator("#stop").click();
	await dialog.getByText(/已取消/).waitFor();
	await query.click();
	await dialog.getByText(/限额/).waitFor();
	await query.click();
	await rows.first().locator("input").check();
	await dialog.locator("#more").click();
	await rows.nth(1).waitFor();
	assert.ok(await rows.first().locator("input").isChecked());
	assert.ok(await dialog.locator("#more").isHidden());
	await dialog.locator("#lookup").fill("Winter");
	assert.equal(await rows.count(), 1);
	await dialog.locator("#compare").click();
	assert.match(await rows.first().textContent(), /Autumn/);
	await dialog.locator("#compare").click();
	await dialog.locator("#kind").selectOption("recent");
	await query.click();
	await dialog.getByText(/引用了.*Glacier survey/).waitFor();
	assert.match(await dialog.locator("#status").textContent(), /已匹配 1 \/ 1/);
	await capture("citations");
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "detached" });
	assert.deepEqual(errors, []);
};
