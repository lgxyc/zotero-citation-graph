const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { viewLinks, relationTo, neighbors, sharedAuthors } = vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../content/relations.js"), "utf8") + "\n({ viewLinks, relationTo, neighbors, sharedAuthors })", {}, { filename: path.resolve(__dirname, "../content/relations.js") });
const papers = new Map(["A", "B", "C", "D"].map(id => [id, { id, authors: ["Pu, Qian", "LI, Min", "Li"] }]));
const edges = [
	{ source: "B", target: "A", directed: true },
	{ source: "B", target: "C", directed: false },
	{ source: "D", target: "C", directed: false }
];

test("view keeps chronological and undirected edges within the visible papers", () => {
	const visible = new Map([...papers].slice(0, 3));
	const links = viewLinks(edges, visible);
	assert.deepEqual(links.map(l => [l.source.id, l.target.id, l.directed]), [["B", "A", true], ["B", "C", false]]);
});

test("only direct paper links are colored relative to the selected endpoint", () => {
	const [a, b, c, d] = papers.values();
	const links = viewLinks(edges, papers);
	const authorLink = { source: { papers: [a, b] }, target: b, directed: false };
	assert.equal(relationTo(links[0], a), "earlier");
	assert.equal(relationTo(links[0], b), "later");
	assert.equal(relationTo(links[0], null), null);
	assert.equal(relationTo(links[0], c), null);
	assert.equal(relationTo(links[1], b), "unknown");
	assert.equal(relationTo(links[2], d), "unknown");
	assert.equal(relationTo(authorLink, b), null);
});

test("shared authors do not add paper links", () => {
	const before = viewLinks(edges, papers);
	const nodes = sharedAuthors(papers.values());
	assert.equal(nodes.length, 2);
	assert.equal(nodes[0].id, "author:qian pu");
	assert.equal(nodes[0].label, "Qian Pu");
	for (const node of nodes) assert.deepEqual(Array.from(node.papers), [...papers.values()]);
	assert.deepEqual(viewLinks(edges, papers), before);
});

test("normalize name order and count distinct paper IDs only", () => {
	const a = { id: "A", authors: [" Chen,  Mei-Lin ", "Mei-Lin Chen", "李明", "Smith", "Solo, One"] };
	const b = { id: "B", authors: ["mei-lin CHEN", "李明", "Smith", "Mei Lin Chen"] };
	assert.equal(sharedAuthors([a, { ...a }]).length, 0);
	const nodes = sharedAuthors([a, { ...a }, b]);
	assert.deepEqual(Array.from(nodes, n => n.label), ["Mei-Lin Chen", "李明"]);
	for (const node of nodes) assert.deepEqual(Array.from(node.papers), [a, b]);
});

test("the selected paper sees earlier, later and undirected neighbours newest first with missing years last", () => {
	const nodes = new Map([["A", 2017], ["B", 2020], ["C", 2025], ["D", 2020], ["E", null]]
		.map(([id, year]) => [id, { id, year, title: id }]));
	const links = viewLinks([
		{ source: "B", target: "C", directed: true },
		{ source: "B", target: "E", directed: false },
		{ source: "A", target: "B", directed: true },
		{ source: "D", target: "B", directed: false },
		{ source: "A", target: "C", directed: true }
	], nodes);
	const details = id => Array.from(neighbors(links, nodes.get(id)), ({ other, relation }) => [other.id, relation]);
	assert.deepEqual(details("B"), [["C", "later"], ["D", "unknown"], ["A", "earlier"], ["E", "unknown"]]);
	assert.deepEqual(details("A"), [["C", "later"], ["B", "later"]]);
	assert.deepEqual(details("C"), [["B", "earlier"], ["A", "earlier"]]);
	assert.deepEqual(details("E"), [["B", "unknown"]]);
	assert.deepEqual(Array.from(neighbors([], nodes.get("B"))), []);
});
