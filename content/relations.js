/* exported viewLinks, relationTo, neighbors, sharedAuthors */
"use strict";

function viewLinks(edges, byID) {
	return edges.filter(e => byID.has(e.source) && byID.has(e.target))
		.map(e => ({
			source: byID.get(e.source), target: byID.get(e.target),
			directed: e.directed
		}));
}

function relationTo(link, paper) {
	if (!paper || link.source.papers || (link.source !== paper && link.target !== paper)) return null;
	if (!link.directed) return "unknown";
	return link.target === paper ? "earlier" : "later";
}

function neighbors(links, paper) {
	return links.filter(l => l.source === paper || l.target === paper)
		.map(l => ({
			other: l.target === paper ? l.source : l.target,
			relation: relationTo(l, paper)
		}))
		.sort(({ other: a }, { other: b }) => (a.year || Infinity) - (b.year || Infinity) || a.title.localeCompare(b.title));
}

function sharedAuthors(papers) {
	const authors = new Map();
	for (const paper of papers) {
		for (const name of paper.authors || []) {
			const parts = name.normalize("NFKC").trim().replace(/\s+/g, " ").split(/ *, */);
			if (parts.length > 2 || parts.some(part => !part)) continue;
			const label = parts.reverse().join(" ");
			if (!/\p{L}.* .*\p{L}/u.test(label) && !/\p{Script=Han}{2,}/u.test(label)) continue;
			const id = "author:" + label.toLowerCase();
			if (!authors.has(id)) authors.set(id, { id, label, papers: new Map() });
			const works = authors.get(id).papers;
			if (!works.has(paper.id)) works.set(paper.id, paper);
		}
	}
	return [...authors.values()].filter(author => author.papers.size >= 2)
		.map(({ id, label, papers }) => ({ id, label, papers: [...papers.values()] }));
}
