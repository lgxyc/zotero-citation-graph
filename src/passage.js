/* exported Passage */
/* global Zotero, Components */

var Passage = (() => {
	let generation = 0;
	let overlay;
	const drafts = new Map();

	function normalize(text) {
		return text.normalize("NFKC").toLowerCase().replace(/[\s\u00ad]/gu, "");
	}

	function match(chars, needle, joinLines = false) {
		let text = "";
		const indices = [];
		for (const [index, char] of chars.entries()) {
			if (char.ignorable || (joinLines && char.lineBreakAfter && /^[-‐]$/u.test(char.c))) continue;
			const part = normalize(char.c);
			text += part;
			for (let i = 0; i < part.length; i++) indices.push(index);
		}
		const start = text.indexOf(needle);
		// Prefer literal hyphens, then try joining words split across lines.
		if (start < 0) return joinLines ? null : match(chars, needle, true);
		if (start !== text.lastIndexOf(needle)) return null;
		return [indices[start], indices[start + needle.length - 1]];
	}

	function locate(chars, quote) {
		const needle = normalize(quote);
		if (needle.length < 8) return [];
		const range = match(chars, needle);
		if (!range) return [];
		const rects = [];
		let line;
		for (let i = range[0]; i <= range[1]; i++) {
			const char = chars[i];
			const [x1, y1, x2, y2] = char.inlineRect || char.rect;
			if (!line) {
				line = [x1, y1, x2, y2];
				rects.push(line);
			}
			else {
				line[0] = Math.min(line[0], x1);
				line[1] = Math.min(line[1], y1);
				line[2] = Math.max(line[2], x2);
				line[3] = Math.max(line[3], y2);
			}
			if (char.lineBreakAfter || char.paragraphBreakAfter) line = null;
		}
		return rects;
	}

	function createHighlight({ div, viewport }, rect) {
		const doc = div.ownerDocument;
		const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(Components.utils.cloneInto(rect, doc.defaultView));
		const mark = doc.createElement("div");
		mark.style.position = "absolute";
		mark.style.left = Math.min(x1, x2) / viewport.width * 100 + "%";
		mark.style.top = Math.min(y1, y2) / viewport.height * 100 + "%";
		mark.style.width = Math.abs(x2 - x1) / viewport.width * 100 + "%";
		mark.style.height = Math.abs(y2 - y1) / viewport.height * 100 + "%";
		return mark;
	}

	function highlight(page, rects, number) {
		const doc = page.div.ownerDocument;
		const layer = doc.createElement("div");
		layer.className = number ? "citation-graph-draft" : "citation-graph-passage";
		layer.style.cssText = "position:absolute;inset:0;pointer-events:none;user-select:none;z-index:10";
		for (const rect of rects) {
			const mark = createHighlight(page, rect);
			mark.style.background = number ? "rgba(54,142,255,.22)" : "rgba(255,209,22,.4)";
			mark.style.borderRadius = "2px";
			layer.append(mark);
		}
		if (number) {
			const badge = doc.createElement("span");
			badge.setAttribute("aria-hidden", "true");
			badge.setAttribute("data-quote-number", number);
			badge.textContent = String(number);
			badge.style.cssText = "position:absolute;min-width:17px;padding:0 3px;box-sizing:border-box;text-align:center;border-radius:10px 10px 10px 2px;background:#0679ea;color:white;font:600 11px/17px system-ui";
			const { left, width, top } = layer.firstChild.style;
			badge.style.left = "min(calc(" + left + " + " + width + "), 100% - 24px)";
			badge.style.top = "max(0px, " + top + " - 18px)";
			layer.append(badge);
		}
		page.div.append(layer);
		return layer;
	}

	function watchDraft(pdf, id, pages, signature) {
		const { pdfViewer, eventBus } = pdf.PDFViewerApplication;
		const layers = new Map();
		function draw(index) {
			if (!pages.has(index)) return;
			for (const layer of layers.get(index) || []) layer.remove();
			const page = pdfViewer.getPageView(index);
			if (!page?.pdfPage) return;
			layers.set(index, pages.get(index).map(({ rects, number }) => highlight(page, rects, number)));
		}
		// PDF.js recycles page DOM nodes when zooming, rotating or scrolling.
		const rendered = event => draw(event.pageNumber - 1);
		function clear() {
			drafts.delete(pdf);
			pdf.removeEventListener("pagehide", clear);
			eventBus.off("pagerendered", rendered);
			for (const group of layers.values()) for (const layer of group) layer.remove();
		}
		drafts.set(pdf, { id, signature, clear });
		pdf.addEventListener("pagehide", clear);
		eventBus.on("pagerendered", rendered);
		for (const index of pages.keys()) draw(index);
	}

	function markDraft(attachment, quotes = []) {
		const pages = new Map();
		function add(index, rects, number) {
			if (!pages.has(index)) pages.set(index, []);
			pages.get(index).push({ rects, number });
		}
		for (const [i, quote] of quotes.entries()) {
			if (quote.kind !== "pdf" || !quote.position?.rects?.length) continue;
			const { pageIndex, rects, nextPageRects } = quote.position;
			add(pageIndex, rects, i + 1);
			if (nextPageRects?.length) add(pageIndex + 1, nextPageRects, i + 1);
		}
		const signature = JSON.stringify([...pages]);
		for (const draft of drafts.values()) {
			if (draft.id === attachment.id && draft.signature !== signature) draft.clear();
		}
		if (!pages.size) return;
		for (const reader of Zotero.Reader._readers || []) {
			if (reader.itemID !== attachment.id || reader._isUninitialized) continue;
			const internal = reader._internalReader;
			for (const view of [internal?._primaryView, internal?._secondaryView]) {
				const pdf = view?._iframeWindow;
				if (!pdf?.PDFViewerApplication?.pdfViewer || !pdf.PDFViewerApplication.eventBus || drafts.has(pdf)) continue;
				watchDraft(pdf, attachment.id, pages, signature);
			}
		}
	}

	function flash(page, rects) {
		const doc = page.div.ownerDocument;
		const layer = highlight(page, rects);
		overlay = layer;
		setTimeout(() => {
			if (overlay === layer) {
				overlay = null;
				layer.remove();
			}
		}, 3000);
		const { frames, timing } = Components.utils.cloneInto({
			frames: [{ opacity: 1 }, { opacity: 0 }],
			timing: { delay: 2400, duration: 600, fill: "forwards" }
		}, doc.defaultView);
		layer.animate(frames, timing);
	}

	async function navigate(attachment, pageIndex, quote, rects) {
		const request = ++generation;
		overlay?.remove();
		overlay = null;
		const reader = await Zotero.Reader.open(attachment.id, { pageIndex });
		if (!reader || (!quote && !rects) || request !== generation) return;
		try {
			await reader._initPromise;
			const view = reader._internalReader._lastView || reader._internalReader._primaryView;
			await view.initializedPromise;
			if (request !== generation) return;
			if (!rects) {
				await view._ensureBasicPageData(pageIndex);
				rects = locate(view._pdfPages[pageIndex].chars, quote);
			}
			if (!rects.length || request !== generation) return;
			const viewer = view._iframeWindow.PDFViewerApplication.pdfViewer;
			const target = viewer.getPageView(pageIndex);
			// PDF.js resets the page div and its viewport when first attaching the PDF page.
			for (let i = 0; !target.pdfPage && i < 60 && request === generation; i++) {
				await Zotero.Promise.delay(50);
			}
			if (!target.pdfPage || request !== generation) return;
			const { position, options } = Components.utils.cloneInto({
				position: { pageIndex, rects }, options: { block: "center", behavior: "instant" }
			}, reader._iframeWindow);
			view.navigateToPosition(position, options);
			flash(target, rects);
		}
		catch (error) {
			Zotero.debug("Citation Graph: passage unavailable: " + error.name);
		}
	}

	function open(attachment, page, quote, rect) {
		return navigate(attachment, page - 1, quote, rect && [rect]);
	}

	function openDraft(attachment, { position }) {
		return navigate(attachment, position.pageIndex, "", position.rects);
	}

	return { open, markDraft, openDraft };
})();
