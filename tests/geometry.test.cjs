const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const geometry = vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../content/geometry.js"), "utf8") + "\nlinkGeometry", {}, { filename: path.resolve(__dirname, "../content/geometry.js") });

test("arrow tips clear the outer ring and remain wider than a highlighted line", () => {
	const target = { x: 0, y: 0 };
	const link = { source: { x: -125, y: 85 }, target, directed: true };
	for (const zoom of [0.2, 0.5, 1, 2, 4]) {
		for (const width of [0.5, 1.1, 3]) {
			const size = geometry.arrowSize(zoom, width);
			assert.ok(size * 7 / 8 > 1.65 * width);
			for (const radius of [3.5, 6.3, 21]) {
				const d = geometry.path(link, radius, radius, target, size);
				const [, , cx, cy, x, y] = d.slice(1).replace("Q", "").split(/[ ,]/).map(Number);
				const angle = Math.atan2(y - cy, x - cx);
				const offset = size * (8 - geometry.refX) / 8;
				const tip = Math.hypot(x + offset * Math.cos(angle), y + offset * Math.sin(angle));
				const outside = radius + geometry.haloOffset + geometry.haloStroke / 2;
				assert.ok(tip - outside >= 2.99);
			}
		}
	}
});

test("separate close incoming directions across the angle wrap without redirecting other edges", () => {
	const target = { x: 0, y: 0 };
	const links = [-25, -1, 1, 44].map(y => ({ source: { x: -140, y }, target, directed: true }));
	const unrelated = [{ ...links[0], directed: false }, { ...links[0], target: { x: 70, y: 0 } }];
	const fan = geometry.incoming([...links, ...unrelated], target, 6.3, 6);
	assert.equal(fan.size, 4);
	const angles = links.map(l => fan.get(l) % (2 * Math.PI)).sort((a, b) => a - b);
	for (let i = 1; i < angles.length; i++) assert.ok(angles[i] - angles[i - 1] > 0.35);
	const edge = unrelated[0];
	assert.equal(geometry.path(edge, 6, 6, target, 12), geometry.path(edge, 6, 6, target, 0));
});
