/* global window, document, ChatDock, Notices */
const assert = require("node:assert/strict");

module.exports = async function checkNotices(browser) {
	const page = await browser.newPage({ viewport: { width: 320, height: 400 } });
	await page.clock.install();
	await page.setContent(`<style>:root { color-scheme:light dark } input { position:fixed; bottom:0; width:100%; height:80px }</style><input>`);
	await page.addScriptTag({ path: "src/notices.js" });
	await page.addScriptTag({ path: "src/chat-dock.js" });
	await page.locator("input").focus();
	await page.evaluate(() => {
		window.Zotero_Tabs = { selectedID: "library", selectedType: "library" };
		window.ZoteroPane = { getSelectedItems: () => [] };
		return ChatDock.open(window, { _tabs: new Map() });
	});
	const notice = page.getByRole("status");
	await notice.getByText("请选择一篇论文或 PDF。").waitFor({ timeout: 2000 });
	assert.equal(await notice.getAttribute("aria-live"), "polite");
	assert.equal(await page.evaluate(() => document.activeElement.tagName), "INPUT");
	const bounds = await notice.boundingBox();
	assert.ok(bounds.x > 0 && bounds.x + bounds.width < 320);
	await page.mouse.click(160, bounds.y + bounds.height / 2);
	await page.keyboard.type("test");
	assert.equal(await page.locator("input").inputValue(), "test");
	const background = () => notice.evaluate(el => window.getComputedStyle(el).backgroundColor);
	const light = await background();
	await page.emulateMedia({ colorScheme: "dark" });
	assert.notEqual(await background(), light);
	assert.ok(await notice.evaluate(el => {
		Notices.show(window, "请选择一篇论文或 PDF。");
		return el.isConnected;
	}));
	await page.evaluate(() => Notices.show(window, "<b>Missing</b>".repeat(4)));
	await page.clock.runFor(20);
	assert.equal(await notice.count(), 1);
	assert.equal(await notice.locator("b").count(), 0);
	assert.equal(await notice.evaluate(el => el.scrollWidth <= el.clientWidth), true);
	await page.clock.fastForward(5000);
	assert.equal(await notice.count(), 0);
	assert.ok(await page.evaluate(() => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		Notices.show(window, "Main");
		Notices.show(frame.contentWindow, "Reader");
		const child = frame.contentDocument.querySelector("[role=status]");
		frame.remove();
		return child && !child.parentNode;
	}));
	assert.equal(await notice.count(), 1);
	await page.evaluate(() => {
		Notices.show(window, "Closing");
		Notices.shutdown();
		Notices.show(window, "Late");
	});
	assert.equal(await notice.count(), 0);
};
