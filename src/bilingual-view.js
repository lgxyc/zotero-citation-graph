/* exported BilingualView */
"use strict";

var BilingualView = {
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
				--blue:#3155ca; --sub:#58657e; --wash:#eff3ff; --muted:#f3f5f9;
				display:flex; flex-direction:column; height:100%; min-width:0; overflow:auto;
				font:13px/1.55 system-ui,sans-serif; color:CanvasText; background:Canvas;
				color-scheme:light dark; user-select:text;
			}
			@media (prefers-color-scheme:dark) {
				.cg-bilingual { --blue:#aec5ff; --sub:#b1bdd0; --wash:#283755; --muted:#292d34 }
			}
			.cg-bilingual [hidden] { display:none !important }
			.cg-bilingual button {
				display:inline-block; font:inherit; color:inherit; background:transparent; border:0; margin:0;
				padding:5px 9px; border-radius:6px; cursor:pointer; min-width:0; height:auto;
			}
			.cg-bilingual button:enabled:hover { color:var(--blue); background:var(--wash) }
			.cg-bilingual button:disabled { opacity:.5; cursor:default }
			.cg-bilingual :focus-visible { outline:2px solid var(--blue); outline-offset:-2px }
			.cg-bilingual .cg-controls,.cg-bilingual .cg-actions {
				display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding:10px 14px;
			}
			.cg-bilingual .cg-modes { display:flex; flex-wrap:wrap; background:var(--muted); padding:3px; border-radius:9px }
			.cg-bilingual [aria-pressed=true] { background:Canvas; color:var(--blue); font-weight:600; box-shadow:0 1px 4px #14204315 }
			.cg-bilingual .cg-glossary { margin-inline-start:auto; color:var(--blue) }
			.cg-bilingual .cg-editor { padding:0 16px 10px; color:var(--sub) }
			.cg-bilingual textarea { display:block; box-sizing:border-box; width:100%; padding:9px; margin:6px 0; border-radius:7px; border:1px solid var(--sub); font:inherit; color:CanvasText; background:Canvas; resize:vertical }
			.cg-bilingual .cg-actions { padding-block:0; color:var(--sub) }
			.cg-bilingual .cg-next,.cg-bilingual .cg-prev { font:20px/1 system-ui }
			.cg-bilingual .cg-translate,.cg-bilingual .cg-save { background:#3155ca; color:white; padding:6px 12px; margin-inline-start:auto }
			.cg-bilingual .cg-info { color:var(--sub); font-size:12px; padding:8px 18px }
			.cg-bilingual .cg-error { color:light-dark(#ac3415,#ffb39d); padding:4px 18px; overflow-wrap:anywhere }
			.cg-bilingual .cg-pages { min-height:72px; flex:1; overflow:auto; padding:6px 12px 30px; overscroll-behavior:contain }
			.cg-bilingual .cg-paragraph {
				display:block; width:100%; max-width:720px; margin:0 auto 8px; text-align:start;
				font:15px/1.85 system-ui,sans-serif; overflow-wrap:anywhere; padding:10px 12px;
				user-select:text; white-space:pre-wrap; box-sizing:border-box;
			}
			.cg-bilingual .cg-paragraph[aria-current=true] { background:var(--wash) }
			.cg-bilingual .cg-source,.cg-bilingual .cg-target { display:block }
			.cg-bilingual .cg-source:has(+ .cg-target) { font-size:14px; color:var(--sub); margin-bottom:6px }
			.cg-bilingual .cg-stripe { display:inline-block; vertical-align:middle; width:5px; height:1em; border-radius:3px; margin-inline-end:5px }
		`);
		let state, scrollTimer, lastScroll, signature;
		const controls = add(root, "div", "cg-controls");
		const modes = add(controls, "div", "cg-modes");
		for (const [mode, label] of Object.entries({ original:"原文", parallel:"双语", interleaved:"逐段", translation:"译文" })) {
			const node = button(modes, label, "", () => mode === "original" ? actions.close() : actions.setMode(mode));
			node.dataset.mode = mode;
		}
		const glossary = button(controls, "术语表", "cg-glossary", () => edit(editor.hidden));
		glossary.setAttribute("aria-expanded", "false");
		const editor = add(root, "div", "cg-editor", "每行填写一个术语，例如 forest = 森林");
		editor.hidden = true;
		const input = add(editor, "textarea", "");
		input.setAttribute("aria-label", "术语表");
		input.maxLength = 2000;
		input.rows = 3;
		button(editor, "保存", "cg-save", async () => {
			if (await actions.saveGlossary(input.value)) edit(false);
		});
		button(editor, "取消", "", () => edit(false));
		function edit(open) {
			editor.hidden = !open;
			glossary.setAttribute("aria-expanded", String(open));
			if (open) input.value = state.glossary;
			render(state);
			(open ? input : glossary).focus();
		}
		const nav = add(root, "div", "cg-actions");
		const prev = button(nav, "‹", "cg-prev", () => actions.go(state.pageIndex - 1));
		prev.setAttribute("aria-label", "上一页");
		const label = add(nav, "span", "");
		const next = button(nav, "›", "cg-next", () => actions.go(state.pageIndex + 1));
		next.setAttribute("aria-label", "下一页");
		const translate = button(nav, "翻译本页", "cg-translate", () => actions.translate());
		const info = add(root, "div", "cg-info");
		const error = add(root, "div", "cg-error");
		error.setAttribute("role", "alert");
		const pages = add(root, "div", "cg-pages");
		pages.addEventListener("scroll", () => {
			win.clearTimeout(scrollTimer);
			if (state.mode !== "parallel" || lastScroll === pages.scrollTop) return;
			scrollTimer = win.setTimeout(() => {
				const anchor = pages.getBoundingClientRect().top + pages.clientHeight * 0.35;
				const index = Array.from(pages.children).findIndex(p => p.getBoundingClientRect().bottom >= anchor);
				if (index >= 0 && index !== state.activeIndex) actions.locate(index);
			}, 160);
		});

		function draw({ mode, paragraphs }) {
			pages.replaceChildren();
			paragraphs.forEach(({ text, translation, colors }, index) => {
				const row = button(pages, "", "cg-paragraph", () => {
					if (win.getSelection()?.isCollapsed !== false) actions.locate(index);
				});
				row.title = "定位到原文";
				const source = mode === "interleaved" || !translation ? add(row, "span", "cg-source", text) : null;
				const target = translation && add(row, "span", "cg-target", translation);
				for (const color of colors) {
					const stripe = add(row, "span", "cg-stripe");
					stripe.style.backgroundColor = color;
					stripe.title = "原文高亮";
					(source || target).prepend(stripe);
				}
			});
		}

		function render(nextState) {
			const { mode, pageIndex, pageCount, paragraphs, busy, activeIndex } = nextState;
			const changed = state?.pageIndex !== pageIndex;
			const moved = state?.activeIndex !== activeIndex;
			state = { ...nextState };
			for (const option of modes.children) option.setAttribute("aria-pressed", String(option.dataset.mode === mode));
			label.textContent = pageCount ? `第 ${pageIndex + 1} / ${pageCount} 页` : "读取中…";
			prev.disabled = pageIndex <= 0;
			next.disabled = pageIndex + 1 >= pageCount;
			glossary.disabled = busy;
			translate.disabled = busy || !paragraphs.length || !editor.hidden;
			const translated = paragraphs.length && paragraphs.every(p => p.translation);
			translate.textContent = busy ? "翻译中…" : translated ? "重新翻译" : "翻译本页";
			info.textContent = paragraphs.length ? "点击翻译将向 Codex 发送本页文字与术语表。" : state.error ? "" : "正在读取本页文字…";
			error.textContent = state.error || "";
			error.hidden = !state.error;
			const key = JSON.stringify([mode, pageIndex, paragraphs.map(({ text, translation, colors }) => [text, translation, colors])]);
			const rebuilt = key !== signature;
			if (rebuilt) {
				signature = key;
				draw(state);
			}
			for (const [i, row] of Array.from(pages.children).entries()) row.setAttribute("aria-current", String(i === activeIndex));
			if (changed || moved || rebuilt) {
				win.clearTimeout(scrollTimer);
				const row = pages.children[activeIndex];
				if (changed) pages.scrollTop = 0;
				if (row) {
					const box = row.getBoundingClientRect(), view = pages.getBoundingClientRect();
					if (box.top < view.top || box.bottom > view.bottom) pages.scrollTop += box.top - view.top - 8;
				}
				lastScroll = pages.scrollTop;
			}
		}
		return { render, dispose() { win.clearTimeout(scrollTimer); root.remove(); } };
	}
};
