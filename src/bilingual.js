/* exported BilingualReader */
/* global Zotero, BilingualView, BilingualTranslation, BilingualLayout, Components */

var BilingualReader = (() => {
	const panels = new Map();
	const glossaryKey = "citationgraph.glossary";

	function mark(state, pdf) {
		const spans = [];
		for (const note of pdf.getAnnotations()) {
			if (note.deleted || !["highlight", "underline"].includes(note.annotationType)) continue;
			let position;
			try { position = JSON.parse(note.annotationPosition); }
			catch { continue; }
			const rects = position?.pageIndex === state.index ? position.rects
				: position?.pageIndex === state.index - 1 && position.nextPageRects;
			if (!Array.isArray(rects) || !/^#[a-f\d]{6}$/i.test(note.annotationColor)) continue;
			for (const rect of rects) {
				if (Array.isArray(rect) && rect.length === 4) spans.push({ rect, color: note.annotationColor });
			}
		}
		for (const part of state.paragraphs) {
			const colors = new Set();
			for (const { rect: [left, bottom, right, top], color } of spans) {
				if (part.points.some(([x, y]) => x >= left && x <= right && y >= bottom && y <= top)) colors.add(color);
			}
			part.colors = [...colors];
		}
	}

	// PDF.js viewport transforms include page rotation, cropping and zoom.
	function ranges(page, viewport) {
		if (!viewport?.height || !viewport.convertToViewportPoint) return [];
		return page.paragraphs.map(({ points }, index) => {
			if (!points.length) return null;
			const y = point => viewport.convertToViewportPoint(...point)[1] / viewport.height;
			const start = y(points[0]), end = y(points.at(-1));
			return { index, start: Math.min(start, end), end: Math.max(start, end) };
		});
	}

	function anchorAt(positions, progress) {
		let nearest = null, distance = Infinity;
		for (const pos of positions) {
			if (!pos) continue;
			const delta = Math.max(pos.start - progress, progress - pos.end, 0);
			if (delta >= distance) continue;
			distance = delta;
			const span = pos.end - pos.start;
			nearest = { index: pos.index, progress: span ? Math.min(1, Math.max(0, (progress - pos.start) / span)) : 0.5 };
		}
		return distance < .045 ? nearest : null;
	}

	function mount(doc, pdf, view, button) {
		const win = doc.defaultView;
		const viewer = view._iframeWindow.PDFViewerApplication.pdfViewer;
		const languages = ["简体中文", "繁體中文", "English", "日本語", "한국어", "Français", "Deutsch", "Español"];
		const container = doc.createElement("div");
		container.id = "citation-graph-bilingual";
		const languageKey = "citationgraph.translationLanguage";
		const preferred = Zotero.Prefs.get(languageKey);
		const state = {
			language: languages.includes(preferred) ? preferred : languages[0],
			glossary: Zotero.Prefs.get(glossaryKey) || "", pages: [], pageIndex: -1, progress: 0
		};
		let disposed = false, frame, task, translationScroll;
		const panel = BilingualView.mount(container, {
			languages,
			setLanguage(value) {
				if (!languages.includes(value)) return false;
				if (value === state.language) return true;
				try { Zotero.Prefs.set(languageKey, value); }
				catch { return false; }
				state.language = value;
				reset();
				return true;
			},
			saveGlossary(value) {
				if (typeof value !== "string" || value.length > 2000) return false;
				try { Zotero.Prefs.set(glossaryKey, value.trim()); }
				catch { return false; }
				return true;
			},
			retry(index) {
				task.retry(index);
				sync();
			},
			retryFailed() {
				task.retry();
				sync();
			},
			scroll(index, progress, anchor) {
				if (!state.pages.some(p => p.index === index) || !Number.isFinite(progress)) return;
				const source = viewer.getPageView(index);
				const box = source.div.getBoundingClientRect();
				const bounds = viewer.container.getBoundingClientRect();
				const range = anchor && ranges(task.pages[index], source.viewport)[anchor.index];
				if (range) progress = range.start + (range.end - range.start) * anchor.progress;
				viewer.container.scrollTop += box.top + box.height * Math.max(0, Math.min(1, progress))
					- bounds.top - bounds.height / 2;
				translationScroll = viewer.container.scrollTop;
			},
			locate(pageIndex, index) {
				const point = state.pages.find(p => p.index === pageIndex)?.paragraphs[index]?.points[0];
				if (!point) { viewer.currentPageNumber = pageIndex + 1; return; }
				const [x, y] = point;
				const { position, options } = Components.utils.cloneInto({
					position: { pageIndex, rects: [[x, y, x + 1, y + 1]] },
					options: { block: "center", behavior: "instant" }
				}, win);
				view.navigateToPosition(position, options);
			}
		});

		function reset() {
			task?.close();
			task = null;
			translationScroll = undefined;
			state.pages = [];
			sync();
		}

		function sync() {
			if (disposed || frame) return;
			frame = win.requestAnimationFrame(() => {
				frame = 0;
				const bounds = viewer.container.getBoundingClientRect();
				const center = bounds.top + bounds.height / 2;
				let index = viewer.currentPageNumber - 1;
				if (index < 0 || !viewer.pagesCount || !bounds.height) return;
				const box = i => viewer.getPageView(i).div.getBoundingClientRect();
				// PDF.js can keep the first visible page selected across a page boundary.
				while (index + 1 < viewer.pagesCount && box(index).bottom < center) index++;
				while (index > 0 && box(index).top > center) index--;
				const rect = box(index);
				if (!rect.height) return;
				state.pageHeight = Math.min(rect.height, bounds.height * 1.4);
				state.pageIndex = index;
				state.progress = Math.max(0, Math.min(1, (center - rect.top) / rect.height));
				if (!task) {
					state.total = viewer.pagesCount;
					task = BilingualTranslation.start({ pdf, view, viewer, state, update(i) {
						if (task.pages[i].paragraphs.length) mark(task.pages[i], pdf);
						sync();
					} });
				}
				const pages = task.pages;
				state.pages = pages.slice(Math.max(0, index - 1), index + 2);
				state.failed = pages.filter(p => p.error).length;
				state.completed = pages.filter(p => !p.busy && p.paragraphs.length).length;
				state.followTranslation = translationScroll !== undefined && translationScroll === viewer.container.scrollTop;
				if (!state.followTranslation) translationScroll = undefined;
				state.edge = Math.abs(rect.top - bounds.top) <= 3 || (index === 0 && rect.top > bounds.top) ? "start"
					: Math.abs(rect.bottom - bounds.bottom) <= 3 || (index === viewer.pagesCount - 1 && rect.bottom < bounds.bottom) ? "end" : null;
				state.anchor = state.edge ? null : anchorAt(ranges(pages[index], viewer.getPageView(index).viewport), state.progress);
				panel.render(state);
			});
		}

		function close() {
			if (disposed) return;
			disposed = true;
			task?.close();
			button.setAttribute("aria-pressed", "false");
			win.cancelAnimationFrame(frame);
			win.removeEventListener("pagehide", close);
			viewer.container.removeEventListener("scroll", sync);
			view._iframeWindow.removeEventListener("resize", sync);
			Zotero.Notifier.unregisterObserver(observer);
			Zotero.Prefs.unregisterObserver(prefObserver);
			panel.dispose();
			disposeLayout();
			panels.delete(doc);
		}
		const disposeLayout = BilingualLayout.mount({ doc, container, viewer, sync });
		const observer = Zotero.Notifier.registerObserver({
			notify(action, type, ids) {
				if (ids.includes(pdf.id) && pdf.deleted) return close();
				if (action !== "delete" && !ids.some(id => Zotero.Items.get(id)?.parentID === pdf.id)) return;
				if (!task) return;
				task.pages.forEach((page, index) => {
					if (!page.paragraphs.length) return;
					mark(page, pdf);
					task.pages[index] = { ...page };
				});
				sync();
			}
		}, ["item"], "citationGraphBilingual");
		const prefObserver = Zotero.Prefs.registerObserver(glossaryKey, () => {
			state.glossary = Zotero.Prefs.get(glossaryKey) || "";
			reset();
		});
		panels.set(doc, close);
		win.addEventListener("pagehide", close);
		viewer.container.addEventListener("scroll", sync);
		view._iframeWindow.addEventListener("resize", sync);
		button.setAttribute("aria-pressed", "true");
		sync();
	}

	function toolbar({ doc, reader, append }) {
		const pdf = reader.itemID && Zotero.Items.get(reader.itemID);
		if (!pdf || pdf.deleted || !pdf.isPDFAttachment()) return;
		const button = doc.createElement("button");
		button.className = "citation-graph-bilingual";
		button.type = "button";
		button.title = "双语阅读 · 自动将全文文字和术语表发送给 Codex 翻译，关闭暂停";
		button.setAttribute("aria-label", "双语阅读");
		button.setAttribute("aria-pressed", "false");
		button.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:4px;border-radius:5px;cursor:pointer";
		const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("viewBox", "0 0 24 24");
		svg.setAttribute("width", "19");
		svg.setAttribute("height", "19");
		svg.setAttribute("aria-hidden", "true");
		const path = doc.createElementNS(svg.namespaceURI, "path");
		path.setAttribute("d", "M2 5h12M8 2v3m3 0c-1 5-4 9-9 12M5 8c1 3 3 5 6 7m1 6 5-12 5 12m-8-4h6");
		path.setAttribute("stroke", "currentColor");
		path.setAttribute("stroke-width", "1.8");
		path.setAttribute("stroke-linecap", "round");
		path.setAttribute("fill", "none");
		svg.append(path);
		button.append(svg);
		button.addEventListener("click", async () => {
			if (panels.has(doc)) return panels.get(doc)();
			try {
				const view = reader._internalReader._primaryView;
				await view.initializedPromise;
				if (!panels.has(doc) && button.isConnected && !pdf.deleted) mount(doc, pdf, view, button);
			}
			catch (error) {
				Zotero.logError(error);
				Zotero.getMainWindow().alert("当前阅读器无法打开双语阅读，请重新打开 PDF。");
			}
		});
		append(button);
	}
	return { toolbar, shutdown() { for (const close of panels.values()) close(); } };
})();
