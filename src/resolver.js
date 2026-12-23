/* exported CitationGraphResolver */
/* global Zotero */

"use strict";

var CitationGraphResolver = {
	yearOf(item) {
		try {
			const year = Number(Zotero.Date.strToDate(item.getField("date"))?.year);
			return Number.isInteger(year) && year > 0 ? year : null;
		}
		catch {
			return null;
		}
	},

	buildEdges(items, focusID = null) {
		const byKey = new Map(items.map(item => [`${item.libraryID}/${item.key}`, item]));
		const edges = new Map();
		const years = new Map();
		const year = item => {
			if (!years.has(item.id)) years.set(item.id, this.yearOf(item));
			return years.get(item.id);
		};
		for (const item of items) {
			for (const key of item.relatedItems || []) {
				const other = byKey.get(`${item.libraryID}/${key}`);
				if (!other || other.id === item.id) continue;
				if (focusID !== null && item.id !== focusID && other.id !== focusID) continue;
				const [a, b] = item.id < other.id ? [item, other] : [other, item];
				const pair = `${a.id}/${b.id}`;
				if (edges.has(pair)) continue;
				const first = year(a), second = year(b);
				const directed = first !== null && second !== null && first !== second;
				const [source, target] = directed && first > second ? [b, a] : [a, b];
				edges.set(pair, { source: String(source.id), target: String(target.id), directed });
			}
		}
		return [...edges.values()];
	}
};
