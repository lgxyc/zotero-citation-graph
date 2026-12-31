/* exported ParallelReader */
/* global Zotero, Components, ParallelTranslation, ParallelLayout, PaperChat, NativeNotes, Notices */
"use strict";

var ParallelReader = (() => {
	const sessions = new Map();
	const toolbars = new Map();
	const css = `
.parallel-reader { display:flex; flex-direction:column; min-width:0; background:Canvas; color:CanvasText;
	font:13px/1.5 system-ui; border-inline-start:1px solid #8885; z-index:1; user-select:text }
.parallel-reader.full { position:absolute; inset:0 }
.primary-view:has(> .parallel-reader) > iframe { min-width:0 }
.parallel-reader .parallel-bar { display:flex; flex-wrap:wrap; align-items:center; gap:5px; padding:6px 9px; border-bottom:1px solid #8884 }
.parallel-reader :is(button,select) { font:inherit; background:transparent; color:inherit; border:1px solid #8886;
	border-radius:5px; padding:3px 6px; min-height:26px; max-width:100%; cursor:pointer }
.parallel-reader button:hover,.parallel-reader [aria-pressed=true] { background:#5894f52b; border-color:#598fed }
.parallel-reader button:disabled { opacity:.5; cursor:default }
.parallel-reader .parallel-pages { overflow:auto; flex:1; min-height:0; overscroll-behavior:contain; overflow-anchor:none;
	padding:0 clamp(8px,4%,38px); font:16px/1.8 Georgia,"Songti SC",serif; overflow-wrap:anywhere; user-select:text }
.parallel-reader article { margin:auto; max-width:45em; padding-bottom:1em }
.parallel-reader article header { font:12px/2 system-ui; opacity:.7; text-align:center; border-bottom:1px solid #8884; margin:1em 0 }
.parallel-reader [data-block] { cursor:text; padding:.35em .55em; margin:0; border-radius:4px; white-space:pre-wrap; user-select:text }
.parallel-reader [data-block][data-current] { background:#5894f52b; outline:1px solid #5894f579 }
.parallel-reader [data-chosen] { box-shadow:inset 3px 0 #598fed }
.parallel-reader [data-pending] { opacity:.72 }
.parallel-reader :is(canvas,img) { display:block; max-width:100%; height:auto; margin:auto }
.parallel-reader output { display:block; max-height:22%; overflow:auto; white-space:pre-wrap; padding:4px 10px; overflow-wrap:anywhere }
.parallel-reader output:empty { display:none }
.parallel-grip { width:6px; flex:none; cursor:col-resize; background:#8882; touch-action:none }
.parallel-grip:is(:hover,:focus) { background:#598fed }
`;

	function element(doc, tag, text, className) {
		const node = doc.createElement(tag);
		if (text) node.textContent = text;
		if (className) node.className = className;
		return node;
	}

	function button(doc, label, action) {
		const node = element(doc, "button", label);
		node.type = "button";
		node.addEventListener("click", action);
		return node;
	}

	function menu(doc, label, choices) {
		const node = element(doc, "select");
		node.setAttribute("aria-label", label);
		for (const option of choices) {
			const item = element(doc, "option", option.label);
			item.value = option.id;
			node.append(item);
		}
		return node;
	}

	function preference(name) {
		try { return JSON.parse(Zotero.Prefs.get("citationgraph.parallel." + name) || "{}") || {}; }
		catch { return {}; }
	}

	function save(name, value) {
		try { Zotero.Prefs.set("citationgraph.parallel." + name, JSON.stringify(value)); }
		catch (error) { Zotero.logError(error); }
	}

	function project(viewport, [x1, y1, x2, y2]) {
		const [a, b] = viewport.convertToViewportPoint(x1, y1);
		const [c, d] = viewport.convertToViewportPoint(x2, y2);
		return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
	}

	function bounds(viewport, block) {
		const rects = viewport ? block.rects.map(rect => project(viewport, rect)) : block.rects;
		return [Math.min(...rects.map(r => r[0])), Math.min(...rects.map(r => r[1])),
			Math.max(...rects.map(r => r[2])), Math.max(...rects.map(r => r[3]))];
	}

	function pageBox({ div, viewport }) {
		const rect = div.getBoundingClientRect();
		const sx = rect.width / (div.offsetWidth || rect.width || 1);
		const sy = rect.height / (div.offsetHeight || rect.height || 1);
		return {
			left: rect.left + div.clientLeft * sx, top: rect.top + div.clientTop * sy,
			x: div.clientWidth * sx / viewport.width || 1, y: div.clientHeight * sy / viewport.height || 1
		};
	}

	function highlight(page, block) {
		const doc = page.div.ownerDocument;
		const layer = element(doc, "div", "", "parallel-highlight");
		layer.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:10";
		const { viewport } = page;
		for (const rect of block.rects) {
			const [l, t, r, b] = project(viewport, rect);
			const box = element(doc, "div");
			box.style.cssText = "position:absolute;background:#5894f54d;border-radius:2px";
			box.style.left = 100 * l / viewport.width + "%";
			box.style.top = 100 * t / viewport.height + "%";
			box.style.width = 100 * (r - l) / viewport.width + "%";
			box.style.height = 100 * (b - t) / viewport.height + "%";
			layer.append(box);
		}
		page.div.append(layer);
		return layer;
	}

	function mount(reader, doc, attachment) {
		const view = reader._internalReader?._primaryView;
		const pdf = view?._iframeWindow;
		const viewer = pdf?.PDFViewerApplication?.pdfViewer;
		const source = pdf?.document.getElementById("viewerContainer");
		const frame = view?._iframe;
		if (!viewer?.pagesCount || !source || !frame?.parentElement) throw Error("请等待 PDF 加载完成后再打开双语阅读。");
		const win = doc.defaultView;
		const pane = element(doc, "section", "", "parallel-reader");
		pane.setAttribute("aria-label", "双语阅读");
		const grip = element(doc, "div", "", "parallel-grip");
		grip.tabIndex = 0;
		grip.setAttribute("role", "separator");
		grip.setAttribute("aria-orientation", "vertical");
		grip.setAttribute("aria-label", "调整译文宽度");
		const bar = element(doc, "div", "", "parallel-bar");
		const pages = element(doc, "div", "", "parallel-pages");
		pages.tabIndex = 0;
		const actions = element(doc, "div", "", "parallel-bar");
		const message = element(doc, "output");
		const progress = element(doc, "span");
		const language = menu(doc, "目标语言", [{ id: "zh", label: "中文" }, { id: "en", label: "English" }]);
		const service = menu(doc, "翻译服务", ParallelTranslation.services());
		const settings = preference("settings");
		const positionKey = "position." + attachment.libraryID + "." + attachment.key;
		let restore = preference(positionKey);
		if (Array.from(service.options).some(item => item.value === settings.service)) service.value = settings.service;
		if (settings.target === "en") language.value = "en";
		const rows = new Map();
		const sections = [];
		const pending = new Set();
		const cleanups = [];
		let active, chosen, layer, session, request = 0, closed = false;
		let sync = restore.sync !== false, ratio = Number.isFinite(settings.width) ? settings.width : 50, running = false;
		let priority = viewer.currentPageNumber - 1;
		if (!sync && Number.isInteger(restore.index) && restore.index >= 0 && restore.index < viewer.pagesCount) priority = restore.index;
		else restore = null;
		let parsed = false, done = 0, total = 0;
		let driver = source;
		let animation = 0;
		const expected = new Map();

		function listen(target, name, handler, capture = false) {
			target.addEventListener(name, handler, capture);
			cleanups.push(() => target.removeEventListener(name, handler, capture));
		}
		function status(value) { message.textContent = value; }
		function saveSettings() {
			save("settings", { width: ratio, service: service.value, target: language.value });
		}
		function savePosition() {
			if (sync) return save(positionKey, { sync });
			const { row, index, fraction } = currentTranslation();
			if (row) save(positionKey, { sync, index, id: row.block.id, fraction });
		}
		function reflow(change) {
			const { row, fraction } = currentTranslation();
			change();
			if (!row) return;
			align(row, pages, fraction);
			driver = pages;
			schedule();
		}
		function resize(value) {
			reflow(() => {
				ratio = Math.max(20, Math.min(value, 80));
				pane.style.flex = "0 0 " + ratio + "%";
				grip.setAttribute("aria-valuenow", Math.round(ratio));
			});
		}
		function close() {
			if (closed) return;
			savePosition();
			closed = true;
			sessions.delete(doc);
			session?.close();
			win.cancelAnimationFrame(animation);
			for (const undo of cleanups) undo();
			layer?.remove();
			grip.remove();
			pane.remove();
			doc.querySelector(".parallel-toggle")?.setAttribute("aria-pressed", "false");
		}
		function setScroll(node, top) {
			node.scrollTop = top;
			expected.set(node, node.scrollTop);
		}
		function prioritize(index) {
			priority = index;
			session.prioritize(index);
		}
		function choose(row) {
			chosen?.node.removeAttribute("data-chosen");
			chosen = row;
			chosen?.node.setAttribute("data-chosen", "");
		}
		function select(row) {
			if (!row || (active === row && layer?.isConnected)) return;
			active?.node.removeAttribute("data-current");
			layer?.remove();
			active = row;
			row.node.setAttribute("data-current", "");
			layer = highlight(viewer.getPageView(row.block.pageIndex), row.block);
			if (row.block.pageIndex !== priority) prioritize(row.block.pageIndex);
		}
		function align(row, target, fraction = 0.5, reveal = false) {
			if (!row) return;
			const { block, node } = row;
			let top, height;
			if (target === pages) {
				const rect = node.getBoundingClientRect();
				top = rect.top - pages.getBoundingClientRect().top;
				height = rect.height;
			}
			else {
				const page = viewer.getPageView(block.pageIndex);
				const [left, y, right, bottom] = bounds(page.viewport, block);
				const box = pageBox(page);
				const container = source.getBoundingClientRect();
				top = box.top + y * box.y - container.top;
				height = (bottom - y) * box.y;
				const offset = box.left - container.left;
				if (offset + right * box.x < 0 || offset + left * box.x > source.clientWidth)
					source.scrollLeft += offset + ((left + right) * box.x - source.clientWidth) / 2;
			}
			if (!reveal || top + height < 0 || top > target.clientHeight)
				setScroll(target, target.scrollTop + top + fraction * height - target.clientHeight * .35);
		}
		function sourceRow(x, y, pageIndex, requireHit = false) {
			const page = viewer.getPageView(pageIndex);
			const blocks = sections[pageIndex]?.blocks;
			if (!blocks?.length || !page) return;
			const box = pageBox(page);
			const [px, py] = page.viewport.convertToPdfPoint((x - box.left) / box.x, (y - box.top) / box.y);
			const block = ParallelLayout.nearest(blocks, px, py);
			if (requireHit && !block?.rects.some(([l, b, r, t]) => l <= px && px <= r && b <= py && py <= t)) return;
			return rows.get(block?.id);
		}
		function currentTranslation() {
			const rect = pages.getBoundingClientRect();
			const y = rect.top + pages.clientHeight * .35;
			let lo = 0, hi = sections.length - 1;
			while (lo < hi) {
				const mid = (lo + hi) >> 1;
				if (sections[mid].node.getBoundingClientRect().bottom < y) lo = mid + 1;
				else hi = mid;
			}
			const section = sections[lo];
			const blocks = section.blocks;
			if (!blocks?.length) return { index: lo };
			let row;
			for (const block of blocks) {
				row = rows.get(block.id);
				if (row.node.getBoundingClientRect().bottom >= y) break;
			}
			const box = row.node.getBoundingClientRect();
			return { index: lo, row, fraction: Math.max(0, Math.min(1, (y - box.top) / (box.height || 1))) };
		}
		function follow() {
			animation = 0;
			if (closed) return;
			if (driver === pages) {
				const { row, fraction, index } = currentTranslation();
				if (index !== priority) prioritize(index);
				if (sync) align(row, source, fraction);
				return;
			}
			const rect = source.getBoundingClientRect();
			const x = rect.left + rect.width * .35, y = rect.top + rect.height * .35;
			const index = Number(pdf.document.elementFromPoint(x, y)?.closest(".page")?.dataset.pageNumber
				|| viewer.currentPageNumber) - 1;
			if (index !== priority) prioritize(index);
			if (!sync) return;
			const row = sourceRow(x, y, index);
			if (!row) return;
			const page = viewer.getPageView(index);
			const [, top,, bottom] = bounds(page.viewport, row.block);
			const box = pageBox(page);
			const fraction = ((y - box.top) / box.y - top) / (bottom - top || 1);
			align(row, pages, Math.max(0, Math.min(1, fraction)));
		}
		function schedule() {
			if (!animation) animation = win.requestAnimationFrame(follow);
		}
		function scroll(node) {
			const previous = expected.get(node);
			expected.delete(node);
			if (Math.abs(previous - node.scrollTop) < 1) return;
			choose(null);
			driver = node;
			schedule();
		}
		function preserve(change) {
			const anchor = currentTranslation().row?.node;
			const top = anchor?.getBoundingClientRect().top;
			change();
			if (anchor?.isConnected) setScroll(pages, pages.scrollTop + anchor.getBoundingClientRect().top - top);
		}
		function point(event) {
			const index = Number(event.target.closest?.(".page")?.dataset.pageNumber) - 1;
			if (!Number.isInteger(index)) return;
			const row = sourceRow(event.clientX, event.clientY, index, true);
			if (!row || (event.type === "pointermove" && row === active && layer?.isConnected)) return;
			if (event.type !== "pointermove") choose(row);
			select(row);
			if (sync || event.type === "click") align(row, pages, .5, true);
		}
		function translatedPoint(event) {
			const row = rows.get(event.target.closest("[data-block]")?.dataset.block);
			if (!row || (event.type === "pointermove" && row === active && layer?.isConnected)) return;
			if (event.type !== "pointermove") choose(row);
			select(row);
			if (sync || event.type === "click") align(row, source, .5, true);
		}

		function displayAnnotations(index) {
			const section = sections[index];
			if (!section?.blocks?.length) return;
			const marks = new Map();
			for (const annotation of view._annotations || []) {
				const { position } = annotation;
				const rects = position?.pageIndex === index ? position.rects
					: position?.pageIndex + 1 === index && position.nextPageRects;
				if (!rects?.length) continue;
				for (const block of section.blocks) {
					if (!block.rects.some(([l, b, r, t]) => rects.some(([x, y, a, z]) => l < a && r > x && t > y && b < z))) continue;
					marks.set(block.id, annotation);
				}
			}
			for (const block of section.blocks) {
				const { node } = rows.get(block.id);
				const mark = marks.get(block.id);
				node.style.borderInlineStart = mark ? "4px solid " + mark.color : "";
				node.title = mark?.comment || "";
			}
		}

		function annotation({ block, translation }) {
			if (block.kind === "figure") throw Error("请在原文中使用区域批注标记图片。");
			const position = { pageIndex: block.pageIndex, rects: block.rects };
			const existing = view._annotations?.find(mark => mark.type === "highlight"
				&& mark.position.pageIndex === block.pageIndex && !mark.position.nextPageRects
				&& mark.position.rects.length === block.rects.length
				&& mark.position.rects.every((rect, i) => rect.every((n, j) => Math.abs(n - block.rects[i][j]) < .01)));
			if (existing) return existing;
			if (view._readOnly || reader._internalReader._state?.readOnly) throw Error("此 PDF 只读。");
			const clone = value => Components.utils.cloneInto(value, win);
			const meta = view.getAnnotationMeta(clone(position));
			const item = view._onAddAnnotation(clone({
				...meta, type: "highlight", color: "#ffd400", position, text: block.text, comment: translation || ""
			}), true);
			if (!item?.id) throw Error("无法写入批注。");
			displayAnnotations(block.pageIndex);
			return item;
		}
		function annotate() {
			if (!active) return status("请先选择一个段落。");
			try {
				annotation(chosen || active);
				status("已在原文高亮该段。可在 Zotero 批注中编辑评论。");
			}
			catch (error) { status(error.message); }
		}
		async function note() {
			if (!active) return status("请先选择一个段落。");
			try {
				const { block, translation } = chosen || active;
				const mark = annotation(chosen || active);
				const html = element(doc, "div");
				const link = element(doc, "a", "第 " + (block.pageIndex + 1) + " 页");
				const library = attachment.libraryID === Zotero.Libraries.userLibraryID ? "library"
					: "groups/" + Zotero.Groups.getGroupIDFromLibraryID(attachment.libraryID);
				link.href = "zotero://open-pdf/" + library + "/items/" + attachment.key + "?page=" + (block.pageIndex + 1)
					+ "&annotation=" + encodeURIComponent(mark.id);
				html.append(element(doc, "blockquote", block.text));
				if (translation) html.append(element(doc, "p", translation));
				html.append(link);
				status(await NativeNotes.add(Zotero.getMainWindow(), attachment, html.innerHTML, false));
			}
			catch (error) { status(error.message); }
		}
		function selectedText() {
			const selection = win.getSelection();
			return selection && pages.contains(selection.anchorNode) && pages.contains(selection.focusNode)
				? selection.toString().trim() : "";
		}
		async function translateSelection(text, reverse) {
			if (!text) return status("请先选中文字。");
			const token = ++request;
			status("正在翻译选区…");
			try {
				const to = reverse ? (language.value === "zh" ? "en" : "zh") : language.value;
				const answer = await session.selection(text, (chosen || active)?.block.text || "", to);
				if (token === request && !closed) status(answer);
			}
			catch (error) { if (token === request && !closed) status(error.message); }
		}
		function nativeSelection(annotation) {
			const position = annotation.position;
			const blocks = sections[position?.pageIndex]?.blocks;
			const [l, b, r, t] = position?.rects?.[0] || [];
			if (blocks?.length && Number.isFinite(l)) {
				const block = ParallelLayout.nearest(blocks, (l + r) / 2, (b + t) / 2);
				const row = rows.get(block?.id);
				choose(row);
				select(row);
				if (sync) align(row, pages, .5, true);
			}
			return () => translateSelection(annotation.text, false);
		}
		function updateProgress() {
			progress.textContent = done + " / " + total + " 段";
			if (parsed && done === total) {
				running = false;
				run.disabled = true;
				run.textContent = total ? "已完成" : "无可译文本";
			}
		}
		function begin() {
			done = total = 0;
			run.disabled = false;
			request++;
			session?.close();
			running = false;
			run.textContent = "开始翻译";
			progress.textContent = "";
			status("点击开始翻译后，原文将发送给所选服务。划词翻译按次发送选区与上下文。");
			const items = [];
			preserve(() => {
				for (const row of rows.values()) {
					if (row.crop) continue;
					row.translation = "";
					row.node.textContent = row.block.text;
					row.node.setAttribute("data-pending", "");
					items.push(row.block);
				}
			});
			session = ParallelTranslation.create({
				attachment, target: language.value, service: service.value,
				onResult(id, text) {
					const row = rows.get(id);
					if (closed || !row) return;
					preserve(() => {
						row.translation = text;
						row.node.textContent = text;
						row.node.removeAttribute("data-pending");
					});
				},
				onProgress(completed, count) {
					done = completed;
					total = count;
					updateProgress();
				},
				onError(message) {
					running = false;
					run.textContent = "继续";
					status(message);
				}
			});
			session.prioritize(priority);
			if (items.length) {
				total += items.length;
				session.add(items);
			}
		}

		function displayCrop(row, image) {
			const [left,, right] = bounds(null, row.block);
			image.style.width = (right - left) * 1.6 + "px";
			preserve(() => row.node.replaceChildren(image));
		}

		async function renderCrops(pageIndex, batch) {
			const rects = batch.map(({ block }) => bounds(null, block));
			let images = [];
			try {
				images = await view._pdfRenderer.renderRegionCrops(pageIndex, Components.utils.cloneInto(rects, win));
			}
			catch (error) {
				if (!closed) Zotero.debug("Parallel reader: crop unavailable: " + error.name);
			}
			for (const [i, row] of batch.entries()) {
				if (closed || row.batch !== batch) continue;
				if (images[i]?.startsWith("data:image/png;base64,")) {
					const image = element(doc, "img");
					image.alt = row.block.text;
					image.src = images[i];
					try {
						await image.decode();
						if (!closed && row.batch === batch) displayCrop(row, image);
						continue;
					}
					catch (error) { Zotero.debug("Parallel reader: invalid crop: " + error.name); }
				}
				if (!closed && row.batch === batch) {
					row.batch = null;
					canvasCrop(row);
				}
			}
		}

		function canvasCrop(row) {
			const { block } = row;
			const page = viewer.getPageView(block.pageIndex);
			const canvas = page.canvas;
			if (!canvas?.width || !canvas.height) return;
			const [l, t, r, b] = bounds(page.viewport, block);
			const sx = canvas.width / page.viewport.width, sy = canvas.height / page.viewport.height;
			const scale = Math.min(1, 1200 / ((r - l) * sx), 1200 / ((b - t) * sy));
			const image = element(doc, "canvas");
			image.width = Math.max(1, Math.round((r - l) * sx * scale));
			image.height = Math.max(1, Math.round((b - t) * sy * scale));
			image.setAttribute("aria-label", block.text);
			image.getContext("2d").drawImage(canvas, l * sx, t * sy, (r - l) * sx, (b - t) * sy, 0, 0, image.width, image.height);
			displayCrop(row, image);
		}

		const visibleCrops = new Set();
		const crops = new win.IntersectionObserver(entries => {
			const batches = new Map();
			for (const entry of entries) {
				const row = rows.get(entry.target.dataset.block);
				if (entry.isIntersecting) {
					visibleCrops.add(row);
					if (view._pdfRenderer?.renderRegionCrops) {
						const { pageIndex } = row.block;
						if (!batches.has(pageIndex)) batches.set(pageIndex, []);
						row.batch = batches.get(pageIndex);
						row.batch.push(row);
					}
					else canvasCrop(row);
				}
				else {
					visibleCrops.delete(row);
					row.batch = null;
					if (row.node.firstElementChild) preserve(() => { row.node.textContent = row.block.text; });
				}
			}
			for (const [index, batch] of batches) renderCrops(index, batch);
		}, { root: pages });
		cleanups.push(() => crops.disconnect());
		const bus = pdf.PDFViewerApplication.eventBus;
		function rendered(event) {
			for (const row of visibleCrops) {
				if (!row.batch && row.block.pageIndex === event.pageNumber - 1) canvasCrop(row);
			}
			if (active && !layer?.isConnected) select(active);
		}
		if (bus?.on) {
			bus.on("pagerendered", rendered);
			cleanups.push(() => bus.off("pagerendered", rendered));
		}

		async function parse() {
			while (pending.size && !closed) {
				let index = pending.values().next().value;
				for (const candidate of pending) {
					if (Math.abs(candidate - priority) < Math.abs(index - priority)) index = candidate;
				}
				pending.delete(index);
				const section = sections[index];
				try {
					const blocks = await ParallelLayout.page(view, index);
					if (closed) return;
					const fragment = doc.createDocumentFragment();
					const items = [];
					for (const block of blocks) {
						const node = element(doc, block.kind === "heading" ? "h3" : "p", block.text);
						node.dataset.block = block.id;
						const row = { block, node, crop: ["formula", "figure"].includes(block.kind) };
						rows.set(block.id, row);
						if (row.crop) crops.observe(node);
						else {
							node.setAttribute("data-pending", "");
							items.push(block);
						}
						fragment.append(node);
					}
					if (!blocks.length) fragment.append(element(doc, "p", "本页没有可提取的文字。扫描件请先进行 OCR。"));
					preserve(() => {
						section.blocks = blocks;
						section.node.style.minHeight = "";
						section.node.append(fragment);
					});
					displayAnnotations(index);
					if (items.length) {
						total += items.length;
						session.add(items);
					}
					if (restore?.index === index) {
						const row = rows.get(restore.id) || rows.get(blocks[0]?.id);
						align(row, pages, Number.isFinite(restore.fraction) ? restore.fraction : 0);
						restore = null;
					}
					if (index === priority) schedule();
				}
				catch (error) {
					if (closed) return;
					section.node.append(element(doc, "p", "本页读取失败。" + error.message));
				}
				await new Promise(resolve => win.setTimeout(resolve, 0));
			}
			parsed = true;
			updateProgress();
		}

		const run = button(doc, "开始翻译", () => {
			running = !running;
			if (running) session.resume();
			else session.pause();
			run.textContent = running ? "暂停" : "继续";
			status(running ? "" : "翻译已暂停，已完成的段落会保留。");
		});
		const lock = button(doc, "同步滚动", () => {
			sync = !sync;
			lock.setAttribute("aria-pressed", String(sync));
			if (sync) schedule();
		});
		lock.setAttribute("aria-pressed", String(sync));
		const mode = button(doc, "仅译文", () => reflow(() => {
			const full = pane.classList.toggle("full");
			// Keep PDF.js at its split width behind the full-size translated pane.
			grip.style.width = full ? "calc(" + ratio + "% + 6px)" : "";
			grip.inert = full;
			mode.textContent = full ? "双栏" : "仅译文";
		}));
		bar.append(service, language, run, progress, lock, mode, button(doc, "关闭", close));
		actions.append(button(doc, "翻译选区", () => translateSelection(selectedText(), !!(chosen || active)?.translation)),
			button(doc, "高亮原段", annotate), button(doc, "高亮并添加笔记", note),
			button(doc, "询问 Codex", async () => {
				if (!active) return status("请先选择一个段落。");
				try { await PaperChat.open(Zotero.getMainWindow(), attachment, selectedText() || (chosen || active).block.text); }
				catch (error) { status(error.message); }
			}));
		for (let i = 0; i < viewer.pagesCount; i++) {
			const node = element(doc, "article");
			node.style.minHeight = "75vh";
			node.append(element(doc, "header", "第 " + (i + 1) + " 页"));
			sections.push({ node });
			pending.add(i);
			pages.append(node);
		}
		pane.append(element(doc, "style", css), bar, pages, message, actions);
		frame.parentElement.append(grip, pane);
		resize(ratio);
		try {
			begin();
			for (const choice of [language, service]) listen(choice, "change", () => {
				saveSettings();
				begin();
			});
			listen(grip, "pointerup", saveSettings);
			listen(pages, "scrollend", savePosition);
			listen(grip, "pointerdown", event => {
				event.preventDefault();
				grip.setPointerCapture(event.pointerId);
			});
			listen(grip, "pointermove", event => {
				if (!grip.hasPointerCapture(event.pointerId)) return;
				const rect = grip.parentElement.getBoundingClientRect();
				resize(100 * (rect.right - event.clientX) / rect.width);
			});
			listen(grip, "keydown", event => {
				if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
				event.preventDefault();
				resize(ratio + (event.key === "ArrowLeft" ? 5 : -5));
				saveSettings();
			});
			for (const node of [source, pages]) {
				// A Gecko event target may be wrapped in another compartment. Keep
				// the same node identity for direction and programmatic-scroll checks.
				listen(node, "scroll", () => scroll(node));
				listen(node, "wheel", () => {
					expected.delete(node);
					driver = node;
				}, true);
				for (const type of ["pointermove", "click"]) listen(node, type, node === pages ? translatedPoint : point, true);
			}
			// Reader FocusManager cancels pointerdown at the window unless the target
			// is a built-in editor. Keep native text selection inside this pane.
			listen(pages, "pointerdown", event => event.stopPropagation());
			listen(actions, "mousedown", event => event.preventDefault());
			listen(pages, "pointerup", translatedPoint);
			listen(win, "pagehide", close);
			listen(pdf, "pagehide", close);
			listen(pdf, "resize", schedule);
			listen(win, "resize", schedule);
			if (Zotero.Notifier) {
				const observer = Zotero.Notifier.registerObserver({
					notify() {
						win.setTimeout(() => {
							if (closed) return;
							for (let index = 0; index < sections.length; index++) displayAnnotations(index);
						}, 100);
					}
				}, ["item"], "parallel-reader");
				cleanups.push(() => Zotero.Notifier.unregisterObserver(observer));
			}
			sessions.set(doc, { close, nativeSelection });
			parse().catch(error => status(error.message));
		}
		catch (error) { close(); throw error; }
	}

	function renderToolbar({ reader, doc, append }) {
		const attachment = reader.itemID && Zotero.Items.get(reader.itemID);
		if (!attachment?.isPDFAttachment() || attachment.deleted) return;
		const toggle = button(doc, "双语", () => {
			if (sessions.has(doc)) return sessions.get(doc).close();
			try {
				mount(reader, doc, attachment);
				toggle.setAttribute("aria-pressed", "true");
			}
			catch (error) { Notices.show(doc.defaultView, error.message); }
		});
		toggle.className = "toolbar-button wide-button parallel-toggle";
		toggle.title = "双语平行阅读";
		toggle.style.cssText = "width:auto;min-width:36px;padding-inline:5px;white-space:nowrap";
		toggle.setAttribute("data-tabstop", "1");
		toggle.setAttribute("aria-pressed", String(sessions.has(doc)));
		toolbars.get(doc)?.();
		const remove = () => {
			doc.defaultView?.removeEventListener("pagehide", remove);
			toolbars.delete(doc);
			toggle.remove();
		};
		toolbars.set(doc, remove);
		doc.defaultView.addEventListener("pagehide", remove);
		append(toggle);
	}
	function selection({ doc, params, append }) {
		const current = sessions.get(doc);
		if (!current || !params?.annotation?.text) return;
		const translate = button(doc, "翻译选区", current.nativeSelection(params.annotation));
		translate.className = "toolbar-button wide-button";
		translate.setAttribute("data-tabstop", "1");
		append(translate);
	}
	function shutdown() {
		for (const session of sessions.values()) session.close();
		for (const remove of toolbars.values()) remove();
	}

	return { renderToolbar, selection, shutdown };
})();
