/* exported paperMarkdown */
/* global markdownit */
"use strict";

function paperMarkdown() {
	// Only the renderer creates interactive markup. Paper text cannot load remote resources.
	const markdown = markdownit({ breaks: true }).disable(["link", "image", "autolink"]);
	// Keep display math together before Markdown interprets a line of "=" as a heading.
	markdown.block.ruler.before("lheading", "displayMath", (state, start, end, silent) => {
		if (state.sCount[start] - state.blkIndent >= 4) return false;
		const pos = state.bMarks[start] + state.tShift[start];
		const open = state.src.slice(pos, pos + 2);
		if (open !== "\\[" && open !== "$$") return false;
		const close = open === "\\[" ? "\\]" : "$$";
		for (let line = start; line < end; line++) {
			if (state.sCount[line] < state.blkIndent && !state.isEmpty(line)) break;
			const from = line === start ? pos + 2 : state.bMarks[line] + state.tShift[line];
			const text = state.src.slice(from, state.eMarks[line]);
			if (line > start && /^\s*(?:\x60{3}|~{3})/.test(text)) break;
			if (!text.includes(close)) continue;
			if (silent) return true;
			const token = state.push("inline", "", 0);
			token.content = state.getLines(start, line + 1, state.blkIndent, false).trim();
			token.children = [];
			token.map = [start, line + 1];
			state.line = line + 1;
			return true;
		}
		return false;
	}, { alt: ["paragraph"] });

	markdown.inline.ruler.before("escape", "paper", (parser, silent) => {
		const start = parser.pos;
		const source = parser.src;
		const marker = /^(?:\[(?:S(\d{1,4})\s+)?p\.\s*(\d{1,6})\]|\$\$?|\\[([])/i.exec(source.slice(start));
		if (!marker) return false;
		const [open, sourceID, page] = marker;
		let end = start + open.length;
		if (page) {
			const match = /^⟦([^⟧\n]{1,500})⟧/u.exec(source.slice(end, parser.posMax));
			if (match) end += match[0].length;
			if (!silent) {
				const token = parser.push("page", "", 0);
				token.content = page;
				token.markup = source.slice(start, end);
				token.meta = { quote: match?.[1], source: Number(sourceID || 1), explicit: !!sourceID };
			}
		}
		else {
			const close = open === "\\(" ? "\\)" : open === "\\[" ? "\\]" : open;
			const last = source.indexOf(close, end);
			if (last <= end || last >= parser.posMax) return false;
			if (!silent) {
				const token = parser.push("formula", "", 0);
				token.content = source.slice(end, last);
				token.markup = source.slice(start, last + close.length);
				token.block = open === "$$" || open === "\\[";
			}
			end = last + close.length;
		}
		parser.pos = end;
		return true;
	});
	return markdown;
}
