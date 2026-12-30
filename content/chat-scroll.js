(() => {
	"use strict";
	const controllers = new WeakMap();

	// Adapted from @shadcn/react MessageScroller geometry (MIT, see THIRD_PARTY_NOTICES.md).
	function getElementViewportTop(element, viewport) {
		return element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
	}

	function getMaxScrollTop(viewport) {
		return Math.max(0, viewport.scrollHeight - viewport.clientHeight);
	}

	function getFirstVisibleMessageItem(viewport) {
		const viewportRect = viewport.getBoundingClientRect();
		let block = viewport;
		do {
			// Rows and Markdown blocks are in reading order. Only measure the path to the first visible block.
			const items = block.children;
			let start = 0, end = items.length;
			while (start < end) {
				const middle = (start + end) >>> 1;
				if (items[middle].getBoundingClientRect().bottom > viewportRect.top) end = middle;
				else start = middle + 1;
			}
			const item = items[start];
			if (!item || item.getBoundingClientRect().top >= viewportRect.bottom) break;
			block = item;
		} while (block.matches(".turn, .assistant, ol, ul, table, tbody, blockquote, .sources[open], .sources section"));
		return block === viewport ? null : block;
	}

	function readingPoint(block, viewport) {
		// A single paragraph may span multiple screens. Anchor its first visible line across rewrapping.
		const line = parseFloat(getComputedStyle(block).lineHeight);
		const rect = block.getBoundingClientRect();
		const top = viewport.getBoundingClientRect().top;
		if (!Number.isFinite(line) || rect.top >= top - line) return block;
		const caret = document.caretPositionFromPoint?.(rect.left + 2, top + line / 2);
		if (!caret || !block.contains(caret.offsetNode)) return block;
		const range = document.createRange();
		range.setStart(caret.offsetNode, caret.offset);
		return range.getBoundingClientRect().height ? range : block;
	}

	function mount(viewport, latest) {
		if (controllers.has(viewport)) return controllers.get(viewport);
		const atBottom = () => getMaxScrollTop(viewport) - viewport.scrollTop <= 2;
		let position;
		function record(bottom = atBottom()) {
			if (latest.hidden !== bottom) latest.hidden = bottom;
			position.scroll = viewport.scrollTop;
			position.width = viewport.clientWidth;
			position.height = viewport.clientHeight;
		}

		function remember() {
			if (!viewport.clientHeight) return;
			// Keep the same character through successive reflows, even under the solo side panel.
			if (position?.block?.isConnected && position.scroll === viewport.scrollTop &&
				Math.abs(getElementViewportTop(position.point, viewport) - position.offset) < 1) return record();
			position = { bottom: atBottom() };
			record(position.bottom);
			if (position.bottom || !position.scroll) return;
			const block = getFirstVisibleMessageItem(viewport);
			if (!block) return;
			position.block = block;
			position.point = readingPoint(block, viewport);
			position.offset = getElementViewportTop(position.point, viewport);
		}

		function restore() {
			if (!position || !viewport.clientHeight) return remember();
			if (position.bottom) viewport.scrollTop = getMaxScrollTop(viewport);
			else if (position.block?.isConnected) {
				viewport.scrollTop += getElementViewportTop(position.point, viewport) - position.offset;
			}
			else if (position.block) return remember();
			else viewport.scrollTop = position.scroll;
			record();
		}

		function resized() {
			return position && (position.width !== viewport.clientWidth || position.height !== viewport.clientHeight);
		}

		function update(follow = false) {
			if (follow) viewport.scrollTop = getMaxScrollTop(viewport);
			else if (resized()) return restore();
			remember();
		}

		viewport.addEventListener("scroll", () => {
			// Reflow can clamp scrollTop and fire scroll before ResizeObserver has restored the anchor.
			if (!resized() && viewport.scrollTop !== position?.scroll) remember();
		});
		viewport.addEventListener("toggle", remember, true);
		new ResizeObserver(restore).observe(viewport);
		const controller = { atBottom, update, remember, restore };
		controllers.set(viewport, controller);
		return controller;
	}

	window.ChatScroll = { mount };
})();
