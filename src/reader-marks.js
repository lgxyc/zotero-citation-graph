/* exported ReaderMarks */
/* global Zotero, Components */
"use strict";

var ReaderMarks = (() => {
	const readers = new Map();
	const writes = new Map();

	function validRect(rect) {
		return Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite)
			&& rect[0] < rect[2] && rect[1] < rect[3];
	}

	function valid(mark) {
		return Number.isSafeInteger(mark?.page) && mark.page > 0 && typeof mark.text === "string"
			&& (mark.type === "书签" ? Number.isFinite(mark.x) && Number.isFinite(mark.y)
				: mark.type === "固定译文" && typeof mark.translation === "string" && typeof mark.language === "string"
				&& Array.isArray(mark.rects) && mark.rects.length && mark.rects.every(validRect)
				&& (!mark.nextPageRects || mark.nextPageRects.every(validRect)));
	}

	async function records(pdf, change) {
		const { PathUtils, IOUtils } = Zotero.getMainWindow();
		const dir = PathUtils.join(PathUtils.profileDir, "citation-graph-marks");
		const path = PathUtils.join(dir, pdf.libraryID + "-" + pdf.key + ".json");
		const saved = await IOUtils.exists(path) ? await IOUtils.readJSON(path) : [];
		if (!Array.isArray(saved) || !saved.every(valid)) throw Error("无法识别已有书签或译文，已保留原文件。");
		if (change) {
			if (pdf.deleted) throw Error("附件已删除。");
			change(saved);
			if (!saved.every(valid)) throw Error("缺少有效的 PDF 位置。");
			await IOUtils.makeDirectory(dir, { ignoreExisting: true });
			await IOUtils.writeJSON(path, saved, { tmpPath: path + ".tmp" });
		}
		return saved;
	}

	// Detached reader windows can edit the same attachment. Serialize read-modify-write per PDF.
	function update(pdf, change) {
		const task = (writes.get(pdf.id) || Promise.resolve()).then(async () => {
			const saved = await records(pdf, change);
			for (const state of readers.values()) {
				if (state.pdf.id !== pdf.id) continue;
				try { state.refresh(saved); }
				catch (error) { Zotero.logError(error); }
			}
		});
		const done = task.catch(() => {}).finally(() => {
			if (writes.get(pdf.id) === done) writes.delete(pdf.id);
		});
		writes.set(pdf.id, done);
		return task;
	}

	function save(pdf, mark, previous) {
		return update(pdf, saved => {
			const index = saved.findIndex(item => JSON.stringify(item) === JSON.stringify(previous || mark));
			if (previous && index < 0) throw Error("标记已更改，请重新打开导航。");
			if (index < 0) saved.push(mark);
			else if (mark) saved[index] = mark;
			else saved.splice(index, 1);
		});
	}

	function band(page, rect, color) {
		const { div, viewport } = page;
		const doc = div.ownerDocument;
		const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(Components.utils.cloneInto(rect, doc.defaultView));
		const node = doc.createElement("div");
		node.style.cssText = "position:absolute;pointer-events:none;z-index:9;background:" + color;
		node.style.left = Math.min(x1, x2) / viewport.width * 100 + "%";
		node.style.top = Math.min(y1, y2) / viewport.height * 100 + "%";
		node.style.width = Math.abs(x2 - x1) / viewport.width * 100 + "%";
		node.style.height = Math.abs(y2 - y1) / viewport.height * 100 + "%";
		div.append(node);
		return node;
	}

	async function attach(doc, reader, pdf) {
		if (readers.has(doc)) return;
		await reader._initPromise;
		const view = reader._internalReader._primaryView;
		await view.initializedPromise;
		if (readers.has(doc) || !doc.body?.isConnected || pdf.deleted) return;
		const { pdfViewer, eventBus } = view._iframeWindow.PDFViewerApplication;
		const marks = new Map();
		const state = { pdf, saved: [], refresh, close };
		readers.set(doc, state);
		function paint({ pageNumber }) {
			if (pageNumber > pdfViewer.pagesCount) return;
			const page = pdfViewer.getPageView(pageNumber - 1);
			if (!page?.div || !page.pdfPage) return;
			for (const node of page.div.querySelectorAll(".cg-pinned-text")) node.remove();
			for (const rect of marks.get(pageNumber) || []) {
				band(page, rect, "#31bfa637").className = "cg-pinned-text";
			}
		}
		function refresh(saved) {
			const pages = new Set(marks.keys());
			marks.clear();
			function add(page, rects) {
				if (!rects?.length) return;
				if (!marks.has(page)) marks.set(page, []);
				marks.get(page).push(...rects);
				pages.add(page);
			}
			for (const item of saved) {
				add(item.page, item.rects);
				add(item.page + 1, item.nextPageRects);
			}
			state.saved = saved;
			state.changed?.(saved);
			for (const pageNumber of pages) paint({ pageNumber });
		}
		function close() {
			readers.delete(doc);
			eventBus?.off?.("pagerendered", paint);
			doc.defaultView.removeEventListener("pagehide", close);
			state.changed = null;
			refresh([]);
		}
		eventBus?.on("pagerendered", paint);
		doc.defaultView.addEventListener("pagehide", close);
		const before = state.saved;
		const saved = await records(pdf);
		if (state.saved === before && readers.get(doc) === state) refresh(saved);
	}

	async function watch(doc, pdf, changed) {
		const state = readers.get(doc);
		if (state) state.changed = changed;
		const before = state?.saved;
		const saved = await records(pdf);
		if (!state || (state.changed === changed && before === state.saved)) changed(saved);
	}

	function point(viewer) {
		const { container, currentPageNumber: page } = viewer;
		const box = viewer.getPageView(page - 1).div.getBoundingClientRect();
		const bounds = container.getBoundingClientRect();
		return { page, x: (bounds.left - box.left) / box.width, y: (bounds.top - box.top) / box.height };
	}

	function restore(viewer, { page, x, y }) {
		if (page > viewer.pagesCount) throw Error("页码已失效。");
		viewer.currentPageNumber = page;
		const { container } = viewer;
		const box = viewer.getPageView(page - 1).div.getBoundingClientRect();
		const bounds = container.getBoundingClientRect();
		container.scrollLeft += box.left + box.width * x - bounds.left;
		container.scrollTop += box.top + box.height * y - bounds.top;
	}

	return { save, attach, watch, point, restore, band,
		unwatch(doc) { const state = readers.get(doc); if (state) state.changed = null; },
		shutdown() { for (const state of readers.values()) state.close(); }
	};
})();
