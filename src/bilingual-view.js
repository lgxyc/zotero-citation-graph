/* exported BilingualView */
"use strict";

var BilingualView = {
	selection(doc, text, languages, language, translate, close, pin, insert) {
		const popup = doc.createElement("aside");
		popup.className = "cg-selection-translation";
		popup.setAttribute("aria-label", "选区翻译");
		const add = (tag, content = "") => {
			const node = doc.createElement(tag);
			node.textContent = content;
			popup.append(node);
			return node;
		};
		add("style", `
			.cg-selection-translation { position:fixed; inset:auto 16px 16px auto; z-index:10000;
				box-sizing:border-box; display:flex; flex-wrap:wrap; gap:8px; align-items:center; width:min(380px,100vw - 32px); max-height:55vh; overflow:auto;
				padding:14px; border-radius:12px; background:Canvas; color:CanvasText; color-scheme:light dark;
				font:14px/1.65 system-ui,sans-serif; box-shadow:0 4px 26px #0003; user-select:text }
			.cg-selection-translation :is(button,select) { font:inherit; color:inherit; background:transparent;
				border:1px solid #8886; border-radius:6px; padding:3px 8px; cursor:pointer }
			.cg-selection-translation button:disabled { opacity:.65; cursor:default }
			.cg-selection-translation select { margin-inline-end:auto }
			.cg-selection-translation small { width:100%; overflow-wrap:anywhere; opacity:.8 }
			.cg-selection-translation p { position:static; width:100%; overflow-wrap:anywhere; white-space:pre-wrap; margin:0; user-select:text }
			.cg-selection-translation p:first-of-type { opacity:.7; font-size:13px; max-height:6.6em; overflow:auto }
			.cg-selection-translation [hidden] { display:none }
		`);
		let online = false;
		const select = add("select");
		select.setAttribute("aria-label", "选区翻译语言");
		for (const label of languages) {
			const option = doc.createElement("option");
			option.textContent = label;
			select.append(option);
		}
		select.value = language;
		select.addEventListener("change", () => { online = false; translate(select.value); });
		const dismiss = add("button", "关闭");
		dismiss.addEventListener("click", close);
		const retry = add("button", "重试");
		retry.addEventListener("click", () => translate(select.value, online));
		add("p", text);
		const result = add("p");
		const save = add("button", "固定译文");
		const note = add("button", "加入笔记");
		const lookup = add("button", "用 Codex 翻译");
		const origin = add("small");
		origin.setAttribute("aria-live", "polite");
		note.addEventListener("click", async () => {
			const pinned = save.disabled;
			note.disabled = select.disabled = lookup.disabled = save.disabled = true;
			try { origin.textContent = await insert(result.textContent); }
			catch (error) { origin.textContent = error.message; note.disabled = false; }
			finally { select.disabled = lookup.disabled = false; save.disabled = pinned; }
		});
		save.title = "在本机保存，稍后从图表 → 固定译文找回";
		lookup.addEventListener("click", () => {
			online = !online;
			translate(select.value, online);
		});
		save.addEventListener("click", async () => {
			save.disabled = true;
			select.disabled = lookup.disabled = true;
			try {
				await pin(select.value, result.textContent);
				save.textContent = "已固定";
				origin.textContent = "图表 → 固定译文";
			}
			catch {
				save.disabled = false;
				origin.textContent = "未能固定，请检查位置及本机存储后重试。";
			}
			finally { select.disabled = lookup.disabled = false; }
		});
		result.setAttribute("role", "status");
		popup.addEventListener("keydown", event => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			close();
		});
		doc.body.append(popup);
		dismiss.focus();
		return {
			show(value, error = false, busy = false, source = "") {
				note.hidden = !insert || error || busy || !value;
				note.disabled = false;
				save.hidden = !pin || error || busy;
				save.disabled = false;
				save.textContent = "固定译文";
				if (source) online = false;
				lookup.hidden = !source && !online;
				lookup.textContent = online ? "查看本地释义" : "用 Codex 翻译";
				lookup.title = online ? "切换回本机查询结果" : "将选区文字和术语表发给 Codex";
				origin.textContent = source;
				result.textContent = value;
				result.setAttribute("aria-busy", String(busy));
				retry.hidden = !error;
			},
			remove() { popup.remove(); }
		};
	},

	mount(container, actions) {
		const doc = container.ownerDocument;
		const win = doc.defaultView;
		function add(parent, tag, className, text = "") {
			const node = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
			node.className = className;
			node.textContent = text;
			parent.append(node);
			return node;
		}
		function button(parent, name, className, run) {
			const node = add(parent, "button", className, name);
			node.type = "button";
			node.addEventListener("click", run);
			return node;
		}

		const root = add(container, "section", "cg-bilingual");
		root.setAttribute("aria-label", "双语阅读");
		add(root, "style", "", `
			.cg-bilingual {
				--sub:light-dark(#62646b,#b8bbc3); --hover:light-dark(#0000000c,#ffffff18);
				display:flex; flex-direction:column; height:100%; min-width:0; position:relative;
				font:13px/1.55 system-ui,sans-serif; color:CanvasText; background:Canvas;
				color-scheme:light dark; user-select:text;
			}
			.cg-bilingual [hidden] { display:none !important }
			.cg-bilingual button,.cg-bilingual select {
				display:inline-flex; align-items:center; justify-content:center; font:inherit; color:inherit;
				background:transparent; border:0; margin:0; padding:4px 8px; border-radius:6px;
				cursor:pointer; min-width:0; height:28px; width:auto; box-sizing:border-box;
			}
			.cg-bilingual button:hover,.cg-bilingual select:hover,.cg-bilingual [aria-expanded=true] { background:var(--hover) }
			.cg-bilingual :focus-visible { outline:2px solid Highlight; outline-offset:-2px }
			.cg-bilingual .cg-controls {
				display:flex; align-items:center; justify-content:space-between; gap:6px; flex:none;
				padding:6px 12px; background:light-dark(#f8f8f9,#292a2c); user-select:none;
			}
			.cg-bilingual .cg-glossary { width:28px; flex:none; padding:5px; color:var(--sub) }
			.cg-bilingual .cg-progress {
				color:var(--sub); font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
				font-variant-numeric:tabular-nums;
			}
			.cg-bilingual .cg-retry-all { font-size:12px; white-space:nowrap; color:LinkText; flex:none }
			.cg-bilingual .cg-editor {
				position:absolute; z-index:1; inset:40px 10px auto auto; width:min(330px,100% - 20px);
				padding:14px; border-radius:10px; background:Canvas; box-sizing:border-box;
				box-shadow:0 4px 22px #0002,0 0 0 1px var(--hover); max-height:calc(100% - 44px); overflow:auto;
			}
			.cg-bilingual textarea { display:block; box-sizing:border-box; width:100%; padding:8px; margin:6px 0; border-radius:6px; border:1px solid var(--sub); font:inherit; color:CanvasText; background:Canvas; resize:vertical }
			.cg-bilingual .cg-save { background:var(--hover); font-weight:600 }
			.cg-bilingual .cg-info { color:var(--sub); font-size:12px; margin:10px 0 0 }
			.cg-bilingual .cg-error { color:light-dark(#ac3415,#ffb39d); overflow-wrap:anywhere }
			.cg-bilingual .cg-pages {
				min-height:0; flex:1; overflow:auto; overscroll-behavior:contain; overflow-anchor:none;
				scrollbar-color:transparent transparent; padding-inline:clamp(16px,5%,46px); color:light-dark(#27272b,#e8e8ed); scrollbar-width:thin;
			}
			.cg-bilingual .cg-pages:is(:hover,:focus-within) { scrollbar-color:light-dark(#20242c47,#fff5) transparent }
			.cg-bilingual article { max-width:42em; margin:auto; min-height:var(--page-height); padding:14px 0; box-sizing:border-box; font:15px/1.8 system-ui,sans-serif }
			.cg-bilingual article[data-pending] { min-height:0; color:var(--sub); font-size:13px; padding-block:12px }
			.cg-bilingual article[data-pending]:not([aria-current]) { display:none }
			.cg-bilingual .cg-target {
				display:block; text-align:start; margin:0; padding:5px 0;
				font:inherit; overflow-wrap:anywhere; user-select:text; white-space:pre-wrap; cursor:text;
			}
			.cg-bilingual .cg-target.heading { font-weight:650; font-size:1.16em; line-height:1.45; padding-block:9px }
			.cg-bilingual .cg-stripe { display:inline-block; vertical-align:middle; width:4px; height:1em; border-radius:3px; margin-inline-end:5px }
		`);
		let state, lastScroll, localPosition;
		const controls = add(root, "div", "cg-controls");
		const language = add(controls, "select", "cg-language");
		language.setAttribute("aria-label", "翻译语言");
		for (const label of actions.languages) add(language, "option", "", label);
		language.addEventListener("change", () => {
			if (!actions.setLanguage(language.value)) language.value = state.language;
		});
		const progress = add(controls, "span", "cg-progress");
		progress.setAttribute("role", "status");
		const all = button(controls, "翻译全文", "cg-retry-all", () => actions.translateAll());
		const retryAll = button(controls, "", "cg-retry-all", () => actions.retryFailed());
		const glossary = button(controls, "", "cg-glossary", () => edit(editor.hidden));
		glossary.setAttribute("aria-expanded", "false");
		glossary.setAttribute("aria-label", "翻译设置");
		glossary.title = "翻译设置";
		const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("viewBox", "0 0 24 24");
		svg.setAttribute("width", "17");
		svg.setAttribute("height", "17");
		svg.setAttribute("aria-hidden", "true");
		const path = doc.createElementNS(svg.namespaceURI, "path");
		path.setAttribute("d", "M10 2h4l.7 2.6 2.2 1.2 2.6-.7 2 3.5-1.9 2v2.8l1.9 2-2 3.5-2.6-.7-2.2 1.2L14 22h-4l-.7-2.6-2.2-1.2-2.6.7-2-3.5 1.9-2v-2.8l-1.9-2 2-3.5 2.6.7 2.2-1.2L10 2ZM8.5 12a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0");
		path.setAttribute("fill", "none");
		path.setAttribute("stroke", "currentColor");
		path.setAttribute("stroke-width", "1.7");
		path.setAttribute("stroke-linejoin", "round");
		svg.append(path);
		glossary.append(svg);
		const editor = add(root, "div", "cg-editor");
		editor.hidden = true;
		const input = add(add(editor, "label", "", "术语表"), "textarea", "");
		input.placeholder = "每行一个术语，例如 forest = 森林";
		input.maxLength = 2000;
		input.rows = 4;
		const warning = add(editor, "div", "cg-error");
		warning.setAttribute("role", "alert");
		button(editor, "保存", "cg-save", () => {
			if (actions.saveGlossary(input.value)) edit(false);
			else warning.textContent = "术语表未能保存，请重试。";
		});
		button(editor, "取消", "", () => edit(false));
		const info = add(editor, "p", "cg-info");
		const exportStatus = add(editor, "p", "cg-info");
		exportStatus.setAttribute("role", "status");
		const exportButtons = [true, false].map(bilingual => button(editor, bilingual ? "导出双语 PDF" : "导出译文 PDF", "cg-save", async () => {
			for (const node of exportButtons) node.disabled = true;
			exportStatus.textContent = "正在准备导出…";
			try { exportStatus.textContent = await actions.exportPDF(bilingual); }
			catch { exportStatus.textContent = "导出失败，请检查保存位置和可用空间。"; }
			finally { for (const node of exportButtons) node.disabled = false; }
		}));
		function edit(open) {
			editor.hidden = !open;
			glossary.setAttribute("aria-expanded", String(open));
			warning.textContent = "";
			if (open) {
				input.value = state.glossary;
				info.textContent = (state.manual ? "仅将手动选择的页面" : "将整篇论文的文字") + "及术语表发送给 Codex。关闭双语阅读会暂停翻译，已完成的译文保存在本机。导出仅包含已请求的页面，按段落重新排版。";
			}
			(open ? input : glossary).focus();
		}
		editor.addEventListener("keydown", event => {
			if (event.key === "Escape") {
				event.stopPropagation();
				edit(false);
			}
		});
		const pages = add(root, "div", "cg-pages");
		pages.tabIndex = 0;
		pages.setAttribute("aria-label", "译文");
		const articles = new Map();
		function draw(article, page) {
			article.replaceChildren();
			const translated = page.paragraphs.some(p => p.translation);
			article.toggleAttribute("data-pending", !translated);
			if (page.error) {
				add(article, "span", "cg-error", page.error).setAttribute("role", "alert");
				button(article, "重试", "cg-retry", () => actions.retry(page.index));
			}
			if (page.deferred) {
				button(article, "翻译第 " + (page.index + 1) + " 页", "cg-retry", () => actions.retry(page.index));
				return;
			}
			if (!translated) {
				if (!page.error) add(article, "span", "", page.busy ? "正在翻译…" : "正在准备译文…").setAttribute("role", "status");
				return;
			}
			page.paragraphs.forEach(({ translation, colors, heading }, index) => {
				const row = add(article, "p", "cg-target", translation);
				row.dataset.index = index;
				if (heading) row.classList.add("heading");
				row.tabIndex = 0;
				row.setAttribute("role", "link");
				row.title = "定位到原文";
				for (const name of ["mouseenter", "focus"]) {
					row.addEventListener(name, () => actions.preview?.(page.index, index));
				}
				for (const name of ["mouseleave", "blur"]) row.addEventListener(name, () => actions.preview?.());
				row.addEventListener("click", () => {
					if (win.getSelection()?.isCollapsed !== false) actions.locate(page.index, index);
				});
				row.addEventListener("keydown", e => {
					if (e.key === "Enter") actions.locate(page.index, index);
				});
				for (const color of colors) {
					const stripe = add(row, "span", "cg-stripe");
					stripe.style.backgroundColor = color;
					stripe.title = "原文高亮";
					row.prepend(stripe);
				}
			});
		}
		function align() {
			const position = localPosition || state;
			const current = articles.get(position?.pageIndex)?.node;
			if (!current) return;
			const { anchor, progress, edge } = position;
			const row = anchor && current.querySelector('.cg-target[data-index="' + anchor.index + '"]');
			const rect = (row || current).getBoundingClientRect();
			const bounds = pages.getBoundingClientRect();
			let delta = rect.top + rect.height * (row ? anchor.progress : progress) - bounds.top - pages.clientHeight / 2;
			if (current.hasAttribute("data-pending") || edge === "start") delta = current.getBoundingClientRect().top - bounds.top;
			else if (edge === "end") delta = current.getBoundingClientRect().bottom - bounds.bottom;
			pages.scrollTop += delta;
			lastScroll = pages.scrollTop;
		}
		pages.addEventListener("scroll", () => {
			if (lastScroll === pages.scrollTop) return;
			lastScroll = pages.scrollTop;
			const center = pages.getBoundingClientRect().top + pages.clientHeight / 2;
			for (const [index, { node }] of articles) {
				const rect = node.getBoundingClientRect();
				if (rect.top > center || rect.bottom <= center) continue;
				let anchor = null;
				for (const row of node.querySelectorAll(".cg-target")) {
					const box = row.getBoundingClientRect();
					if (box.top <= center && center < box.bottom) {
						anchor = { index: Number(row.dataset.index), progress: (center - box.top) / box.height };
						break;
					}
				}
				const progress = (center - rect.top) / rect.height;
				// Multiple columns can share the same PDF y-coordinate. Preserve the row the reader chose.
				localPosition = { pageIndex: index, progress, anchor };
				actions.scroll(index, progress, anchor);
				return;
			}
		});
		function render(next) {
			if (!next.followTranslation || !next.pages.some(page => page.index === localPosition?.pageIndex)) localPosition = null;
			all.hidden = !next.manual;
			const message = !next.manual && next.total && next.completed < next.total ? "已翻译 " + next.completed + "/" + next.total + " 页" : "";
			if (progress.textContent !== message) progress.textContent = message;
			progress.hidden = !message;
			retryAll.hidden = !next.failed;
			if (next.failed) retryAll.textContent = "重试 " + next.failed + " 页";
			if (next.pageHeight && pages.style.getPropertyValue("--page-height") !== next.pageHeight + "px") {
				pages.style.setProperty("--page-height", next.pageHeight + "px");
			}
			state = next;
			language.value = state.language;
			for (const [index, { node }] of articles) {
				if (state.pages.some(page => page.index === index)) continue;
				node.remove();
				articles.delete(index);
			}
			for (const [i, page] of state.pages.entries()) {
				let entry = articles.get(page.index);
				if (!entry) {
					const node = add(pages, "article", "");
					if (pages.children[i] !== node) pages.insertBefore(node, pages.children[i]);
					entry = { node };
					articles.set(page.index, entry);
				}
				entry.node.hidden = page.index > state.pageIndex && !!state.pages[i - 1]?.busy;
				if (page.index === state.pageIndex) entry.node.setAttribute("aria-current", "page");
				else entry.node.removeAttribute("aria-current");
				if (entry.page !== page) draw(entry.node, page);
				entry.page = page;
			}
			align();
		}
		const resize = new win.ResizeObserver(align);
		resize.observe(pages);
		return { render, dispose() { resize.disconnect(); root.remove(); } };
	}
};
