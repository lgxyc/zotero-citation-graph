/* exported paperLabel */
"use strict";

const venueNames = [
	[/international conference on machine learning\b/i, "icml"],
	[/symposium on security and privacy\b/i, "sp"],
	[/computer and communications security\b/i, "ccs"],
	[/usenix security/i, "usenix security"],
	[/network and distributed system security/i, "ndss"],
	[/internet of things journal/i, "iotj"],
	[/^IEEE communications letters/i, "cl"],
	[/^IEEE\/ACM transactions on networking/i, "ton"],
	[/^arxiv\b/i, "arxiv"]
];

function compactVenue(n) {
	const source = (n.conferenceName || n.venue || "").trim();
	if (!source) {
		if (/^https?:\/\/(?:www\.)?arxiv\.org\//i.test(n.url)) return "arxiv";
		if (/^https?:\/\/eprint\.iacr\.org\//i.test(n.url)) return "eprint";
	}
	for (const [pattern, name] of venueNames) if (pattern.test(source)) return name;
	const transactions = source.match(/^(?:IEEE|ACM) Transactions on (.+)/i);
	if (transactions) {
		return "t" + transactions[1].split(/\s+/).filter(w => !/^(and|of|the|in|on)$/i.test(w)).map(w => w[0]).join("").toLowerCase();
	}
	const acronym = source.match(/\(([A-Za-z][A-Za-z0-9&-]{1,14})\)|\b(ASIACRYPT|EUROCRYPT|CRYPTO|ESORICS|ICC|CCS|MSR|ICML|FAST)\b/i);
	if (acronym) return (acronym[1] || acronym[2]).toLowerCase();
	return compactText((n.journalAbbreviation || source).replace(/\b(?:19|20)\d{2}\b/g, "").trim().toLowerCase(), 16);
}

function compactText(text, max) {
	if (text.length <= max) return text;
	const clipped = Array.from(text).slice(0, max).join("");
	const words = clipped.replace(/\s+\S*$/, "");
	return (words.length >= max * 0.4 && !/^\s/.test(text.slice(clipped.length)) ? words : clipped.trim()) + "…";
}

function paperPrefix(title) {
	return title?.match(/^\s*(\d{2}-\d+)(?:\([^)]*\))?\s*[-–—]\s*/);
}

function paperLabel(n) {
	const name = (n.shortTitle || "").trim();
	const author = n.first_author ? n.first_author + (n.authors?.length > 1 ? "等" : "") : "";
	const publication = [compactVenue(n), n.year].filter(Boolean).join("'");
	const number = paperPrefix(n.title)?.[1];
	const details = [[name, publication].filter(Boolean).join(", "), number].filter(Boolean).join(",");
	return author && details ? author + "(" + details + ")" : author || details || "未命名";
}
