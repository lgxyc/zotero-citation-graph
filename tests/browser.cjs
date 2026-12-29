const { readdirSync } = require("node:fs");
const { chromium } = require("playwright");

async function run(...checks) {
	const browser = await chromium.launch();
	try {
		for (const check of checks) {
			console.log("Chromium", check.name);
			await check(browser);
			for (const context of browser.contexts()) await context.close();
		}
	}
	finally {
		await browser.close();
	}
}

module.exports = run;
if (require.main === module) {
	const files = readdirSync(__dirname).filter(file => file.endsWith(".browser.cjs"));
	if (!files.length) throw Error("No browser tests found");
	run(...files.map(file => require("./" + file)));
}
