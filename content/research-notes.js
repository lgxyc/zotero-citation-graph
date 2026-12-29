/* global markdownit, katex */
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
		for (const id of ["link", "excerpt", "source"]) $(id).disabled = busy || locked;
		$("save").disabled = busy || locked || !dirty;
		$("native").hidden = !current?.key;
		$("backlinks").disabled = busy || !current?.key;
		$("paper").disabled = busy || !context?.parent;
		$("preview").disabled = busy || current?.native;
		$("export").disabled = busy || current?.native;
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

	const md = markdownit({ breaks: true }).disable(["autolink"]);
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

	function resolveLink(text) {
		const [name, ...rest] = text.split("#");
		const matches = catalog.filter(n => n.title === name);
		if (matches.length !== 1) return;
		return noteLink(matches[0], rest.join("#"));
	}
	function headings(note) {
		return Array.from(note.text.matchAll(/^#{1,6}\s+(.+)$/gm), m => m[1].trim());
	}
	function noteLink(note, section) {
		const label = note.title.replace(/[[\]]/g, "") + (section ? " · " + section.replace(/[[\]]/g, "") : "");
		return "[" + label + "](zotero://select/" + context.scope + "/items/" + note.key +
			(section ? "#" + encodeURIComponent(section).replaceAll("(", "%28").replaceAll(")", "%29") : "") + ")";
	}
	function expand(text) {
		return text.replace(/\[\[([^\]\n]+)\]\]/g, (raw, ref) => resolveLink(ref) || raw);
	}
	async function showPreview(section) {
		if (editor.value.includes("[[")) catalog = await request("catalog");
		preview.innerHTML = md.render(expand(editor.value));
		preview.hidden = false;
		editor.hidden = true;
		$("preview").setAttribute("aria-pressed", "true");
		$("preview").textContent = "源码";
		preview.focus();
		preview.scrollTop = 0;
		if (section) {
			const target = [...preview.querySelectorAll("h1,h2,h3,h4,h5,h6")].find(h => h.textContent.trim() === section);
			if (target) {
				target.tabIndex = -1;
				target.focus();
				target.scrollIntoView({ block: "start" });
			}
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
			if (linking) for (const name of headings(n)) row("↳ " + name, "", () => add(name), true);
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
					const target = "zotero://select/" + context.scope + "/items/" + current.key;
					options = options.filter(n => n.key !== current.key && expand(n.text).includes(target));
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
			run(() => list("typed"));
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
