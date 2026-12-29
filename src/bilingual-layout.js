/* exported BilingualLayout */
/* global Zotero */
"use strict";

var BilingualLayout = {
	mount({ doc, container, viewer, sync }) {
		const win = doc.defaultView;
		const split = doc.getElementById("split-view");
		const preference = "citationgraph.translationWidth";
		const defaultWidth = 46;
		const originalScale = viewer.currentScaleValue;
		const rtl = win.getComputedStyle(doc.body).direction === "rtl";
		const style = doc.createElement("style");
		// The PDF frame and Zotero's interaction overlay are separate siblings.
		style.textContent = `
			.citation-graph-bilingual[aria-pressed=true] { color:var(--accent-blue,#3167ba); background:rgba(60,120,220,.12) }
			body.cg-parallel { --cg-available:100%; --cg-end:calc(var(--cg-available) * var(--cg-ratio)) }
			body.cg-parallel.sidebar-open { --cg-available:calc(100% - var(--sidebar-width)) }
			body.cg-parallel #split-view,body.cg-parallel .split-view { inset-inline-end:var(--cg-end) }
			#citation-graph-bilingual {
				position:absolute; top:41px; bottom:var(--bottom-placeholder-height); inset-inline-end:0;
				width:var(--cg-end); z-index:22; box-sizing:border-box; padding-inline-start:1px;
			}
			.cg-reader-splitter {
				position:absolute; inset-block:0; inset-inline-start:0; width:1px; z-index:2;
				background:var(--color-panedivider,#8885); cursor:col-resize; touch-action:none;
			}
			.cg-reader-splitter::before { content:""; position:absolute; inset:0 -5px }
			.cg-reader-splitter:is(:hover,:focus-visible,.dragging) {
				background:Highlight; box-shadow:0 0 0 1px Highlight; outline:none;
			}
			.cg-reader-splitter.dragging::after { content:""; position:fixed; inset:0 }
		`;
		const pdfStyle = viewer.container.ownerDocument.createElement("style");
		pdfStyle.textContent = `
			#viewerContainer {
				scrollbar-width:thin; scrollbar-color:transparent transparent;
			}
			#viewerContainer:is(:hover,:focus-within) {
				scrollbar-color:light-dark(#20242c47,#fff5) transparent;
			}
		`;
		const handle = doc.createElement("div");
		handle.className = "cg-reader-splitter";
		handle.tabIndex = 0;
		handle.setAttribute("role", "separator");
		handle.setAttribute("aria-orientation", "vertical");
		handle.setAttribute("aria-label", "调整原文宽度");
		handle.setAttribute("aria-controls", split.id);
		handle.title = "拖动调整宽度，双击恢复默认";
		let width = Zotero.Prefs.get(preference) || defaultWidth;
		let available = 0, min = 25;

		function resize(percent) {
			width = Math.max(min, Math.min(100 - min, percent));
			doc.body.style.setProperty("--cg-ratio", width / 100);
			handle.setAttribute("aria-valuenow", Math.round(100 - width));
		}
		function save() {
			Zotero.Prefs.set(preference, Math.round(width));
		}
		handle.addEventListener("pointerdown", event => {
			if (event.button || !event.isPrimary) return;
			event.preventDefault();
			handle.setPointerCapture(event.pointerId);
			handle.classList.add("dragging");
		});
		handle.addEventListener("pointermove", event => {
			if (!handle.hasPointerCapture(event.pointerId) || !available) return;
			const offset = rtl ? event.clientX : doc.documentElement.clientWidth - event.clientX;
			resize(100 * offset / available);
		});
		handle.addEventListener("lostpointercapture", () => {
			handle.classList.remove("dragging");
			save();
		});
		handle.addEventListener("dblclick", () => {
			resize(defaultWidth);
			save();
		});
		handle.addEventListener("keydown", event => {
			const step = rtl ? -2 : 2;
			const widths = { ArrowLeft: width + step, ArrowRight: width - step, Home: 100 - min, End: min };
			if (!Object.hasOwn(widths, event.key)) return;
			event.preventDefault();
			event.stopPropagation();
			resize(widths[event.key]);
			save();
		});

		container.append(style, handle);
		viewer.container.ownerDocument.head.append(pdfStyle);
		doc.body.append(container);
		doc.body.classList.add("cg-parallel");
		resize(width);
		const observer = new win.ResizeObserver(() => {
			const next = Math.round(split.getBoundingClientRect().width + container.getBoundingClientRect().width);
			if (next && available !== next) {
				available = next;
				min = Math.max(25, Math.min(40, Math.ceil(200 / available * 100)));
				handle.setAttribute("aria-valuemin", min);
				handle.setAttribute("aria-valuemax", 100 - min);
				resize(Zotero.Prefs.get(preference) || defaultWidth);
			}
			// PDF.js computes a pixel scale. Reapply the fit after the iframe changes size.
			if (viewer.currentScaleValue === "page-width") viewer.currentScaleValue = "page-width";
			sync();
		});
		observer.observe(split);
		observer.observe(container);
		viewer.currentScaleValue = "page-width";
		return () => {
			observer.disconnect();
			doc.body.classList.remove("cg-parallel");
			doc.body.style.removeProperty("--cg-ratio");
			container.remove();
			pdfStyle.remove();
			if (originalScale && viewer.currentScaleValue === "page-width") viewer.currentScaleValue = originalScale;
		};
	}
};
