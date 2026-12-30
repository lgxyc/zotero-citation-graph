/* global paperMarkdown, katex */
(() => {
	"use strict";

	const markdown = paperMarkdown();
	// The content security policy blocks Markdown's inline table alignment styles.
	markdown.renderer.rules.th_open = markdown.renderer.rules.td_open = (tokens, i, options, env, renderer) => {
		const token = tokens[i];
		const index = token.attrIndex("style");
		if (index >= 0) {
			const align = token.attrs[index][1].split(":")[1];
			token.attrs[index] = ["data-align", align];
		}
		return renderer.renderToken(tokens, i, options);
	};
	markdown.renderer.rules.list_item_open = (tokens, i, options, env, renderer) => {
		const [start, end] = tokens[i].map;
		const offset = env.lineOffset || 0;
		tokens[i].attrSet("data-lines", (start + offset) + ":" + (end + offset));
		return renderer.renderToken(tokens, i, options);
	};
	markdown.renderer.rules.page = (tokens, i) => {
		const page = Number(tokens[i].content);
		const { quote, source, explicit } = tokens[i].meta;
		const anchor = quote ? ' data-quote="' + markdown.utils.escapeHtml(quote) + '"' : "";
		const label = (explicit ? "S" + source + " " : "") + "p. " + page;
		return '<button data-citation="' + markdown.utils.escapeHtml(tokens[i].markup) + '"' + anchor + ' data-page="' + page + '" data-source="' + source + '">[' + label + ']</button>';
	};
	markdown.renderer.rules.formula = (tokens, i) => {
		const token = tokens[i];
		const html = katex.renderToString(token.content, {
			output: "mathml", displayMode: token.block, throwOnError: false, trust: false, maxSize: 20
		});
		return '<span data-formula="' + markdown.utils.escapeHtml(token.markup) + '">' + html + '</span>';
	};

	// Adapted from Streamdown 2.8.4, packages/streamdown/lib/parse-blocks.tsx
	// Copyright 2023 Vercel, Inc. (Apache-2.0). Use markdown-it source maps
	// and cache each answer separately so main and side streams can interleave.
	const cache = new WeakMap();
	function countStableBlocks(previous, input) {
		if (!previous || previous.sharedBudget || input.length <= previous.input.length
			|| input.slice(0, previous.input.length) !== previous.input) return 0;
		// A newly closed display formula can span earlier blank lines.
		if (/\$\$|\\\]/.test(input.slice(previous.input.length - 1))) return 0;
		// The next block must itself have ended. A partial list marker or a
		// setext underline can otherwise change a preceding block.
		const { blocks } = previous;
		for (let i = blocks.length - 3; i >= 0; i--) {
			if (input.endsWith("\n\n", blocks[i + 1].start)) return i + 1;
		}
		return 0;
	}

	function updateBlocks(node, input, previous, holds) {
		const stable = countStableBlocks(previous, input);
		const blocks = previous ? previous.blocks.slice(0, stable) : [];
		const { start: offset, line: lineOffset } = stable ? previous.blocks[stable] : { start: 0, line: 0 };
		const tail = input.slice(offset);
		const env = { lineOffset };
		const tokens = markdown.parse(tail, env);
		const lines = [offset];
		for (let i = tail.indexOf("\n"); i !== -1; i = tail.indexOf("\n", i + 1)) lines.push(offset + i + 1);

		const added = document.createDocumentFragment();
		const template = document.createElement("template");
		let keep = blocks.at(-1)?.size || 0;
		for (let i = 0; i < tokens.length;) {
			const first = tokens[i];
			let next = i + 1;
			while (next < tokens.length && (tokens[next].level || !tokens[next].map)) next++;
			const [from, to] = first.map;
			const start = lines[from];
			// A final line break does not change paragraph or formula markup.
			// Keep it in literal code, where the newline is part of the content.
			let end = lines[to] ?? input.length;
			if (lines[to] && ["paragraph_open", "heading_open", "inline"].includes(first.type)) end--;
			const line = from + lineOffset;
			const old = previous?.blocks[blocks.length];
			if (!added.hasChildNodes() && old?.line === line && old.start === start && old.end === end
				&& old.type === first.type && input.slice(start, end) === previous.input.slice(start, end)) {
				blocks.push(old);
				keep = old.size;
			}
			else {
				template.innerHTML = markdown.renderer.render(tokens.slice(i, next), markdown.options, env);
				const links = Array.from(template.content.querySelectorAll("[data-page]"), button => ({ button, label: button.textContent }));
				added.append(template.content);
				blocks.push({ type: first.type, line, start, end, links, size: keep + added.childNodes.length });
			}
			i = next;
		}
		if (node.childNodes.length > keep && holds?.(node, keep)) return null;
		while (node.childNodes.length > keep) node.lastChild.remove();
		node.append(added);
		// markdown-it enforces document-wide limits on references and table
		// expansion. Reparse their tokens together, still retaining unchanged DOM.
		return { input, blocks, sharedBudget: !!env.references || env.tableCellBudget !== undefined };
	}

	function validateCitation(link, sources) {
		const { button, label } = link;
		const { source, page, quote } = button.dataset;
		const paper = sources?.[Number(source) - 1];
		if (sources?.length && (!paper?.pages?.includes(Number(page)) || (sources.length > 1 && !label.startsWith("[S")))) {
			if (!link.unmatched) {
				link.unmatched = document.createTextNode(label + "（未匹配来源）");
				button.replaceWith(link.unmatched);
			}
			return;
		}
		if (link.unmatched) {
			link.unmatched.replaceWith(button);
			link.unmatched = null;
		}
		const pending = sources?.length && quote && !paper.quotes?.some(q => q.page === Number(page) && q.text === quote);
		const text = pending ? label + " 待核对" : label;
		if (button.textContent !== text) button.textContent = text;
	}

	function renderAnswer(node, text, sources, holds) {
		try {
			const input = text.replace(/\r\n?/g, "\n");
			let previous = cache.get(node);
			if (node.childNodes.length !== (previous?.blocks.at(-1)?.size || 0)) previous = null;
			const result = previous?.input === input ? previous : updateBlocks(node, input, previous, holds);
			if (!result) return false;
			if (sources?.length || previous?.validated) {
				for (const block of result.blocks) for (const link of block.links) validateCitation(link, sources);
			}
			result.validated = !!sources?.length;
			cache.set(node, result);
		}
		catch {
			cache.delete(node);
			node.textContent = text;
		}
		return true;
	}

	window.ChatRenderer = { renderAnswer };
})();
