/* exported ReaderElements */
/* global Zotero, BilingualText, Capture, Passage, PaperChat, validatedImages */

var ReaderElements = (() => {
	const panels = new Map();
	const kinds = ["插图", "表格", "算法", "公式", "参考文献", "段落"];
	const caption = /^(figure|fig\.?|table|algorithm|alg\.?|图|表|算法)\s*(?:[A-Z]?\d+(?:[.-]\d+)*[a-z]?|[IVXLCDM]+|[一二三四五六七八九十]+)(?=$|[\s:：.。,，、(（–—-]|[\u4e00-\u9fff])/i;
	const refNumber = /^(?:\[\s*(\d{1,5})\s*\]|(\d{1,5})[.、](?=\s|$))/;
	const equation = /\(\s*(?:[a-z]\.?\s*)?\d+(?:\.\d+)*[a-z]?\s*\)$/i;

	function classify(text) {
		const match = caption.exec(text);
		if (match && !/^\s*(?:shows?|illustrates?|presents?|depicts?|lists?|is|was|gives?|describes?|compares?|reports?|contains?|and|in)\b|^\s*(?:展示|显示|给出|中的|所示|列出)/i.test(text.slice(match[0].length))) {
			if (/^(?:fig|图)/i.test(match[1])) return "插图";
			return /^(?:tab|表)/i.test(match[1]) ? "表格" : "算法";
		}
		if (equation.test(text) && (text.replace(equation, "").trim() === "" || /[=+∑∏∫∈≤≥≈→∥∝≔≠]/.test(text))) return "公式";
		return "段落";
	}

	function scan(chars, box, page, state, markdown) {
		const lines = BilingualText.order(BilingualText.lines(chars), box);
		if (!lines.length && markdown) {
			for (const line of markdown.split(/\r?\n/)) {
				const text = line.trim().replace(/^#{1,6}\s+/, "");
				if (text && !/^!\[.*?\]\(|^<!--/.test(text)) lines.push({ text });
			}
		}
		const entries = [];
		let active, previous;
		for (const row of lines) {
			const raw = row.text.trim();
			const text = raw.normalize("NFKC");
			if (/^(?:(?:[IVX]+|\d+)[.\s]+)?(?:references|bibliography|参考文献)\s*[:：]?$/i.test(text)) {
				state.references = true;
				active = null;
				continue;
			}
			if (/^(?:appendix|appendices|acknowledg(?:e)?ments?|supplementary material)\b|^(?:附录|致谢)/i.test(text)) {
				state.references = false;
				active = null;
			}
			const match = state.references && text.match(refNumber);
			const number = match ? Number(match[1] || match[2]) : null;
			const type = state.references ? "参考文献" : classify(text);
			if (!row.height) {
				entries.push({ text: raw, type: /^\$\$.+\$\$$/.test(raw) ? "公式" : type, page, number });
				continue;
			}
			const rect = [row.x, row.cy - row.height / 2, row.right, row.cy + row.height / 2];
			const sameLine = active && Math.abs(previous.cy - row.cy) < row.height * .45 && row.x >= previous.right - 1;
			const nextLine = active && previous.cy - row.cy >= row.height * .45 && previous.cy - row.cy <= row.height * 1.8
				&& row.x < previous.right && row.right > previous.x;
			// Equation numbers often occupy a separate PDF text run at the right margin.
			const equationTag = sameLine && type === "公式" && text.replace(equation, "") === ""
				&& active.type === "段落" && active.rect[3] - active.rect[1] < row.height * 2;
			const wrapped = nextLine && (state.references ? (!previous.end || row.x > active.rect[0] + 2)
				: !previous.end && type === "段落" && active.type !== "公式");
			if (!number && active && (equationTag || wrapped || (sameLine && type === "段落" && row.x - previous.right < 3 * row.height)
				|| (sameLine && state.references && active.number && row.x - previous.right < 4 * row.height))) {
				if (equationTag) active.type = type;
				active.text += (active.text.endsWith("-") ? "" : " ") + raw;
				for (let i = 0; i < 4; i++) active.rect[i] = (i < 2 ? Math.min : Math.max)(active.rect[i], rect[i]);
			}
			else {
				active = { text: raw, type, rect, page, number };
				entries.push(active);
			}
			previous = row;
		}
		return entries;
	}

	function citation(text) {
		const match = text?.normalize("NFKC").trim().match(/^(?:\[\s*(\d{1,5})\s*\]|(\d{1,5}))$/);
		return match ? Number(match[1] || match[2]) : null;
	}

	function create(doc, tag, text, className) {
		const node = doc.createElement(tag);
		if (className) node.className = className;
		if (text) node.textContent = text;
		if (tag === "button") node.type = "button";
		return node;
	}

	function mount(doc, pdf, view, button) {
		const win = doc.defaultView;
		const viewer = view._iframeWindow.PDFViewerApplication.pdfViewer;
		const root = create(doc, "section");
		root.id = "citation-graph-elements";
		root.setAttribute("aria-label", "论文目录与参考文献");
		const style = create(doc, "style");
		style.textContent = `
			#citation-graph-elements {
				position: fixed; inset: 48px auto auto 8px; z-index: 10000;
				width: min(344px, calc(100vw - 16px)); max-height: calc(100vh - 56px);
				box-sizing: border-box; display: flex; flex-direction: column; gap: 9px;
				border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
				background: Canvas; color: CanvasText; border-radius: 10px; padding: 12px;
				box-shadow: 0 5px 25px #0003; font: 13px/1.5 system-ui; user-select: text;
			}
			#citation-graph-elements[hidden] { display: none }
			#citation-graph-elements .bar { display: flex; align-items: center; gap: 6px }
			#citation-graph-elements .grow { flex: 1; min-width: 0 }
			#citation-graph-elements :is(button,select,input) {
				color: inherit; font: inherit; background: color-mix(in srgb,currentColor 7%,transparent);
				border-radius: 5px; border: 0; padding: 5px 8px; width: auto; height: auto;
			}
			#citation-graph-elements input[type=checkbox] { appearance: auto; flex: none; width: 15px; height: 15px; padding: 0 }
			#citation-graph-elements button { cursor: pointer; white-space: normal }
			#citation-graph-elements button:disabled { cursor: default; opacity: .55 }
			#citation-graph-elements button:enabled:hover { background: color-mix(in srgb,Highlight 16%,transparent) }
			#citation-graph-elements .list { min-height: 0; overflow: auto; overscroll-behavior: contain }
			#citation-graph-elements .entry { padding: 4px 0; border-top: 1px solid color-mix(in srgb,currentColor 12%,transparent) }
			#citation-graph-elements .jump { display: block; text-align: start; background: transparent; overflow-wrap: anywhere }
			#citation-graph-elements small { display: block; opacity: .75; font-size: 12px }
			#citation-graph-elements .pictures img { width: 42px; height: 32px; object-fit: contain; vertical-align: middle }
			#citation-graph-elements .ask:enabled { color: HighlightText; background: Highlight }
		`;
		const head = create(doc, "div", "", "bar");
		const flip = create(doc, "button", "移至右侧");
		const dismiss = create(doc, "button", "关闭");
		head.append(create(doc, "strong", "论文导航", "grow"), flip, dismiss);
		const filters = create(doc, "div", "", "bar");
		const group = create(doc, "select");
		group.setAttribute("aria-label", "元素类型");
		for (const name of ["图表与公式", ...kinds]) group.append(create(doc, "option", name));
		const query = create(doc, "input", "", "grow");
		query.type = "search";
		query.placeholder = "搜索标题、原文或编号";
		query.setAttribute("aria-label", query.placeholder);
		filters.append(group, query);
		const status = create(doc, "small");
		status.setAttribute("role", "status");
		const list = create(doc, "div", "", "list");
		const pictures = create(doc, "div", "", "bar pictures");
		const actions = create(doc, "div", "", "bar");
		const capture = create(doc, "button", "框选截图");
		const clear = create(doc, "button", "清空");
		const ask = create(doc, "button", "", "grow ask");
		actions.append(capture, clear, ask);
		root.append(style, head, filters, status, list, pictures, actions);
		doc.body.append(root);
		const matches = [], selected = new Set(), images = [];
		const entries = [];
		let closed = false, cancelCapture, scanned = 0, failed = 0, visible = 40;
		const total = viewer.pagesCount;
		function close() {
			if (closed) return;
			closed = true;
			cancelCapture?.();
			root.remove();
			button?.setAttribute("aria-expanded", "false");
			win.removeEventListener("pagehide", close);
			panels.delete(doc);
		}
		function controls() {
			clear.disabled = ask.disabled = !selected.size && !images.length;
			ask.textContent = ask.disabled ? "加入问答" : "加入问答 (" + (selected.size + images.length) + ")";
			capture.disabled = images.length >= 4;
			pictures.hidden = !images.length;
			pictures.replaceChildren();
			for (const [index, image] of images.entries()) {
				const remove = create(doc, "button");
				remove.title = "移除第 " + image.page + " 页截图";
				const img = create(doc, "img");
				img.src = image.url;
				img.alt = remove.title;
				remove.append(img);
				remove.addEventListener("click", () => { images.splice(index, 1); controls(); });
				pictures.append(remove);
			}
		}
		function entryRow(entry) {
			const row = create(doc, "div", "", "bar entry");
			const check = create(doc, "input");
			check.type = "checkbox";
			check.checked = selected.has(entry);
			check.setAttribute("aria-label", "选取文字 " + entry.text.slice(0, 70));
			check.addEventListener("change", () => {
				if (check.checked) selected.add(entry);
				else selected.delete(entry);
				controls();
			});
			const jump = create(doc, "button", entry.text, "grow jump");
			jump.prepend(create(doc, "small", entry.type + " · p. " + entry.page + (entry.rect ? "" : " · MinerU 页码定位")));
			jump.title = "定位原文";
			jump.addEventListener("click", async () => {
				try { await Passage.open(pdf, entry.page, "", entry.rect); }
				catch { status.textContent = "无法定位，请重新打开 PDF。"; }
			});
			row.append(check, jump);
			return row;
		}
		let indexed = 0;
		function render(from = 0) {
			indexed = entries.length;
			if (!from) matches.length = 0;
			const previous = matches.length;
			const text = query.value.normalize("NFKC").trim().toLowerCase();
			const number = group.value === "参考文献" ? citation(text) : null;
			for (const item of entries.slice(from)) if ((group.selectedIndex ? group.value === item.type : !["段落", "参考文献"].includes(item.type))
				&& (number === null ? item.text.normalize("NFKC").toLowerCase().includes(text) : item.number === number)) matches.push(item);
			status.textContent = (scanned < total ? "分析 " + scanned + "/" + total + " 页 · " : "")
				+ matches.length + " 项" + (failed ? " · " + failed + " 页未能读取" : "");
			if (previous > visible || (previous && previous === matches.length)) return;
			const rows = matches.slice(previous, visible).map(entryRow);
			if (!matches.length && scanned === total) rows.push(create(doc, "p", entries.length
				? "没有匹配项。可切换到段落搜索正文，或框选原图。"
				: "没有可提取的文字。可直接框选截图，或在 OCR 后重新打开。"));
			if (matches.length > visible) {
				const more = create(doc, "button", "显示更多");
				more.addEventListener("click", () => { visible += 40; render(); });
				rows.push(more);
			}
			if (previous) list.append(...rows);
			else list.replaceChildren(...rows);
		}
		function filter() {
			visible = 40;
			list.scrollTop = 0;
			render();
		}
		function showReference(number) {
			group.value = "参考文献";
			query.value = "[" + number + "]";
			filter();
			query.focus();
		}
		const main = Zotero.getMainWindow();
		ask.addEventListener("click", async () => {
			if (pdf.deleted || !main || main.closed) return void (status.textContent = "请重新打开这篇论文。");
			const panel = PaperChat.windows?.get(pdf.id) || PaperChat.panel;
			if (panel?.turn || panel?.sideTurns.size) return void (status.textContent = "请等待当前回答完成。");
			const text = [...selected].map(item => "[p. " + item.page + "] " + item.text).join("\n\n");
			try {
				await PaperChat.open(main, pdf, text, { images: images.slice() });
				close();
			}
			catch { status.textContent = "无法打开问答，请检查当前论文。"; }
		});
		capture.addEventListener("click", () => {
			root.hidden = true;
			try {
				cancelCapture = Capture.start(main, pdf, (image, error) => {
					if (closed) return;
					root.hidden = false;
					cancelCapture = null;
					try {
						if (error) throw error;
						if (image) {
							validatedImages([...images, image]);
							images.push(image);
							controls();
						}
					}
					catch (e) { status.textContent = e.message; }
				});
			}
			catch (error) { root.hidden = false; status.textContent = error.message; }
		});
		clear.addEventListener("click", () => { selected.clear(); images.length = 0; controls(); render(); });
		flip.addEventListener("click", () => {
			const right = root.style.right !== "8px";
			root.style.left = right ? "auto" : "8px";
			root.style.right = right ? "8px" : "auto";
			flip.textContent = right ? "移至左侧" : "移至右侧";
		});
		dismiss.addEventListener("click", close);
		root.addEventListener("keydown", event => {
			event.stopPropagation();
			if (event.key === "Escape") { close(); button?.focus(); }
		});
		win.addEventListener("pagehide", close);
		query.addEventListener("input", filter);
		group.addEventListener("change", filter);
		panels.set(doc, { close, showReference });
		button?.setAttribute("aria-expanded", "true");
		query.focus();
		controls();
		render();
		async function index() {
			const state = { references: false };
			let cache;
			for (let i = 0; i < total && !closed; i++) {
				try {
					await view._ensureBasicPageData(i);
					if (closed || pdf.deleted) return close();
					const chars = view._pdfPages[i].chars;
					if (!chars.length && cache === undefined) {
						cache = await BilingualText.discover(pdf, total);
						if (closed || pdf.deleted) return close();
					}
					const box = viewer.getPageView(i).viewport?.viewBox;
					for (const item of scan(chars, box, i + 1, state, cache?.[i])) entries.push(item);
				}
				catch { failed++; }
				scanned++;
				if (scanned === total || scanned % 5 === 0) {
					render(indexed);
					await Zotero.Promise.delay(0);
				}
			}
		}
		index().catch(error => { Zotero.logError(error); status.textContent = "分析中断，请关闭面板后重试。"; });
		return panels.get(doc);
	}

	async function open(doc, reader, number) {
		try {
			const pdf = Zotero.Items.get(reader.itemID);
			const view = reader._internalReader._primaryView;
			await view.initializedPromise;
			if (pdf.deleted || !doc.body?.isConnected) return;
			const panel = panels.get(doc) || mount(doc, pdf, view, doc.querySelector(".citation-graph-elements"));
			if (number) panel.showReference(number);
		}
		catch (error) {
			Zotero.logError(error);
			Zotero.getMainWindow().alert("无法打开论文导航，请重新打开 PDF。");
		}
	}
	function toolbar({ doc, reader, append }) {
		if (!reader.itemID || !Zotero.Items.get(reader.itemID)?.isPDFAttachment()) return;
		const button = create(doc, "button", "图表", "citation-graph-elements");
		button.title = "论文导航 · 图表、算法、公式、参考文献与段落";
		button.setAttribute("aria-label", button.title);
		button.setAttribute("aria-expanded", "false");
		button.style.cssText = "width:auto;min-width:36px;height:28px;padding:0 5px;cursor:pointer;font-size:12px;white-space:nowrap";
		button.addEventListener("click", () => panels.has(doc) ? panels.get(doc).close() : open(doc, reader));
		append(button);
	}
	function preview({ reader, doc, params, append }) {
		const number = citation(params?.annotation?.text);
		if (!number || !reader.itemID || !Zotero.Items.get(reader.itemID)?.isPDFAttachment()) return;
		const button = create(doc, "button", "预览参考文献 [" + number + "]", "toolbar-button wide-button");
		button.setAttribute("data-tabstop", "1");
		button.addEventListener("click", () => open(doc, reader, number));
		append(button);
	}
	return { scan, toolbar, preview, shutdown() { for (const panel of panels.values()) panel.close(); } };
})();
