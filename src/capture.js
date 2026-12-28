/* exported Capture */
/* global Zotero */

var Capture = {
	start(win, attachment, onImage) {
		const activeReader = () => Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
		const reader = activeReader();
		const view = reader?._internalReader?._lastView;
		const pdf = view?._iframeWindow;
		const viewer = pdf?.PDFViewerApplication?.pdfViewer;
		if (!viewer || reader.itemID !== attachment.id) throw Error("请先在阅读器中打开这篇 PDF");
		// The PDF viewer handles pointer events in the capture phase, even for overlays.
		const frame = view._iframe;
		const doc = frame.ownerDocument;
		const bounds = frame.getBoundingClientRect();
		const layer = doc.createElement("div");
		layer.className = "citation-graph-capture";
		layer.tabIndex = -1;
		layer.style.cssText = "position:fixed;z-index:2147483647;cursor:crosshair;touch-action:none;user-select:none;outline:none;overflow:hidden;background:rgba(0,0,0,.12)";
		for (const key of ["top", "left", "width", "height"]) layer.style[key] = bounds[key] + "px";
		const hint = doc.createElement("div");
		hint.textContent = "拖动框选 · Esc 取消";
		hint.style.cssText = "position:absolute;top:16px;left:50%;transform:translateX(-50%);padding:7px 14px;background:#222;color:white;border-radius:20px;font-size:14px;pointer-events:none";
		const box = doc.createElement("div");
		box.style.cssText = "position:absolute;outline:2px solid #2979ff;box-shadow:0 0 0 100vmax #0003;pointer-events:none";
		layer.append(hint);
		let drag;
		let done = false;

		function finish(image, error) {
			if (done) return;
			done = true;
			pdf.removeEventListener("resize", cancel);
			pdf.removeEventListener("pagehide", cancel);
			layer.remove();
			onImage(image, error);
		}
		function cancel() {
			finish(null);
		}
		function region(event) {
			const { rect, x, y } = drag;
			const endX = Math.min(rect.right, Math.max(rect.left, event.clientX - bounds.left));
			const endY = Math.min(rect.bottom, Math.max(rect.top, event.clientY - bounds.top));
			return {
				left: Math.min(x, endX), top: Math.min(y, endY),
				width: Math.abs(x - endX), height: Math.abs(y - endY)
			};
		}
		layer.addEventListener("pointerdown", event => {
			if (event.button !== 0 || drag) return;
			event.preventDefault();
			const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
			const page = Number(pdf.document.elementFromPoint(x, y)?.closest(".page")?.dataset.pageNumber);
			const canvas = page && viewer.getPageView(page - 1)?.canvas;
			const rect = canvas && canvas.getBoundingClientRect();
			if (!rect || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
			drag = { page, canvas, rect, x, y, id: event.pointerId };
			if (event.isTrusted) layer.setPointerCapture(event.pointerId);
			layer.style.background = "transparent";
			hint.replaceWith(box);
		});
		layer.addEventListener("pointermove", event => {
			if (drag?.id !== event.pointerId) return;
			for (const [key, value] of Object.entries(region(event))) box.style[key] = value + "px";
		});
		layer.addEventListener("pointerup", event => {
			if (drag?.id !== event.pointerId) return;
			const { left, top, width, height } = region(event);
			if (width < 3 || height < 3 || activeReader() !== reader) return cancel();
			const { page, canvas, rect } = drag;
			if (!canvas.isConnected || !canvas.width || !canvas.height) return finish(null, Error("请等 PDF 加载完成后再截图"));
			const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
			const scale = Math.min(1, 2048 / Math.max(width * sx, height * sy));
			const crop = doc.createElement("canvas");
			crop.width = Math.max(1, Math.round(width * sx * scale));
			crop.height = Math.max(1, Math.round(height * sy * scale));
			let url;
			try {
				crop.getContext("2d").drawImage(canvas, (left - rect.left) * sx, (top - rect.top) * sy,
					width * sx, height * sy, 0, 0, crop.width, crop.height);
				url = crop.toDataURL("image/png");
			}
			catch (error) {
				return finish(null, error);
			}
			const viewport = viewer.getPageView(page - 1)?.viewport;
			const image = { page, url };
			if (viewport) {
				const point = (x, y) => viewport.convertToPdfPoint((x - rect.left) / rect.width * viewport.width,
					(y - rect.top) / rect.height * viewport.height);
				const [x1, y1] = point(left, top), [x2, y2] = point(left + width, top + height);
				image.rect = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
			}
			finish(image);
		});
		layer.addEventListener("keydown", event => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				cancel();
			}
		});
		layer.addEventListener("pointercancel", cancel);
		layer.addEventListener("blur", cancel);
		pdf.addEventListener("resize", cancel);
		pdf.addEventListener("pagehide", cancel);
		doc.body.append(layer);
		layer.focus();
		return cancel;
	}
};
