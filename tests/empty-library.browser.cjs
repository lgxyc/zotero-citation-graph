const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

module.exports = async function emptyLibrary(browser) {
	const page = await browser.newPage({ viewport: { width: 480, height: 640 } });
	page.setDefaultTimeout(4000);
	await page.goto(pathToFileURL("content/graph.html").href + "#full");
	await page.evaluate(() => globalThis.CitationGraphPage.start({
		getGraph: async () => JSON.stringify({ name: "Empty", groups: [], edges: [], nodes: [] }),
		openResearch() {}, async discover() {}, log() {}
	}));
	await page.locator("#discover").click();
	await page.locator("#discovery").waitFor();
	await page.keyboard.press("Escape");
	await page.locator("#discovery").waitFor({ state: "detached" });
	assert.deepEqual(await page.locator("#research button:visible").allTextContents(), ["文献发现"]);
};
