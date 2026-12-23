import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const Zotero = { Date: { strToDate: date => ({ year: date.match(/^\d{4}/)?.[0] }) } };
const resolver = vm.runInNewContext(readFileSync(new URL("../src/resolver.js", import.meta.url), "utf8")
	+ "\nCitationGraphResolver", { Zotero });

const dates = ["2024-01-01", "2023-12-31", "2024-11-20", ""];
const items = dates.map((date, id) => ({
	id, key: String(id), libraryID: 1, relatedItems: id ? ["0"] : [],
	getField: field => field === "date" ? date : ""
}));
const edges = () => JSON.parse(JSON.stringify(resolver.buildEdges(items)));
assert.deepEqual(edges(), [
	{ source: "1", target: "0", directed: true },
	{ source: "0", target: "2", directed: false },
	{ source: "0", target: "3", directed: false }
]);
items[0].getField = () => "2022";
assert.deepEqual(edges()[0], { source: "0", target: "1", directed: true });
console.log("ok - publication years determine direction on each build");
