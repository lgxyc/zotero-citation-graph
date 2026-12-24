const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("sliced force settling preserves all 180 steps and reuses only matching numeric inputs", async () => {
	const source = fs.readFileSync("content/graph.js", "utf8");
	const graph = vm.runInNewContext(source.replace("const page = mode", "return Full; const page = mode"), {
		location: { hash: "" }, MessageChannel, performance, d3: { randomLcg: () => () => 0.5 }
	});
	let key, saved, ticks = 0;
	graph.host = {
		saveLayout(input, result) { key = input; saved = structuredClone(result); },
		getLayout(input) { return input === key ? saved : null; }
	};
	graph.settings = { distance: 120, attraction: 0.4, repulsion: 1, center: 0.5 };
	let nodes;
	graph.sim = {
		randomSource() {},
		alpha: () => 0.01,
		tick() { ticks++; nodes[0].x++; }
	};
	async function run(reverse = false) {
		nodes = [0, 1].map(index => ({ index, x: 0, y: 1, vx: 0, vy: 0, title: String(ticks) }));
		const [source, target] = reverse ? [...nodes].reverse() : nodes;
		await graph.settleGraph(nodes, [{ source, target }]);
		assert.equal(nodes[0].x, 180);
	}
	await run();
	await run();
	assert.equal(ticks, 180);
	await run(true);
	assert.equal(ticks, 360);
	graph.settings.distance++;
	await run(true);
	assert.equal(ticks, 540);
	graph.W++;
	await run(true);
	assert.equal(ticks, 720);
});
