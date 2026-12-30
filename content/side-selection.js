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
		return root => [path.reduce((parent, index) => parent?.childNodes[index], root), offset];
	}

	function mount(messages, onOpen, onRelease) {
		const button = document.createElement("button");
		button.id = "sideSelection";
		button.type = "button";
		button.hidden = true;
		button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 20H3l1.4-4a9 9 0 1 1 3.6 4ZM12 8v8m-4-4h8"/></svg>侧边聊天';
		document.body.append(button);
		let selected, dragging, pending;

		function release() {
			if (pending && !dragging && !selected) {
				pending = false;
				onRelease?.();
			}
		}

		function clear() {
			selected = dragging = null;
			button.hidden = true;
			release();
		}

		function display() {
			if (selected) position(button, selected.range, messages);
		}

		function update() {
			if (dragging) return;
			const selection = window.getSelection();
			if (selection.isCollapsed || selection.rangeCount !== 1) return clear();
			const range = selection.getRangeAt(0).cloneRange();
			const answer = answerAt(range.commonAncestorContainer);
			if (!answer || !messages.contains(answer)) return clear();
			const index = Number(answer.dataset.index);
			const quote = excerpt(range);
			if (!quote || !Number.isSafeInteger(index) || index < 0) return clear();
			selected = {
				index, quote, range, answer,
				start: boundary(answer, range.startContainer, range.startOffset),
				end: boundary(answer, range.endContainer, range.endOffset)
			};
			display();
		}

		new MutationObserver(() => {
			if (!selected || selected.answer.isConnected) return;
			const answer = messages.querySelector('.assistant[data-index="' + selected.index + '"]');
			if (!answer) return clear();
			const range = document.createRange();
			try {
				range.setStart(...selected.start(answer));
				range.setEnd(...selected.end(answer));
			}
			catch {
				return clear();
			}
			if (excerpt(range) !== selected.quote) return clear();
			const selection = window.getSelection();
			selection.removeAllRanges();
			selection.addRange(range);
			update();
		}).observe(messages, { childList: true });

		document.addEventListener("selectionchange", update);
		document.addEventListener("pointerdown", event => {
			if (button.contains(event.target) || event.button !== 0) return;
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
			if (event.key === "Escape") clear();
			if (event.key === "Tab" && !event.shiftKey && !button.hidden
				&& (event.target === document.body || messages.contains(event.target))) {
				event.preventDefault();
				button.focus({ preventScroll: true });
			}
		});
		messages.addEventListener("scroll", display, true);
		new ResizeObserver(display).observe(messages);
		window.addEventListener("blur", () => {
			if (dragging) clear();
		});
		button.onmousedown = event => event.preventDefault();
		button.onclick = () => {
			if (!selected) return;
			const { index, quote } = selected;
			clear();
			window.getSelection().removeAllRanges();
			onOpen(index, quote);
		};

		return {
			clear,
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
