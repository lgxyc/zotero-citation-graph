/* global ccfVenues */
/* exported paperLabel, venueInfo */
"use strict";

function venueKey(name) {
	return name.normalize("NFKC").toLowerCase().replace(/&/g, " and ")
		.replace(/[^\p{L}\p{N}+]+/gu, " ").trim();
}

function conferenceKey(name) {
	return venueKey(name).replace(/\b(?:(?:19|20)\d{2}|\d+(?:st|nd|rd|th))\b/g, "")
		.replace(/\s+/g, " ").trim().replace(/^proceedings of (?:the )?/, "")
		.replace(/^(?:ieee|acm)(?: sigsac)?\s+/, "");
}

const ccfIndex = new Map();
for (const [type, rank, short, full] of ccfVenues) {
	const entry = { type, rank };
	const keys = new Set([venueKey(short), venueKey(full)]);
	const name = type === "conferencePaper" ? conferenceKey(full) : venueKey(full);
	keys.add(name);
	// Index only the recorded acronym as a suffix. A workshop can share the parent conference's name.
	if (short) {
		keys.add(name + " " + venueKey(short));
		if (name.startsWith("conference on ")) keys.add(name.slice("conference on ".length) + " " + venueKey(short));
	}
	if (short.includes("（原 ")) {
		for (const alias of short.replace("）", "").split("（原 ")) keys.add(venueKey(alias));
	}
	if (short === "S&P") keys.add(name + " sp");
	for (const key of keys) {
		if (!key) continue;
		if (!ccfIndex.has(key)) ccfIndex.set(key, []);
		ccfIndex.get(key).push(entry);
	}
}

function ccfRank(n, publication, conference) {
	// Initials generated for display can collide with real venues. Match recorded fields only.
	const type = n.itemType || (conference ? "conferencePaper" : "");
	const names = [conference, publication].filter(Boolean);
	const abbreviation = n.journalAbbreviation && ccfIndex.get(venueKey(n.journalAbbreviation));
	if (!names.length && n.journalAbbreviation) names.push(n.journalAbbreviation);
	let candidates;
	for (const name of names) {
		const key = venueKey(name);
		// These also identify C venues outside the A/B index in the 2026 directory.
		if (key === "cc" && type !== "conferencePaper") return "";
		if (key === "computational visual media" && !type) return "";
		const direct = ccfIndex.get(key);
		const rows = direct || (type !== "journalArticle" && ccfIndex.get(conferenceKey(name)));
		if (!rows) {
			if (/\bworkshops?\b/.test(key)) return "";
			continue;
		}
		candidates = rows.filter(row => (!type || row.type === type)
			&& (direct || row.type === "conferencePaper") && (!candidates || candidates.includes(row)));
	}
	if (candidates?.length !== 1 || (abbreviation && !abbreviation.includes(candidates[0]))) return "";
	return candidates[0].rank;
}

const venueNames = [
	[/international conference on machine learning\s*$/i, "icml"],
	[/symposium on security and privacy\b/i, "sp"],
	[/computer and communications security\b/i, "ccs"],
	[/usenix security/i, "usenix security"],
	[/network and distributed system security/i, "ndss"],
	[/internet of things journal/i, "iotj"],
	[/^IEEE communications letters/i, "cl"],
	[/^IEEE\/ACM transactions on networking/i, "ton"],
	[/^arxiv\b/i, "arxiv"],
	[/^(?:iacr )?(?:cryptology )?eprint\b/i, "eprint"]
];

function knownVenue(name) {
	const acronym = name.match(/\(([A-Z][A-Za-z0-9&-]{1,14})(?:\s+['’]?\d{2,4})?\s*\)/)?.[1];
	if (acronym && /[A-Z]/.test(acronym.slice(1)) && !/^(ONLINE|PRINT|IEEE|ACM)$/.test(acronym)) return acronym;
	const source = name.replace(/\s*&\s*/g, " and ").replace(/\s+/g, " ");
	for (const [pattern, short] of venueNames) if (pattern.test(source)) return short.toUpperCase();
	if (/^journal\b/i.test(source)) return "";
	return source.match(/\b(?:ASIACRYPT|EUROCRYPT|CRYPTO|ESORICS|ICC|CCS|MSR|ICML|FAST|INFOCOM)\b/)?.[0] || "";
}

function venueInitials(name) {
	const words = name.replace(/\([^)]*\)/g, " ").replace(/\b\d+(?:st|nd|rd|th)\b/gi, "")
		.replace(/^proceedings of (the )?/i, "").trim()
		.replace(/^(?:IEEE|ACM)(?:\/(?:ACM|IEEE))?\s+/i, "")
		.match(/[A-Za-z]+/g) || [];
	const main = words.filter(word => !/^(and|of|the|in|on|for|to|with|a|an)$/i.test(word));
	return main.length > 1 ? main.map(word => word[0]).join("").toUpperCase() : "";
}

function venueInfo(n) {
	const publication = n.venue?.trim() || n.outlet?.trim() || "";
	const conference = n.conferenceName?.trim() || "";
	const fullName = publication.length > conference.length ? publication : conference;
	const source = (conference || publication).replace(/\b(?:19|20)\d{2}\b/g, "").replace(/\s+/g, " ").trim();
	const abbreviation = n.journalAbbreviation?.trim();
	let label = knownVenue(source) || (conference && knownVenue(publication));
	if (!label && abbreviation && /^[A-Z][A-Z0-9&-]+$/.test(abbreviation)) label = abbreviation;
	if (!label && /^(?:IEEE|ACM) Transactions on /i.test(source)) label = venueInitials(source);
	if (!label && abbreviation && abbreviation.toLowerCase() !== source.toLowerCase()) label = abbreviation;
	if (!label && source) label = venueInitials(source) || source;
	if (!label && /^https?:\/\/(?:www\.)?arxiv\.org\//i.test(n.url)) label = "ARXIV";
	if (!label && /^https?:\/\/eprint\.iacr\.org\//i.test(n.url)) label = "EPRINT";
	return { label, fullName: fullName || label, ccf: ccfRank(n, publication, conference) };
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

function paperLabel(n, venue = venueInfo(n).label) {
	const name = (n.shortTitle || "").trim();
	const author = n.first_author ? n.first_author + (n.authors?.length > 1 ? "等" : "") : "";
	const publication = [compactText(venue.toLowerCase(), 16), n.year].filter(Boolean).join("'");
	const number = paperPrefix(n.title)?.[1];
	const details = [[name, publication].filter(Boolean).join(", "), number].filter(Boolean).join(",");
	return author && details ? author + "(" + details + ")" : author || details || "未命名";
}
