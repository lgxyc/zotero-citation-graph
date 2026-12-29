/* global markdownit, katex, NoteExport */
"use strict";

(() => {
	const $ = id => document.getElementById(id);
	const editor = $("editor"), preview = $("rendered"), dialog = document.querySelector("dialog");
	const waiting = new Map(), pictures = new Map();
	let sequence = 0, context, current, catalog = [], busy = false, dirty = false, mode, options = [], insertionPoint;
	const send = message => window.postMessage({ type: "research-notes", ...message }, "*");
	function request(action, data) {
		return new Promise((resolve, reject) => {
			const id = ++sequence;
			waiting.set(id, { resolve, reject });
			send({ action, id, ...data });
		});
	}
	function status(text, error = false) {
		$("status").textContent = text;
		$("status").classList.toggle("error", error);
	}
	function fail(error) { status(error.message, true); }
	function run(task) {
		if (busy) return;
		busy = true;
		controls();
		return Promise.resolve().then(task).catch(fail).finally(() => {
			busy = false;
			controls();
		});
	}
	function controls() {
		const locked = !current?.editable || current.native;
		editor.readOnly = busy || locked;
		for (const node of document.querySelectorAll("main button, header button")) node.disabled = busy;
		for (const id of ["insert", "question", "link", "excerpt", "source"]) $(id).disabled = busy || locked;
		$("save").disabled = busy || locked || !dirty;
		$("native").hidden = !current?.key;
		$("backlinks").disabled = busy || !current?.key;
		$("paper").disabled = busy || !context?.parent;
		$("preview").disabled = busy || current?.native;
		$("pending").disabled = busy || current?.native;
		for (const button of $("export-options").querySelectorAll("button")) button.disabled = busy || current?.native;
		$("owner").hidden = !current?.parent || current.parent === context?.parent;
		if (!$("owner").hidden) $("owner").textContent = $("owner").title = "笔记归属 · " + (current.parentTitle || current.parent);
		$("kind").textContent = (current?.parent ? "论文笔记" : "独立笔记") + (dirty ? " · 未保存" : "") + (locked ? " · 只读" : "");
	}
	function changed() {
		const next = editor.value !== current.text;
		if (next !== dirty) {
			dirty = next;
			send({ action: "dirty", dirty });
		}
		controls();
	}
	function editable() {
		editor.hidden = false;
		preview.hidden = true;
		$("preview").textContent = "预览";
		$("preview").setAttribute("aria-pressed", "false");
	}
	function load(note) {
		current = note;
		pictures.clear();
		editor.value = note.text;
		editable();
		changed();
		editor.focus();
		status(note.native ? "已有富文本由 Zotero 原生编辑器维护。" : !note.editable ? "当前笔记为只读。" :
			note.key ? "已打开 · 可在预览中跳转到来源或其他笔记。" : "Ctrl / ⌘ + S 保存到 Zotero");
	}
	function fresh(parent) {
		load({ parent, parentTitle: parent && context.title, editable: context.editable, text: "" });
	}
	function leave() { return !dirty || confirm("放弃当前笔记尚未保存的更改？"); }

	let opened;
	function closeMenu() {
		if (!opened) return;
		$(opened.getAttribute("aria-controls")).hidden = true;
		opened.setAttribute("aria-expanded", "false");
		opened = null;
	}
	for (const trigger of document.querySelectorAll(".group > button")) {
		trigger.onclick = () => {
			const reopen = trigger !== opened;
			closeMenu();
			if (!reopen) return;
			opened = trigger;
			trigger.setAttribute("aria-expanded", "true");
			const menu = $(trigger.getAttribute("aria-controls"));
			menu.hidden = false;
			menu.querySelector("button:not(:disabled):not([hidden])")?.focus();
		};
	}
	document.addEventListener("click", event => {
		if (!event.target.closest(".group > button")) closeMenu();
	}, true);
	document.addEventListener("focusin", event => {
		if (opened && !opened.parentElement.contains(event.target)) closeMenu();
	});
	document.addEventListener("keydown", event => {
		if (!opened) return;
		if (event.key === "Escape") {
			event.preventDefault();
			opened.focus();
			closeMenu();
		}
		else if (["ArrowUp", "ArrowDown"].includes(event.key)) {
			event.preventDefault();
			const items = [...opened.parentElement.querySelectorAll(".menu button:not(:disabled):not([hidden])")];
			const index = items.indexOf(document.activeElement);
			items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
		}
	});

	const md = markdownit({ breaks: true }).disable(["autolink"]);
	// A display formula may contain a line of '=' which Markdown treats as a heading.
	md.block.ruler.before("lheading", "displayMath", (state, start, end, silent) => {
		if (state.sCount[start] - state.blkIndent >= 4) return false;
		const line = i => state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i]).trim();
		const open = line(start);
		if (open !== "$$" && open !== "\\[") return false;
		const close = open === "$$" ? "$$" : "\\]";
		for (let i = start + 1; i < end; i++) {
			if (state.sCount[i] < state.blkIndent && !state.isEmpty(i)) break;
			if (/^(`{3}|~{3})/.test(line(i))) break;
			if (line(i) !== close) continue;
			if (silent) return true;
			const token = state.push("math", "", 0);
			token.content = state.getLines(start + 1, i, state.blkIndent, false);
			token.block = true;
			token.map = [start, i + 1];
			state.line = i + 1;
			return true;
		}
		return false;
	}, { alt: ["paragraph"] });
	md.inline.ruler.before("escape", "math", (state, silent) => {
		const start = state.pos, source = state.src;
		const open = /^(?:\$\$?|\\[([])/.exec(source.slice(start, start + 2))?.[0];
		if (!open) return false;
		const close = open === "\\(" ? "\\)" : open === "\\[" ? "\\]" : open;
		const end = source.indexOf(close, start + open.length);
		if (end <= start + open.length || end >= state.posMax) return false;
		if (!silent) {
			const token = state.push("math", "", 0);
			token.content = source.slice(start + open.length, end);
			token.block = open === "$$" || open === "\\[";
		}
		state.pos = end + close.length;
		return true;
	});
	md.renderer.rules.math = (tokens, i) => katex.renderToString(tokens[i].content, {
		output: "mathml", displayMode: tokens[i].block, throwOnError: false, trust: false, maxSize: 20
	});
	md.renderer.rules.image = (tokens, i) => {
		const key = tokens[i].attrGet("src")?.match(/^attachment:([A-Z0-9]+)$/)?.[1];
		return key ? '<img alt="图表" data-key="' + key + '">' : md.utils.escapeHtml(tokens[i].content);
	};
	md.renderer.rules.link_open = (tokens, i) => {
		const url = tokens[i].attrGet("href");
		return url.startsWith("zotero://") ? '<button data-source="' + md.utils.escapeHtml(url) + '">' : "<span>";
	};
	md.renderer.rules.link_close = (tokens, i) => {
		const target = tokens.slice(0, i).findLast(token => token.type === "link_open");
		return target?.attrGet("href").startsWith("zotero://") ? "</button>" : "</span>";
	};

	function noteTarget(note, section) {
		return "zotero://select/" + context.scope + "/items/" + note.key +
			(section ? "#" + encodeURIComponent(section).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16)) : "");
	}
	function noteLink(note, section) {
		const label = note.title.replace(/[[\]]/g, "") + (section ? " · " + section.replace(/[[\]]/g, "") : "");
		return "[" + label + "](" + noteTarget(note, section) + ")";
	}
	// Parse wiki links in the inline grammar so code, escapes and math stay literal.
	md.inline.ruler.before("link", "wiki", (state, silent) => {
		if (state.linkLevel || !state.src.startsWith("[[", state.pos)) return false;
		const end = state.src.indexOf("]]", state.pos + 2);
		if (end < 0 || end >= state.posMax) return false;
		const ref = state.src.slice(state.pos + 2, end);
		if (!ref || /[\]\n]/.test(ref)) return false;
		if (!silent) {
			const token = state.push("wiki", "", 0);
			token.content = ref;
			const [name, ...rest] = ref.split("#");
			const matches = catalog.filter(n => n.title === name);
			if (matches.length === 1) token.attrSet("href", noteTarget(matches[0], rest.join("#")));
		}
		state.pos = end + 2;
		return true;
	});
	md.renderer.rules.wiki = (tokens, index) => {
		const token = tokens[index], href = token.attrGet("href");
		const label = md.utils.escapeHtml(token.content);
		return href ? '<button data-source="' + md.utils.escapeHtml(href) + '">' + label + '</button>' : "[[" + label + "]]";
	};
	md.renderer.rules.text = (tokens, index) => md.utils.escapeHtml(tokens[index].content)
		.replace(/\/\/TODO[:：]/g, "<mark data-question>$&</mark>");
	function groupQuestions() {
		// Only text tokens emit markers. Collect the rest of each rendered line, including inline markup.
		const stop = "br, mark[data-question], ul, ol, p, pre, blockquote, table";
		for (const mark of preview.querySelectorAll("mark[data-question]")) {
			const block = mark.closest("p, li, h1, h2, h3, h4, h5, h6, th, td");
			if (!block) continue;
			const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT, {
				acceptNode: node => node.matches(stop) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
			});
			walker.currentNode = mark;
			const end = walker.nextNode();
			const range = document.createRange();
			range.selectNodeContents(block);
			range.setStartAfter(mark);
			if (end) range.setEndBefore(end);
			mark.append(range.extractContents());
		}
	}
	function questionLabel(mark) {
		const label = mark.cloneNode(true);
		for (const math of label.querySelectorAll("math")) {
			math.replaceWith(math.querySelector("annotation")?.textContent || math.textContent);
		}
		return label.textContent.replace(/^\/\/TODO[:：]/, "").trim() || "未填写问题";
	}
	function sections(tokens) {
		const headings = [];
		for (const [i, token] of tokens.entries()) {
			if (token.type !== "heading_open") continue;
			const inline = tokens[i + 1];
			const plain = inline.children.map(child => child.content).join("").trim();
			headings.push({ source: inline.content.trim(), plain });
		}
		return headings;
	}
	function containsLink(text, predicate) {
		return md.parse(text, {}).some(token => token.children?.some(child =>
			(child.type === "wiki" || child.type === "link_open") && predicate(child)));
	}
	function focusTarget(target) {
		target.tabIndex = -1;
		target.focus();
		target.scrollIntoView({ block: "center" });
	}
	async function showPreview(section) {
		if (editor.value.includes("[[")) catalog = await request("catalog");
		const tokens = md.parse(editor.value, {});
		preview.innerHTML = md.renderer.render(tokens, md.options, {});
		groupQuestions();
		preview.hidden = false;
		editor.hidden = true;
		$("preview").setAttribute("aria-pressed", "true");
		$("preview").textContent = "源码";
		preview.focus();
		preview.scrollTop = 0;
		if (section) {
			const headings = sections(tokens);
			let index = headings.findIndex(h => h.source === section);
			if (index < 0) index = headings.findIndex(h => h.plain === section);
			const target = preview.querySelectorAll("h1,h2,h3,h4,h5,h6")[index];
			if (target) focusTarget(target);
			else status("目标小节已改名或不存在，已打开整篇笔记。", true);
		}
		for (const img of preview.querySelectorAll("img[data-key]")) {
			const key = img.dataset.key;
			try { img.src = pictures.get(key) || await request("image", { key }); }
			catch (error) { img.alt = error.message; }
		}
	}
	async function read(key, section) {
		if (!leave()) return;
		load(await request("read", { key }));
		if (!current.native && section) await showPreview(section);
	}
	preview.onclick = event => {
		const href = event.target.closest("button")?.dataset.source;
		if (!href) return;
		run(async () => {
			const url = new URL(href);
			const key = url.pathname.split("/").at(-1);
			if (url.pathname !== "/" + context.scope + "/items/" + key) throw Error("链接不属于当前文库");
			if (url.hostname === "open-pdf") return request("page", { key, page: Number(url.searchParams.get("page")), annotation: url.searchParams.get("annotation") });
			if (url.hostname !== "select") throw Error("不支持此链接");
			if (!catalog.length) catalog = await request("catalog");
			if (catalog.some(n => n.key === key)) return read(key, decodeURIComponent(url.hash.slice(1)));
			await request("select", { key });
		});
	};
	function insert(text, typed = false) {
		if (!current.editable || current.native) throw Error("请先新建或打开可编辑的笔记");
		editable();
		const pos = typed ? insertionPoint : editor.selectionEnd;
		const gap = !typed && pos && !editor.value.slice(0, pos).endsWith("\n\n") ? "\n\n" : "";
		editor.setRangeText(gap + text + (typed ? "" : "\n\n"), typed ? pos - 2 : pos, pos, "end");
		changed();
		editor.focus();
		status("已插入，请保存笔记。");
	}
	function addExcerpt(data) {
		for (const [key, url] of Object.entries(data.pictures)) pictures.set(key, url);
		insert(data.text);
	}
	function renderList() {
		const query = $("search").value.trim().toLowerCase();
		const results = $("results");
		results.replaceChildren();
		function row(text, detail, action, section) {
			const button = document.createElement("button");
			button.textContent = text;
			if (section) button.className = "section";
			if (detail) {
				const small = document.createElement("small");
				small.textContent = detail;
				button.append(small);
			}
			button.onclick = () => {
				dialog.close();
				run(action);
			};
			results.append(button);
		}
		const linking = mode === "link" || mode === "typed";
		const matching = options.filter(n => [n.title, n.text, n.page].join(" ").toLowerCase().includes(query));
		for (const n of matching.slice(0, 100)) {
			if (mode === "excerpt") {
				row(n.text.slice(0, 130) || "图表批注", "第 " + n.page + " 页", async () => addExcerpt(await request("excerpt", { key: n.key })));
				continue;
			}
			const detail = (n.parent === context.parent && n.parent ? "当前论文" : n.parent ? "论文笔记" : "独立笔记") + " · " + n.key;
			const add = section => insert(noteLink(n, section), mode === "typed");
			row(n.title, detail, () => linking ? add() : read(n.key));
			if (linking && !n.native) for (const { source, plain } of sections(md.parse(n.text, {}))) {
				row("↳ " + plain, "", () => add(source), true);
			}
		}
		if (!matching.length) results.textContent = mode === "excerpt" ? "没有匹配的批注" : "没有匹配的笔记";
		if (matching.length > 100) results.append("仅显示前 100 项，可继续输入筛选。");
	}
	async function list(kind) {
		mode = kind;
		options = [];
		$("search").hidden = false;
		$("heading").textContent = ({ find: "查找笔记", link: "链接到笔记或小节", typed: "链接到笔记或小节", backlinks: "反向链接", excerpt: "当前论文的批注" })[kind];
		$("search").value = "";
		$("results").textContent = "正在读取…";
		dialog.showModal();
		$("search").focus();
		try {
			if (kind === "excerpt") options = await request("annotations");
			else {
				catalog = await request("catalog");
				options = catalog.slice().sort((a, b) => Number(b.parent === context.parent) - Number(a.parent === context.parent));
				if (kind === "backlinks") {
					const target = noteTarget(current);
					options = options.filter(n => n.key !== current.key && !n.native && (n.text.includes(target) || n.text.includes("[[")) &&
						containsLink(n.text, token => token.attrGet("href")?.split("#")[0] === target));
				}
			}
			renderList();
		}
		catch (error) { dialog.close(); throw error; }
	}
	function save() {
		if (!dirty || !current.editable || current.native) return;
		return run(async () => {
			const result = await request("save", { key: current.key, parent: current.parent, text: editor.value });
			if (result.created) {
				current = result.created;
				changed();
				throw Error(result.error);
			}
			current = result.note;
			pictures.clear();
			catalog = [current, ...catalog.filter(n => n.key !== current.key)];
			if (editor.value !== current.text) editor.value = current.text;
			changed();
			status("已保存到 Zotero");
		});
	}
	$("question").onclick = () => run(() => {
		insert("//TODO:");
		const cursor = editor.selectionEnd - 2;
		editor.setSelectionRange(cursor, cursor);
	});
	$("pending").onclick = () => run(async () => {
		if (preview.hidden) await showPreview();
		const marks = [...preview.querySelectorAll("mark[data-question]")];
		$("heading").textContent = "待问问题";
		$("search").hidden = true;
		$("results").replaceChildren();
		if (!marks.length) $("results").textContent = "暂无待问问题。在正文中用 //TODO: 记录问题，改为 //DONE: 后从这里移除。";
		for (const mark of marks) {
			const button = document.createElement("button");
			button.textContent = questionLabel(mark);
			button.onclick = () => {
				dialog.close();
				focusTarget(mark);
			};
			$("results").append(button);
		}
		dialog.showModal();
	});
	$("save").onclick = save;
	$("paper").onclick = () => { if (leave()) fresh(context.parent); };
	$("standalone").onclick = () => { if (leave()) fresh(); };
	$("source").onclick = () => run(() => insert("[" + context.title.replace(/[[\]\r\n]/g, " ") + "](zotero://select/" + context.scope + "/items/" + (context.parent || context.pdf) + ")"));
	$("native").onclick = () => run(() => request("select", { key: current.key }));
	$("ask").onclick = () => run(() => request("ask", { text: editor.hidden ? window.getSelection().toString() : editor.value.slice(editor.selectionStart, editor.selectionEnd) }));
	$("export").onclick = () => run(async () => {
		const ok = await request("export", { text: editor.value });
		status(ok ? "已导出 Markdown 笔记" : "已取消导出");
	});
	for (const format of ["pdf", "png"]) $("export-" + format).onclick = () => run(async () => {
		if (!editor.value.trim()) throw Error("笔记为空");
		if (preview.hidden) await showPreview();
		const ok = await NoteExport.save({ format, preview, text: editor.value, request });
		status(ok ? "已导出 " + format.toUpperCase() + " 笔记" : "已取消导出");
	});
	$("preview").onclick = () => run(() => preview.hidden ? showPreview() : editable());
	for (const kind of ["find", "excerpt", "link", "backlinks"]) $(kind).onclick = () => run(() => list(kind));
	$("close").onclick = () => dialog.close();
	$("search").oninput = renderList;
	$("search").onkeydown = event => {
		if (event.key === "Enter" && !event.isComposing) $("results").querySelector("button")?.click();
	};
	editor.oninput = event => {
		changed();
		if (event.data === "[" && editor.value.slice(0, editor.selectionEnd).endsWith("[[")) {
			insertionPoint = editor.selectionEnd;
			const marker = "note-" + insertionPoint;
			const probe = editor.value.slice(0, insertionPoint) + marker + "]]" + editor.value.slice(insertionPoint);
			if (containsLink(probe, token => token.type === "wiki" && token.content === marker)) run(() => list("typed"));
		}
	};
	document.addEventListener("keydown", event => {
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && !dialog.open) {
			event.preventDefault();
			save();
		}
	});
	const contexts = [];
	function activate(next) {
		context = next;
		$("origin").textContent = $("origin").title = "阅读中 · " + context.title;
		if (!current || (current.parent && !current.key && !dirty)) fresh(context.comparison ? undefined : context.parent);
		if (context.insert.text) {
			if (context.comparison && (dirty || current.key)) {
				$("heading").textContent = "将对比回答摘入笔记";
				$("search").hidden = true;
				$("results").replaceChildren();
				const newLabel = dirty ? "保存当前笔记并新建独立笔记" : "新建独立笔记";
				for (const [name, standalone] of [[newLabel, true], ["追加到当前笔记", false]]) {
					const button = document.createElement("button");
					button.textContent = name;
					button.disabled = !standalone && (!current.editable || current.native);
					button.onclick = async () => {
						dialog.close();
						if (standalone && dirty) {
							await save();
							if (dirty) return;
						}
						if (standalone) fresh();
						editor.setSelectionRange(editor.value.length, editor.value.length);
						run(() => addExcerpt(next.insert));
					};
					$("results").append(button);
				}
				dialog.showModal();
			}
			else {
				if (context.comparison || current.native || !current.editable) fresh();
				addExcerpt(context.insert);
			}
		}
	}
	window.addEventListener("message", event => {
		const data = event.data;
		if (data?.type === "notes-response") {
			const pair = waiting.get(data.id);
			if (!pair) return;
			waiting.delete(data.id);
			if (data.error) pair.reject(Error(data.error));
			else pair.resolve(data.result);
		}
		if (data?.type === "notes-context") {
			dialog.close();
			contexts.push(data.context);
			const flush = () => {
				if (!contexts.length) return;
				if (busy) return setTimeout(flush, 50);
				run(() => activate(contexts.shift())).finally(flush);
			};
			flush();
		}
	});
	controls();
})();
