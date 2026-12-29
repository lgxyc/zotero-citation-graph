/* global window, document */
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

async function testLayout(browser) {
	const page = await browser.newPage({ viewport: { width: 1200, height: 780 } });
	page.setDefaultTimeout(3000);
	await page.setContent(`<style>
		:root { --sidebar-width:240px; --bottom-placeholder-height:16px }
		body { margin:0 }
		#split-view,.split-view { position:absolute; inset:41px 0 16px; display:flex }
		body.sidebar-open :is(#split-view,.split-view) { inset-inline-start:var(--sidebar-width) }
		iframe { border:none; width:100%; height:100% }
	</style>
	<div class="split-view"></div><div id="split-view"><iframe></iframe></div>`);
	await page.addScriptTag({ path: "src/bilingual-layout.js" });
	await page.evaluate(() => {
		window.Zotero = { Prefs: { get() { return window.saved; }, set(key, width) { window.saved = width; } } };
		const pdf = document.querySelector("iframe").contentDocument;
		pdf.body.innerHTML = '<div id="viewerContainer" style="overflow:auto"><div style="width:1400px">PDF</div></div>';
		window.viewer = {
			container: pdf.querySelector("#viewerContainer"),
			get currentScaleValue() { return this.scale || "1.65"; },
			set currentScaleValue(scale) {
				this.scale = scale;
				this.container.firstChild.style.width = scale === "page-width" ? this.container.clientWidth + "px" : "1400px";
			}
		};
		window.openPanel = () => {
			const container = document.createElement("div");
			container.id = "citation-graph-bilingual";
			window.dispose = window.BilingualLayout.mount({ doc: document, container, viewer: window.viewer, sync() {} });
		};
	});
	const overflow = () => page.evaluate(() => window.viewer.container.scrollWidth > window.viewer.container.clientWidth);
	assert.ok(await overflow(), "fixed zoom would crop the PDF");
	await page.evaluate(() => window.openPanel());
	const handle = page.getByRole("separator");
	await handle.waitFor();
	async function check(originalWidth) {
		await page.waitForFunction(width => {
			const c = window.viewer.container;
			return Math.abs(document.querySelector("iframe").clientWidth - width) < 1
				&& c.firstChild.offsetWidth === c.clientWidth;
		}, originalWidth);
		assert.ok(await page.evaluate(() => {
			const rect = selector => document.querySelector(selector).getBoundingClientRect();
			const source = rect("iframe"), panel = rect("#citation-graph-bilingual");
			return Math.abs(source.right - panel.left) < 1 && rect(".split-view").right === source.right
				&& source.top === panel.top && source.bottom === panel.bottom;
		}));
		assert.equal(await overflow(), false);
	}
	await check(648);
	const { x, y } = await handle.boundingBox();
	await page.mouse.move(x, y + 75);
	await page.mouse.down();
	await page.mouse.move(480, 135, { steps: 4 });
	await page.mouse.up();
	await check(480);
	await page.waitForFunction(() => window.saved === 60);
	await handle.press("ArrowRight");
	await check(504);
	await page.evaluate(() => document.body.classList.add("sidebar-open"));
	await check(403.2);
	await page.setViewportSize({ width: 710, height: 640 });
	await check(197.4);
	await handle.press("End");
	await check(282);
	await page.evaluate(() => window.dispose());
	assert.equal(await handle.count(), 0);
	assert.equal(await page.evaluate(() => window.viewer.currentScaleValue), "1.65");
	assert.ok(await overflow());
	await page.evaluate(() => window.openPanel());
	await check(282);
	await handle.dblclick();
	await check(253.8);
	await page.evaluate(() => {
		window.viewer.currentScaleValue = "2.0";
		window.dispose();
	});
	assert.equal(await page.evaluate(() => window.viewer.currentScaleValue), "2.0");
}

chromium.launch().then(async browser => {
	try { await testLayout(browser); }
	finally { await browser.close(); }
});
