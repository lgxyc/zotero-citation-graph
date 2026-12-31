(() => {
	const elementAt = node => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
	const answerAt = node => elementAt(node)?.closest(".assistant[data-index]");

	function excerpt(range) {
		// A partial MathML selection still refers to the whole expression.
		const start = elementAt(range.startContainer)?.closest(".katex");
		const end = elementAt(range.endContainer)?.closest(".katex");
		if (start) range.setStartBefore(start);
		if (end) range.setEndAfter(end);
		const fragment = range.cloneContents();
		for (const formula of fragment.querySelectorAll(".katex")) {
			const tex = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
			const mark = formula.querySelector("math[display=block]") ? "$$" : "$";
			if (tex) formula.replaceWith(mark + tex + mark);
		}
		for (const block of fragment.querySelectorAll("p, li, br, tr, pre, h1, h2, h3, h4, h5, h6")) block.after("\n");
		return fragment.textContent.trim();
	}

	function position(button, range, messages) {
		const area = messages.getBoundingClientRect();
		const box = range.getBoundingClientRect();
		button.hidden = box.bottom <= area.top || box.top >= area.bottom;
		if (button.hidden) return;
		const gap = 6;
		button.style.maxWidth = Math.max(0, area.width - gap * 2) + "px";
		const width = button.offsetWidth;
		const height = button.offsetHeight;
		const left = Math.max(area.left + gap, (box.left + box.right - width) / 2);
		const above = box.top - height - gap;
		const below = Math.min(box.bottom + gap, area.bottom - height - gap);
		button.style.left = Math.min(left, area.right - width - gap) + "px";
		button.style.top = (above >= area.top ? above : below) + "px";
	}

	// After a row replacement, only restore a range that still quotes the same answer.
	function boundary(answer, node, offset) {
		const path = [];
		while (node !== answer) {
			path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
			node = node.parentNode;
		}
		return { path, offset };
	}

	// A closing Markdown delimiter can wrap already visible text in a new element.
	// Track its position independently of those delimiters, never by first match.
	const plain = text => text.replace(/[*_~`]/g, "");

	function textAnchor(answer, range) {
		const prefix = document.createRange();
		prefix.selectNodeContents(answer);
		prefix.setEnd(range.startContainer, range.startOffset);
		const before = plain(prefix.toString() + range.toString().match(/^\s*/)[0]);
		return { offset: before.length, prefix: before.slice(-32) };
	}

	function recoverRange(answer, { anchor, text }) {
		if (!anchor) return;
		const rendered = answer.textContent;
		let start = anchor.offset;
		for (const delimiter of rendered.matchAll(/[*_~`]/g)) {
			if (delimiter.index >= start) break;
			start++;
		}
		while (start < rendered.length && !plain(rendered[start]) && !rendered.startsWith(text, start)) start++;
		if (!rendered.startsWith(text, start)
			|| !plain(rendered.slice(0, start)).endsWith(anchor.prefix)) return;
		const walker = document.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
		const range = document.createRange();
		let offset = 0;
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const end = offset + node.length;
			if (offset <= start && start < end) range.setStart(node, start - offset);
			if (end >= start + text.length) {
				range.setEnd(node, start + text.length - offset);
				if (excerpt(range) === text) return { answer, range };
				return;
			}
			offset = end;
		}
	}

	function resolve(messages, quote) {
		if (!Number.isSafeInteger(quote.index)) return;
		const answer = messages.querySelector('.assistant[data-index="' + quote.index + '"]');
		if (!answer) return;
		const point = ({ path, offset }) => [path.reduce((node, i) => node.childNodes[i], answer), offset];
		const range = document.createRange();
		try {
			range.setStart(...point(quote.start));
			range.setEnd(...point(quote.end));
		}
		catch {
			return recoverRange(answer, quote);
		}
		if (excerpt(range) === quote.text) return { answer, range };
		return recoverRange(answer, quote);
	}

	function mount(messages, onOpen, onRelease, onQuote) {
		const bar = document.createElement("div");
		bar.id = "selectionBar";
		bar.hidden = true;
		bar.innerHTML = `<button type="button" id="sideSelection"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 20H3l1.4-4a9 9 0 1 1 3.6 4ZM12 8v8m-4-4h8"/></svg>侧边聊天</button>
			<input id="selectionComment" placeholder="添加可选评论…" aria-label="添加可选评论" maxlength="4000">
			<button type="button" id="cancelSelection" aria-label="取消批注" title="取消批注 (Esc)">×</button>
			<button type="button" id="confirmSelection" aria-label="加入提问" title="加入提问 (Enter)"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 13 5 5L19 6"/></svg></button>`;
		const button = bar.querySelector("#sideSelection");
		const comment = bar.querySelector("input");
		const cancel = bar.querySelector("#cancelSelection");
		const confirm = bar.querySelector("#confirmSelection");
		cancel.hidden = confirm.hidden = comment.hidden = !onQuote;
		const layer = document.createElement("div");
		layer.id = "answerQuoteMarks";
		layer.setAttribute("aria-hidden", "true");
		document.body.append(bar, layer);
		let selected, dragging, pending;
		let quotes = [], marks = [];

		function release() {
			if (pending && !dragging && !selected) {
				pending = false;
				onRelease?.();
			}
		}

		function clear() {
			selected = dragging = null;
			bar.hidden = true;
			comment.value = "";
			CSS.highlights?.delete("pending-quote");
			release();
		}

		function dismiss() {
			clear();
			window.getSelection().removeAllRanges();
		}

		function display() {
			if (selected) position(bar, selected.range, messages);
			if (!marks.length) return;
			const area = messages.getBoundingClientRect();
			const rects = marks.map(({ range }) => range.getClientRects()[0]);
			const occupied = [];
			marks.forEach(({ badge, answer }, i) => {
				const rect = rects[i];
				badge.hidden = !rect || rect.bottom <= area.top || rect.top >= area.bottom
					|| rect.right <= area.left || rect.left >= area.right;
				if (badge.hidden) return;
				let top = Math.max(area.top, rect.top);
				while (occupied.some(y => Math.abs(y - top) < 18)) top += 18;
				occupied.push(top);
				badge.style.left = answer.getBoundingClientRect().left - 2 + "px";
				badge.style.top = top + "px";
			});
		}

		// Keep badges out of the transcript. Inserting nodes into an answer would
		// invalidate both Markdown block offsets and the native selection.
		function markDraft(next) {
			quotes = next;
			marks = [];
			const highlights = CSS.highlights && new window.Highlight();
			quotes.forEach((quote, i) => {
				if (quote.kind !== "answer") return;
				const found = resolve(messages, quote);
				if (!found) return;
				const badge = document.createElement("span");
				badge.className = "answer-quote-number";
				badge.textContent = i + 1;
				marks.push({ ...found, badge });
				highlights?.add(found.range);
			});
			layer.replaceChildren(...marks.map(mark => mark.badge));
			if (marks.length) CSS.highlights?.set("draft-quotes", highlights);
			else CSS.highlights?.delete("draft-quotes");
			display();
		}

		function update() {
			if (dragging || (selected && bar.contains(document.activeElement))) return;
			const selection = window.getSelection();
			if (selection.isCollapsed || selection.rangeCount !== 1) return clear();
			const range = selection.getRangeAt(0).cloneRange();
			const answer = answerAt(range.commonAncestorContainer);
			if (!answer || !messages.contains(answer)) return clear();
			const index = Number(answer.dataset.index);
			const text = excerpt(range);
			if (!text || !Number.isSafeInteger(index) || index < 0) return clear();
			selected = { answer, range, quote: {
				kind: "answer", index, text,
				start: boundary(answer, range.startContainer, range.startOffset),
				end: boundary(answer, range.endContainer, range.endOffset)
			} };
			display();
		}

		function restoreSelection() {
			const found = resolve(messages, selected.quote);
			if (!found) return clear();
			selected = { ...found, quote: selected.quote };
			if (bar.contains(document.activeElement)) return preview();
			const selection = window.getSelection();
			selection.removeAllRanges();
			selection.addRange(found.range);
		}

		new MutationObserver(records => {
			if (selected && !selected.answer.isConnected) restoreSelection();
			if (quotes.length && records.some(({ target }) => target === messages ||
				marks.some(mark => !mark.answer.isConnected || mark.answer.contains(target)))) markDraft(quotes);
			else display();
		}).observe(messages, { childList: true, subtree: true, characterData: true });

		document.addEventListener("selectionchange", update);
		document.addEventListener("pointerdown", event => {
			if (bar.contains(event.target) || event.button !== 0) return;
			clear();
			if (messages.contains(event.target)) dragging = answerAt(event.target);
		});
		document.addEventListener("pointerup", () => {
			if (!dragging) return;
			dragging = null;
			update();
			release();
		});
		document.addEventListener("pointercancel", clear);
		messages.addEventListener("click", event => {
			const formula = event.target.closest(".katex");
			const selection = window.getSelection();
			if (!formula || !answerAt(formula) || !selection.isCollapsed) return;
			const range = document.createRange();
			range.selectNode(formula);
			selection.removeAllRanges();
			selection.addRange(range);
			update();
		});
		document.addEventListener("keydown", event => {
			if (event.isComposing) return;
			if (event.key === "Escape" && selected) dismiss();
			if (event.key === "Tab" && !event.shiftKey && !bar.hidden
				&& (event.target === document.body || messages.contains(event.target))) {
				event.preventDefault();
				button.focus({ preventScroll: true });
			}
		});
		messages.addEventListener("scroll", display, true);
		messages.addEventListener("toggle", display, true);
		new ResizeObserver(display).observe(messages);
		window.addEventListener("blur", () => {
			if (dragging) clear();
		});

		function preview() {
			if (selected) CSS.highlights?.set("pending-quote", new window.Highlight(selected.range));
		}

		function accept(side) {
			if (!selected) return;
			const { quote, answer, range } = selected;
			if (!side) quote.anchor = textAnchor(answer, range);
			const value = comment.value.trim();
			dismiss();
			if (side) onOpen(quote.index, quote.text);
			else onQuote({ ...quote, comment: value });
		}

		comment.onfocus = preview;
		comment.onkeydown = event => {
			if (event.key === "Enter" && !event.isComposing) accept(false);
		};
		button.onmousedown = confirm.onmousedown = event => event.preventDefault();
		button.onclick = () => accept(true);
		cancel.onclick = dismiss;
		confirm.onclick = () => accept(false);

		return {
			clear, markDraft,
			locate(quote) {
				const found = resolve(messages, quote);
				if (!found) return false;
				const rect = found.range.getClientRects()[0];
				if (!rect) return false;
				const scroller = elementAt(found.range.startContainer).closest("pre, table, .katex");
				if (scroller) {
					const box = scroller.getBoundingClientRect();
					if (rect.left < box.left || rect.right > box.right)
						scroller.scrollLeft += rect.left - box.left - (box.width - rect.width) / 2;
				}
				const area = messages.getBoundingClientRect();
				messages.scrollTop += rect.top - area.top - (area.height - rect.height) / 2;
				display();
				return true;
			},
			holds(node, keep = 0) {
				if (dragging !== node && selected?.answer !== node) return false;
				// Appending after the selection leaves the native range intact.
				if (!dragging && keep && selected.range.comparePoint(node, keep) > 0) return false;
				pending = true;
				return true;
			}
		};
	}

	window.SideSelection = { mount };
})();
