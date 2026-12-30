/* exported ReaderElements */
/* global Notices, Zotero, BilingualText, Capture, Passage, PaperChat, validatedImages, ReaderMarks, PaperImport, ChatNotes */

var ReaderElements = (() => {
	const panels = new Map();
	const histories = new WeakMap();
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
				active.rects.push(rect);
				active.text += (active.text.endsWith("-") ? "" : " ") + raw;
				for (let i = 0; i < 4; i++) active.rect[i] = (i < 2 ? Math.min : Math.max)(active.rect[i], rect[i]);
			}
			else {
				active = { text: raw, type, rect: rect.slice(), rects: [rect], page, number };
				entries.push(active);
			}
			previous = row;
		}
		return entries;
	}

	function citations(text) {
		const source = text?.normalize("NFKC").trim();
		if (!source || source.length > 300) return;
		if ((source.includes("[") || source.includes("]")) && !(source.startsWith("[") && source.endsWith("]"))) return;
		const group = source.replace(/\]\s*([,、;–—−-]?)\s*\[/g, (_, separator) => separator || ",");
		const parts = group.replace(/^\[(.+)\]$/, "$1").split(/[,、;]/);
		const numbers = new Set();
		for (const part of parts) {
			const match = part.trim().match(/^(\d{1,5})(?:\s*[-–—−]\s*(\d{1,5}))?$/);
			if (!match) return;
			const start = Number(match[1]), end = Number(match[2] || start);
			if (!start || end < start || end - start >= 100) return;
			for (let i = start; i <= end; i++) numbers.add(i);
			if (numbers.size > 100) return;
		}
		return numbers;
	}

	function figure(text) {
		const label = text?.normalize("NFKC").trim();
		if (!label) return;
		const match = caption.exec(label);
		if (match?.[0] === label) return { type: classify(label), code: label.slice(match[1].length).trim().toLowerCase() };
		if (equation.exec(label)?.[0] === label) return { type: "公式", code: label.replace(/\s/g, "").toLowerCase() };
	}

	function source(text) {
		const arxiv = text.match(/(?:arxiv\s*:\s*|arxiv\.org\/(?:abs|pdf)\/)([a-z.-]+\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?\b/i);
		if (arxiv) return { id: "arXiv:" + arxiv[1], url: "https://arxiv.org/abs/" + arxiv[1] };
		const token = text.match(/\b10\.\d{4,9}\/[-._;()/:a-z\d]+/i)?.[0];
		if (!token) return;
		// A DOI suffix can contain balanced parentheses, including at its end.
		let depth = 0, end = 0;
		for (const char of token) {
			if (char === "(") depth++;
			if (char === ")") {
				if (!depth) break;
				depth--;
			}
			end++;
		}
		const doi = token.slice(0, end).replace(/[.;]+$/, "");
		if (!depth && !doi.endsWith("/")) return { id: doi, url: "https://doi.org/" + doi };
	}

	function reason(entry) {
		if (entry.type !== "段落" || !entry.rects?.length || entry.text.length < 24 || entry.text.length > 1100) return;
		if (/\b(?:we (?:propose|introduce|present|develop)|our contributions?)\b|本文(?:提出|设计|构建)|主要贡献/i.test(entry.text)) return "方法与贡献";
		if (/\b(?:limitations?|future work|remains? (?:unclear|unknown))\b|局限性|未来工作|仍有不足/i.test(entry.text)) return "局限与展望";
		if (/\b(?:results? (?:show|indicate|demonstrate)|outperforms?|improves? by|we (?:find|observe|show))\b|(?:实验|研究)结果表明|相比.{1,20}(?:提升|降低)/i.test(entry.text)) return "结果与证据";
	}

	async function highlight(pdf, entry, viewer, view) {
		if (pdf.deleted || !pdf.isEditable() || !Zotero.Libraries.get(pdf.libraryID)?.editable) throw Error("当前文库或附件为只读。");
		const pageIndex = entry.page - 1;
		const position = { pageIndex, rects: entry.rects };
		if (pdf.getAnnotations().some(note => !note.deleted && note.annotationType === "highlight"
			&& note.annotationText === entry.text && note.annotationPosition === JSON.stringify(position))) return;
		const item = new Zotero.Item("annotation");
		item.libraryID = pdf.libraryID;
		item.parentID = pdf.id;
		item.annotationType = "highlight";
		item.annotationText = entry.text;
		item.annotationColor = "#ffd400";
		const page = viewer.getPageView(pageIndex);
		item.annotationPageLabel = page.pageLabel || String(entry.page);
		const top = Math.max(0, Math.floor(page.viewport.viewBox[3] - entry.rect[3]));
		const [left, bottom, right, upper] = entry.rects[0];
		const offset = view._pdfPages[pageIndex].chars.findIndex(({ rect }) =>
			rect && rect[0] >= left && rect[0] < right && (rect[1] + rect[3]) / 2 >= bottom && (rect[1] + rect[3]) / 2 <= upper);
		item.annotationSortIndex = String(pageIndex).padStart(5, "0") + "|"
			+ String(Math.max(0, offset)).slice(0, 6).padStart(6, "0") + "|" + String(Math.min(top, 99999)).padStart(5, "0");
		item.annotationPosition = JSON.stringify(position);
		await item.saveTx({ skipSelect: true });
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
		if (!histories.has(doc)) histories.set(doc, []);
		const history = histories.get(doc);
		const root = create(doc, "section");
		root.id = "citation-graph-elements";
		root.setAttribute("aria-label", "论文目录与参考文献");
		const style = create(doc, "style");
		style.textContent = `
			#citation-graph-elements {
				position: fixed; inset: 48px auto auto 8px; z-index: 10000;
				width: min(344px, calc(100vw - 16px)); max-height: calc(100vh - 56px);
				box-sizing: border-box; overflow: auto; display: flex; flex-direction: column; gap: 9px;
				border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
				background: Canvas; color: CanvasText; border-radius: 10px; padding: 12px;
				box-shadow: 0 5px 25px #0003; font: 13px/1.5 system-ui; user-select: text; color-scheme: light dark;
				--reader-rule: color-mix(in srgb, currentColor 14%, transparent);
			}
			#citation-graph-elements [hidden], #citation-graph-elements[hidden] { display: none !important }
			#citation-graph-elements .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px }
			#citation-graph-elements .grow { flex: 1; min-width: 0 }
			#citation-graph-elements :is(button,select,input) {
				color: inherit; font: inherit; background: color-mix(in srgb,currentColor 7%,transparent);
				border-radius: 5px; border: 0; padding: 5px 8px; width: auto; height: auto; max-width: 100%; box-sizing: border-box;
			}
			#citation-graph-elements input[type=checkbox] { appearance: auto; flex: none; width: 15px; height: 15px; padding: 0 }
			#citation-graph-elements button { cursor: pointer; white-space: normal; overflow-wrap: anywhere; background: transparent }
			#citation-graph-elements :focus-visible { outline: 2px solid Highlight; outline-offset: -2px }
			#citation-graph-elements .head strong { font-size: 14px }
			#citation-graph-elements .head button { padding-inline: 5px }
			#citation-graph-elements button[aria-expanded=true] { background: color-mix(in srgb,Highlight 13%,transparent) }
			#citation-graph-elements .item-line { align-items: flex-start; flex-wrap: nowrap }
			#citation-graph-elements .item-line input { margin: 7px 0 0 }
			#citation-graph-elements .extra { min-width: 26px; padding-inline: 4px; font-weight: bold }
			#citation-graph-elements .aux { margin: 2px 0 4px 20px; gap: 2px; font-size: 12px }
			#citation-graph-elements .aux button { color: LinkText; padding: 4px 6px }
			#citation-graph-elements .abstract { width: 100%; padding: 6px; background: color-mix(in srgb, currentColor 4%, transparent); border-radius: 6px }
			#citation-graph-elements .footer { border-top: 1px solid var(--reader-rule); padding-top: 8px }
			#citation-graph-elements .footer .ask { flex: 1 1 auto }
			#citation-graph-elements .jump small { margin-bottom: 3px }
			#citation-graph-elements .tools { gap: 2px; font-size: 12px }
			#citation-graph-elements .tools button { background: color-mix(in srgb,currentColor 6%,transparent) }
			#citation-graph-elements button:disabled { cursor: default; opacity: .55 }
			#citation-graph-elements button:enabled:hover { background: color-mix(in srgb,Highlight 16%,transparent) }
			#citation-graph-elements .list { min-height: 64px; overflow: auto; overscroll-behavior: contain }
			#citation-graph-elements .entry { overflow-wrap: anywhere; padding: 4px 0; border-top: 1px solid var(--reader-rule) }
			#citation-graph-elements .jump { display: block; text-align: start; background: transparent; overflow-wrap: anywhere }
			#citation-graph-elements small { overflow-wrap: anywhere; display: block; opacity: .75; font-size: 12px }
			#citation-graph-elements .pictures img { width: 42px; height: 32px; object-fit: contain; vertical-align: middle }
			#citation-graph-elements .ask:enabled { color: HighlightText; background: Highlight }
		`;
		let expanded;
		function disclosure(label, content, aria) {
			const toggle = create(doc, "button", label);
			if (aria) toggle.setAttribute("aria-label", aria);
			toggle.setAttribute("aria-expanded", "false");
			content.hidden = true;
			function collapse(focus = false) {
				toggle.setAttribute("aria-expanded", "false");
				content.hidden = true;
				expanded = null;
				if (focus) toggle.focus();
			}
			toggle.addEventListener("click", () => {
				if (!content.hidden) return collapse();
				expanded?.();
				toggle.setAttribute("aria-expanded", "true");
				content.hidden = false;
				expanded = collapse;
			});
			return toggle;
		}
		const head = create(doc, "div", "", "bar head");
		const flip = create(doc, "button", "移至右侧");
		const dismiss = create(doc, "button", "关闭");
		const tools = create(doc, "div", "", "bar tools");
		const bookmark = create(doc, "button", "添加书签");
		const back = create(doc, "button", "返回跳转前位置");
		back.hidden = !history.length;
		const capture = create(doc, "button", "框选截图");
		tools.append(bookmark, capture, flip);
		const more = disclosure("更多", tools);
		more.title = "添加书签、框选截图、移动面板";
		head.append(create(doc, "strong", "论文导航", "grow"), back, more, dismiss);
		const filters = create(doc, "div", "", "bar");
		const group = create(doc, "select");
		group.setAttribute("aria-label", "元素类型");
		for (const name of ["图表与公式", "书签", "固定译文", "高亮建议", ...kinds]) group.append(create(doc, "option", name));
		const query = create(doc, "input", "", "grow");
		query.type = "search";
		query.placeholder = "搜索标题、原文或编号";
		query.setAttribute("aria-label", query.placeholder);
		filters.append(group, query);
		const status = create(doc, "small");
		status.setAttribute("role", "status");
		const list = create(doc, "div", "", "list");
		const pictures = create(doc, "div", "", "bar pictures");
		const actions = create(doc, "div", "", "bar footer");
		const clear = create(doc, "button", "清空");
		const ask = create(doc, "button", "", "grow ask");
		const note = create(doc, "button", "摘记");
		actions.append(clear, note, ask);
		root.append(style, head, tools, filters, status, list, pictures, actions);
		doc.body.append(root);
		const matches = [], selected = new Set(), images = [];
		const entries = [];
		let saved = [], issue = "";
		let closed = false, cancelCapture, scanned = 0, failed = 0, visible = 40;
		const total = viewer.pagesCount;
		function close() {
			if (closed) return;
			closed = true;
			ReaderMarks.unwatch(doc);
			cancelCapture?.();
			root.remove();
			button?.setAttribute("aria-expanded", "false");
			win.removeEventListener("pagehide", close);
			panels.delete(doc);
		}
		function controls() {
			actions.hidden = !selected.size && !images.length;
			ask.textContent = actions.hidden ? "加入问答" : "加入问答 (" + (selected.size + images.length) + ")";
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
		function action(parent, label, run) {
			const node = create(doc, "button", label);
			node.addEventListener("click", async () => {
				if (node.hasAttribute("aria-busy")) return;
				node.setAttribute("aria-busy", "true");
				try { await run(node); }
				catch (error) { status.textContent = "操作失败，请重试。" + error.message; }
				finally { node.removeAttribute("aria-busy"); }
			});
			parent.append(node);
			return node;
		}
		function describe(entry) {
			return entry.translation ? entry.text + "\n" + entry.language + " · " + entry.translation : entry.text;
		}
		function entryRow(entry) {
			const row = create(doc, "div", "", "entry");
			const line = create(doc, "div", "", "bar item-line");
			const check = create(doc, "input");
			check.type = "checkbox";
			check.checked = selected.has(entry);
			check.setAttribute("aria-label", "选取文字 " + entry.text.slice(0, 70));
			check.addEventListener("change", () => {
				if (check.checked) selected.add(entry);
				else selected.delete(entry);
				controls();
			});
			line.append(check);
			row.append(line);
			const jump = action(line, describe(entry), async () => {
				if (entry.page > total) throw Error("当前 PDF 没有此页。");
				const origin = ReaderMarks.point(viewer);
				if (entry.type === "书签") ReaderMarks.restore(viewer, entry);
				else await Passage.open(pdf, entry.page, "", entry.rect || entry.rects?.[0]);
				history.push(origin);
				if (history.length > 50) history.shift();
				back.hidden = false;
			});
			jump.className = "grow jump";
			jump.style.whiteSpace = "pre-wrap";
			const type = group.value === "高亮建议" ? reason(entry) : entry.type;
			jump.prepend(create(doc, "small", type + " · p. " + entry.page + (!entry.rect && kinds.includes(entry.type) ? " · MinerU 页码定位" : "")));
			jump.title = "定位原文";
			const buttons = create(doc, "div", "", "bar aux");
			let abstract;
			if (entry.type === "参考文献") {
				const link = source(entry.text);
				if (link) {
					abstract = create(doc, "div", "", "abstract");
					abstract.hidden = true;
					action(buttons, "库内摘要", async button => {
						if (abstract.childElementCount && !abstract.hidden) {
							abstract.hidden = true;
							button.textContent = "库内摘要";
							return;
						}
						const key = link.id.startsWith("arXiv:") ? link.id.toLowerCase() : "doi:" + link.id.toLowerCase();
						const item = (await PaperImport.index(pdf.libraryID)).keys.get(key);
						if (closed || !button.isConnected) return;
						abstract.replaceChildren();
						abstract.hidden = false;
						if (item && !item.deleted) {
							abstract.append(create(doc, "strong", item.getField("title")),
								create(doc, "small", item.getField("abstractNote") || "当前条目没有摘要。"));
							action(abstract, "在文库中定位", () => Zotero.CitationGraph.selectItem(item.id));
						}
						else abstract.append(create(doc, "small", item === false ? "编号匹配多条记录，请在文库中核对。" : "当前文库未匹配到此编号。"));
						button.textContent = "收起摘要";
					});
					action(buttons, "打开来源", () => Zotero.launchURL(link.url)).title = link.url;
				}
				action(buttons, link ? "预览导入" : "按题名查找", () =>
					PaperImport.open(main, link?.id || entry.text.replace(refNumber, "").trim())).title = link
					? "在导入窗口核对题录后再保存" : "请在导入窗口保留题名，勾选题名检索后预览";
			}
			if (entry.type === "书签" || entry.type === "固定译文") {
				if (entry.type === "书签") action(buttons, "改名", async () => {
					const text = main.prompt("书签名称", entry.text)?.trim();
					if (text) await ReaderMarks.save(pdf, { ...entry, text }, entry);
				});
				action(buttons, "移除", async () => {
					if (main.confirm("移除此" + entry.type + "？")) await ReaderMarks.save(pdf, null, entry);
				});
			}
			if (group.value === "高亮建议") {
				action(buttons, "添加高亮", async button => {
					await highlight(pdf, entry, viewer, view);
					button.textContent = "已高亮";
				}).title = "将这段文字保存为 Zotero 高亮批注";
			}
			if (buttons.childElementCount) {
				if (abstract) buttons.append(abstract);
				if (group.value !== "高亮建议") {
					const label = "更多操作 · " + entry.text.slice(0, 60);
					const toggle = disclosure("⋯", buttons, label);
					toggle.title = label;
					toggle.className = "extra";
					line.append(toggle);
				}
				row.append(buttons);
			}
			return row;
		}
		let indexed = 0;
		function render(from = 0) {
			indexed = entries.length;
			const local = ["书签", "固定译文"].includes(group.value);
			if (local && from) return;
			if (!from) {
				if (tools.hidden) expanded?.();
				if (list.contains(doc.activeElement)) query.focus();
				matches.length = 0;
			}
			const previous = matches.length;
			const text = query.value.normalize("NFKC").trim().toLowerCase();
			const numbers = group.value === "参考文献" && citations(text);
			const target = figure(text);
			for (const item of local ? saved : entries.slice(from)) {
				if (group.value === "高亮建议" ? !reason(item) : group.selectedIndex
					? group.value !== item.type : ["段落", "参考文献"].includes(item.type)) continue;
				if (target && target.type === group.value) {
					const label = item.text.normalize("NFKC").trim();
					const source = target.type === "公式" ? equation.exec(label) : caption.exec(label);
					if (figure(source?.[0])?.code === target.code) matches.push(item);
					continue;
				}
				if (numbers ? numbers.has(item.number) : describe(item).normalize("NFKC").toLowerCase().includes(text)) matches.push(item);
			}
			const missing = numbers && scanned === total && [...numbers].filter(n => !matches.some(m => m.number === n));
			status.textContent = (local ? issue : scanned < total ? "分析 " + scanned + "/" + total + " 页 · " : "")
				+ matches.length + " 项" + (!local && failed ? " · " + failed + " 页未能读取" : "")
				+ (missing?.length ? " · 未匹配 [" + missing.join(", ") + "]" : "")
				+ (group.value === "高亮建议" ? " · 本机按贡献、结论、局限等措辞筛选，点击后才添加批注。" : "");
			if (previous > visible || (previous && previous === matches.length)) return;
			const rows = matches.slice(previous, visible).map(entryRow);
			if (!matches.length && (local || scanned === total)) rows.push(create(doc, "p", local
				? group.value === "书签" ? "点更多 → 添加书签，保存当前阅读位置。" : "选中文字，点击翻译选区，再固定译文。"
				: entries.length ? "没有匹配项。可切换到段落搜索正文，或框选原图。"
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
		function showReference({ type, text }) {
			group.value = type;
			query.value = text;
			filter();
			query.focus();
		}
		const main = Zotero.getMainWindow();
		back.addEventListener("click", () => {
			try {
				ReaderMarks.restore(viewer, history.at(-1));
				history.pop();
				back.hidden = !history.length;
				if (back.hidden) query.focus();
			}
			catch { status.textContent = "返回失败，请重新打开 PDF。"; }
		});
		bookmark.addEventListener("click", async () => {
			const origin = ReaderMarks.point(viewer);
			const text = main.prompt("书签名称", "第 " + origin.page + " 页")?.trim();
			if (!text) return;
			bookmark.disabled = true;
			try {
				await ReaderMarks.save(pdf, { type: "书签", text, ...origin });
				expanded?.(true);
				group.value = "书签";
				query.value = "";
				filter();
			}
			catch { status.textContent = "无法保存书签，请检查本机存储后重试。"; }
			finally { bookmark.disabled = false; }
		});
		note.addEventListener("click", async () => {
			const excerpts = [...selected].map(item => ({ page: item.page, text: describe(item), rect: item.rect || item.rects?.[0] }));
			note.disabled = true;
			try { status.textContent = await ChatNotes.excerpts(main, pdf, excerpts, images); }
			catch (error) { status.textContent = error.message; }
			finally { note.disabled = false; }
		});
		ReaderMarks.watch(doc, pdf, records => {
			if (closed) return;
			issue = "";
			for (const item of saved) {
				if (!selected.delete(item)) continue;
				const match = records.find(r => JSON.stringify(item) === JSON.stringify(r));
				if (match) selected.add(match);
			}
			saved = records.slice().sort((a, b) => a.page - b.page);
			controls();
			if (["书签", "固定译文"].includes(group.value)) render();
		}).catch(() => {
			issue = "未能读取本机标记，请关闭后重试。";
			render();
		});
		ask.addEventListener("click", async () => {
			if (pdf.deleted || !main || main.closed) return void (status.textContent = "请重新打开这篇论文。");
			const panel = PaperChat.windows?.get(pdf.id) || PaperChat.panel;
			if (panel?.turn || panel?.sideTurns.size) return void (status.textContent = "请等待当前回答完成。");
			const text = [...selected].map(item => "[p. " + item.page + "] " + describe(item)).join("\n\n");
			try {
				if (await PaperChat.open(main, pdf, text, { images: images.slice() })) close();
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
		clear.addEventListener("click", () => {
			selected.clear();
			images.length = 0;
			controls();
			render();
			query.focus();
		});
		flip.addEventListener("click", () => {
			const right = root.style.right !== "8px";
			root.style.left = right ? "auto" : "8px";
			root.style.right = right ? "8px" : "auto";
			flip.textContent = right ? "移至左侧" : "移至右侧";
		});
		dismiss.addEventListener("click", () => { close(); button?.focus(); });
		root.addEventListener("keydown", event => {
			event.stopPropagation();
			if (event.key === "Escape") {
				event.preventDefault();
				if (expanded) expanded(true);
				else { close(); button?.focus(); }
			}
		});
		win.addEventListener("pagehide", close);
		query.addEventListener("input", filter);
		group.addEventListener("change", () => {
			query.value = "";
			filter();
		});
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

	async function open(doc, reader, target) {
		try {
			const pdf = Zotero.Items.get(reader.itemID);
			const view = reader._internalReader._lastView || reader._internalReader._primaryView;
			await view.initializedPromise;
			if (pdf.deleted || !doc.body?.isConnected) return;
			const panel = panels.get(doc) || mount(doc, pdf, view, doc.querySelector(".citation-graph-elements"));
			if (target) panel.showReference(target);
		}
		catch (error) {
			Zotero.logError(error);
			Notices.show(doc.defaultView, "无法打开论文导航，请重新打开 PDF。");
		}
	}
	function toolbar({ doc, reader, append }) {
		if (!reader.itemID || !Zotero.Items.get(reader.itemID)?.isPDFAttachment()) return;
		ReaderMarks.attach(doc, reader, Zotero.Items.get(reader.itemID)).catch(error => Zotero.logError(error));
		const button = create(doc, "button", "图表", "citation-graph-elements");
		button.title = "论文导航 · 图表、参考文献、书签、固定译文与高亮建议";
		button.setAttribute("aria-label", button.title);
		button.setAttribute("aria-expanded", "false");
		button.style.cssText = "width:auto;min-width:36px;height:28px;padding:0 5px;cursor:pointer;font-size:12px;white-space:nowrap";
		button.addEventListener("click", () => panels.has(doc) ? panels.get(doc).close() : open(doc, reader));
		append(button);
	}
	function preview({ reader, doc, params, append }) {
		const text = params?.annotation?.text?.trim();
		const number = citations(text);
		if (text && text.length <= 80 && Zotero.isMac && reader.itemID && Zotero.Items.get(reader.itemID)?.isPDFAttachment()
			&& /^[\p{L}][\p{L}\p{M}’' -]*$/u.test(text)) {
			const dictionary = create(doc, "button", "系统词典", "toolbar-button wide-button");
			dictionary.setAttribute("data-tabstop", "1");
			dictionary.title = "在本机词典中查找，不发送给 Codex";
			dictionary.addEventListener("click", () => {
				try { Zotero.launchURL("dict://" + encodeURIComponent(text)); }
				catch { Notices.show(doc.defaultView, "未找到系统词典，请检查词典应用。"); }
			});
			append(dictionary);
		}
		const type = number ? "参考文献" : figure(text)?.type;
		if (!type || !reader.itemID || !Zotero.Items.get(reader.itemID)?.isPDFAttachment()) return;
		const label = number ? number.size > 8 ? number.size + " 条" : "[" + [...number].join(", ") + "]" : text;
		const button = create(doc, "button", "预览" + type + " " + label, "toolbar-button wide-button");
		button.setAttribute("data-tabstop", "1");
		button.addEventListener("click", () => open(doc, reader, { type, text }));
		append(button);
	}
	return { scan, toolbar, preview, shutdown() { for (const panel of panels.values()) panel.close(); ReaderMarks.shutdown(); } };
})();
