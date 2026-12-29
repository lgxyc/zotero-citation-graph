/* global markdownit, katex */
(() => {
	"use strict";
	const element = id => document.getElementById(id);
	const messages = element("messages");
	const question = element("question");
	const model = element("model");
	const toggleSelection = element("toggleSelection");
	toggleSelection.onclick = () => {
		toggleSelection.setAttribute("aria-expanded", toggleSelection.getAttribute("aria-expanded") !== "true");
	};
	const modelName = document.createElement("span");
	element("settings").append(modelName);
	const effort = element("effort");
	const session = element("session");
	const edit = element("edit");
	const name = element("renameTitle");
	const rename = element("rename");
	const send = element("send");
	const stop = element("stop");
	const latest = element("latest");
	const attachments = element("attachments");
	const capture = element("capture");
	const preview = element("preview");
	const enlarged = preview.querySelector("img");
	let images = [];
	let pasting = false;
	const maxImages = 4;
	const maxBytes = 8 * 1024 * 1024;
	const post = (action, fields) => window.postMessage({ type: "chat", action, ...fields }, "*");
	let state;
	let stream;
	let frame;
	let editIndex;
	let noticeTimeout;
	const research = window.Research.init({ post, insertPrompt });
	const search = element("searchHistory");
	const tooltip = element("citationPreview");
	const current = () => state.sessions.find(s => s.id === state.active);
	const history = () => current()?.messages ?? [];
	const side = window.SideChat.mount({
		messages, post, renderAnswer, copyButton, noteButton, citationAt, sourceList, resizeQuestion,
		answerAt: index => history()[index]?.text,
		imageCount: index => history()[index - 1]?.images?.length || 0,
		options: () => ({ model: model.value, effort: effort.value })
	});
	const sideSelection = window.SideSelection.mount(messages, side.open, () => {
		if (stream && !frame) frame = requestAnimationFrame(flush);
	});

	// Only the renderer creates interactive markup. Paper text cannot load remote resources.
	const markdown = markdownit({ breaks: true }).disable(["link", "image", "autolink"]);
	// Keep display math together before Markdown interprets a line of "=" as a heading.
	markdown.block.ruler.before("lheading", "displayMath", (state, start, end, silent) => {
		if (state.sCount[start] - state.blkIndent >= 4) return false;
		const pos = state.bMarks[start] + state.tShift[start];
		const open = state.src.slice(pos, pos + 2);
		if (open !== "\\[" && open !== "$$") return false;
		const close = open === "\\[" ? "\\]" : "$$";
		for (let line = start; line < end; line++) {
			if (state.sCount[line] < state.blkIndent && !state.isEmpty(line)) break;
			const from = line === start ? pos + 2 : state.bMarks[line] + state.tShift[line];
			const text = state.src.slice(from, state.eMarks[line]);
			if (line > start && /^\s*(?:\x60{3}|~{3})/.test(text)) break;
			if (!text.includes(close)) continue;
			if (silent) return true;
			const token = state.push("inline", "", 0);
			token.content = state.getLines(start, line + 1, state.blkIndent, false).trim();
			token.children = [];
			token.map = [start, line + 1];
			state.line = line + 1;
			return true;
		}
		return false;
	}, { alt: ["paragraph"] });

	markdown.inline.ruler.before("escape", "paper", (parser, silent) => {
		const start = parser.pos;
		const source = parser.src;
		const marker = /^(?:\[(?:S(\d{1,4})\s+)?p\.\s*(\d{1,6})\]|\$\$?|\\[([])/i.exec(source.slice(start));
		if (!marker) return false;
		const [open, sourceID, page] = marker;
		let end = start + open.length;
		if (page) {
			const match = /^⟦([^⟧\n]{1,500})⟧/u.exec(source.slice(end, parser.posMax));
			if (match) end += match[0].length;
			if (!silent) {
				const token = parser.push("page", "", 0);
				token.content = page;
				token.meta = { quote: match?.[1], source: Number(sourceID || 1), explicit: !!sourceID };
			}
		}
		else {
			const close = open === "\\(" ? "\\)" : open === "\\[" ? "\\]" : open;
			const last = source.indexOf(close, end);
			if (last <= end || last >= parser.posMax) return false;
			if (!silent) {
				const token = parser.push("formula", "", 0);
				token.content = source.slice(end, last);
				token.block = open === "$$" || open === "\\[";
			}
			end = last + close.length;
		}
		parser.pos = end;
		return true;
	});
	markdown.renderer.rules.page = (tokens, i) => {
		const page = Number(tokens[i].content);
		const { quote, source, explicit } = tokens[i].meta;
		const anchor = quote ? ' data-quote="' + markdown.utils.escapeHtml(quote) + '"' : "";
		const label = (explicit ? "S" + source + " " : "") + "p. " + page;
		return '<button' + anchor + ' data-page="' + page + '" data-source="' + source + '">[' + label + ']</button>';
	};
	markdown.renderer.rules.formula = (tokens, i) => katex.renderToString(tokens[i].content, {
		output: "mathml", displayMode: tokens[i].block, throwOnError: false, trust: false, maxSize: 20
	});

	function renderAnswer(node, text, sources) {
		try {
			node.innerHTML = markdown.render(text);
			if (sources?.length) for (const link of node.querySelectorAll("[data-page]")) {
				const { source, page, quote } = link.dataset;
				const paper = sources[Number(source) - 1];
				if (!paper?.pages?.includes(Number(page)) || (sources.length > 1 && !link.textContent.startsWith("[S"))) {
					link.replaceWith(link.textContent + "（未匹配来源）");
				}
				else if (quote && !paper.quotes?.some(q => q.page === Number(page) && q.text === quote)) {
					link.textContent += " 待核对";
				}
			}
		}
		catch {
			node.textContent = text;
		}
	}

	function actionButton(action, label) {
		const button = document.createElement("button");
		button.className = action;
		button.title = label;
		button.setAttribute("aria-label", label);
		button.append(element(action + "Icon").content.cloneNode(true));
		return button;
	}

	function copyButton(text) {
		text = text.replace(/(\[(?:S(\d{1,4})\s+)?p\.\s*\d{1,6}\])⟦[^⟧\n]{1,500}⟧/gi, "$1");
		const button = actionButton("copy", "复制 Markdown 原文");
		button.setAttribute("aria-live", "polite");
		button.onclick = async () => {
			try {
				if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
				else {
					const source = document.createElement("textarea");
					source.className = "clipboard-source";
					source.value = text;
					button.after(source);
					try {
						source.select();
						if (!document.execCommand("copy")) throw Error("Copy unavailable");
					}
					finally {
						source.remove();
						button.focus({ preventScroll: true });
					}
				}
				button.textContent = "✓";
				button.setAttribute("aria-label", "已复制");
			}
			catch {
				const range = document.createRange();
				range.selectNodeContents(button.parentNode.previousElementSibling);
				window.getSelection().removeAllRanges();
				window.getSelection().addRange(range);
				button.textContent = "已选中，请手动复制";
			}
			setTimeout(() => {
				button.replaceChildren(element("copyIcon").content.cloneNode(true));
				button.setAttribute("aria-label", button.title);
			}, 2400);
		};
		return button;
	}

	function insertPrompt(prompt) {
		question.value = question.value ? question.value + "\n" + prompt : prompt;
		question.focus();
		question.setSelectionRange(question.value.length, question.value.length);
		saveDraft();
		resizeQuestion();
		updateSend();
	}

	function starters() {
		const box = document.createElement("section");
		box.className = "empty";
		const heading = document.createElement("h2");
		heading.textContent = state.selection ? "如何解读这段选文？" : "想从哪里开始读？";
		box.append(heading);
		const prompts = state.selection ? [
			["scan-text", "解释选文", "结合上下文解释这段选文，说明它在论文中的作用。"],
			["sigma", "梳理符号", "沿用论文原始记号，逐一解释选文中的符号、定义和假设。"],
			["languages", "翻译为中文", "把这段选文翻译为中文，保留公式和专业术语。"]
		] : [
			["book-open", "概括主要贡献", "论文解决了什么问题？请结合原文说明主要贡献及其局限。"],
			["list-tree", "讲解核心方法", "沿用论文的记号，逐步讲解核心方法和关键公式。"],
			["chart-column", "分析实验结果", "作者如何设计实验？请对照基线和指标，分析结果支持的结论。"]
		];
		for (const [icon, label, prompt] of prompts) {
			const button = document.createElement("button");
			button.append(element(icon + "Icon").content.cloneNode(true), label);
			button.title = prompt;
			button.onclick = () => insertPrompt(prompt);
			box.append(button);
		}
		return box;
	}

	preview.querySelector("button").onclick = () => preview.close();
	preview.onclose = () => enlarged.removeAttribute("src");
	enlarged.onclick = () => enlarged.classList.toggle("zoom");

	function thumbnail(image, removable, index, imageIndex) {
		const tile = document.createElement("div");
		tile.className = "thumbnail";
		const button = document.createElement("button");
		button.type = "button";
		const img = document.createElement("img");
		img.alt = image.page ? "第 " + image.page + " 页截图" : "粘贴的图片";
		img.src = image.url;
		button.append(img);
		if (image.page) {
			const badge = document.createElement(removable ? "span" : "button");
			badge.textContent = "p. " + image.page;
			if (removable) button.append(badge);
			else {
				badge.className = "image-page";
				badge.title = "定位到截图原文";
				badge.onclick = () => post("imagePage", { index, imageIndex });
				tile.append(badge);
			}
		}
		button.onclick = () => {
			enlarged.classList.remove("zoom");
			enlarged.src = image.url;
			enlarged.alt = img.alt;
			preview.showModal();
		};
		tile.prepend(button);
		if (removable) {
			const remove = document.createElement("button");
			remove.type = "button";
			remove.className = "remove-image";
			remove.title = "移除图片";
			remove.setAttribute("aria-label", remove.title);
			remove.textContent = "×";
			remove.onclick = () => {
				images.splice(images.indexOf(image), 1);
				tile.remove();
				saveDraft(true);
				element("error").textContent = state.error || "";
				updateSend();
				question.focus();
			};
			tile.append(remove);
		}
		return tile;
	}

	function imageSize(url) {
		const padding = url.endsWith("==") ? 2 : url.endsWith("=") ? 1 : 0;
		return (url.length - url.indexOf(",") - 1) * .75 - padding;
	}

	function addImage(image) {
		if (images.length >= maxImages) element("error").textContent = "每次最多添加 4 张图片";
		else if (images.reduce((sum, item) => sum + imageSize(item.url), imageSize(image.url)) > maxBytes) {
			element("error").textContent = "图片总大小不能超过 8 MiB";
		}
		else {
			element("error").textContent = state.error || "";
			images.push(image);
			saveDraft(true);
			attachments.append(thumbnail(image, true));
			updateSend();
			question.focus();
		}
	}

	async function fromClipboard(file) {
		const bitmap = await createImageBitmap(file);
		const canvas = document.createElement("canvas");
		const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		const context = canvas.getContext("2d");
		context.fillStyle = "white";
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		bitmap.close();
		const url = canvas.toDataURL();
		return { url: imageSize(url) > maxBytes / maxImages ? canvas.toDataURL("image/jpeg", .94) : url };
	}

	document.addEventListener("paste", async event => {
		if (!state || event.target.closest("input, dialog, #sideChat") || preview.open) return;
		const files = [...event.clipboardData.files].filter(file => /^image\/(png|jpeg)$/.test(file.type));
		if (!files.length) return;
		event.preventDefault();
		if (pasting) {
			element("error").textContent = "正在读取图片，请稍后再粘贴";
			return;
		}
		pasting = true;
		updateSend();
		const draft = images;
		try {
			for (const file of files) {
				if (images.length >= maxImages) {
					element("error").textContent = "每次最多添加 4 张图片";
					break;
				}
				const image = await fromClipboard(file);
				if (images !== draft) break;
				addImage(image);
			}
		}
		catch {
			if (images === draft) element("error").textContent = "无法读取粘贴的图片";
		}
		finally {
			pasting = false;
			updateSend();
		}
	});

	// Rendered selections can span bold text, links to pages or line breaks.
	// Recover a contiguous Markdown slice, never a guessed full answer.
	function selectedMarkdown(selection, text) {
		const selected = selection.toString().trim();
		if (selected && text.includes(selected)) return selected;
		const fragment = selection.getRangeAt(0).cloneContents();
		if (fragment.querySelector("math, .katex")) return;
		const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
		let start = -1;
		let end = 0;
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const part = node.textContent.trim();
			if (!part) continue;
			const offset = text.indexOf(part, end);
			if (offset < 0) return;
			if (start < 0) start = offset;
			else if (!/^[\s*_~`#>]*$/.test(text.slice(end, offset))) return;
			end = offset + part.length;
		}
		if (start >= 0) return text.slice(start, end);
	}

	function noteButton(bar, index, text, save) {
		const note = actionButton("note", "将回答或选中内容保存为 Zotero 笔记");
		note.onmousedown = event => event.preventDefault();
		note.onclick = () => {
			const selection = window.getSelection();
			const answer = bar.previousElementSibling;
			if (selection.isCollapsed) return save({ index });
			const inside = answer.contains(selection.anchorNode) && answer.contains(selection.focusNode);
			const snippet = inside && selectedMarkdown(selection, text);
			if (snippet) save({ index, selection: snippet });
			else element("error").textContent = "无法对应到回答原文，请重新选择同一回答中的文字";
		};
		return note;
	}

	function messageActions(index, text) {
		const bar = document.createElement("div");
		bar.className = "row answer-actions";
		const retry = actionButton("retry", "重新生成并保留原回答");
		retry.onclick = () => post("retry", { index, model: model.value, effort: effort.value });
		retry.disabled = !model.value || state.busy;
		const branch = actionButton("branch", "从这里新建分支");
		branch.onclick = () => post("branch", { index });
		branch.disabled = state.busy;
		const note = noteButton(bar, index, text, fields => post("note", fields));
		const discuss = actionButton("sideOpen", "侧边聊天");
		discuss.dataset.index = index;
		discuss.onclick = () => side.resume(index);
		bar.append(copyButton(text), retry, branch, note, discuss);
		const message = history()[index];
		if (!message?.interrupted && message?.sources?.length > 1) {
			const compare = document.createElement("button");
			compare.textContent = "跨篇笔记";
			compare.title = "编辑回答和已匹配的原文摘录";
			compare.onclick = () => post("comparisonNote", { index, session: state.active });
			bar.append(compare);
		}
		return bar;
	}

	function sourceList(message, index, container = messages) {
		const { sources = [], warnings = [] } = message;
		if (!sources.length && !warnings.length) return;
		const details = document.createElement("details");
		details.className = "sources";
		details.dataset.index = index;
		const summary = document.createElement("summary");
		summary.textContent = "来源 " + sources.length + (warnings.length ? " · " + warnings.length + " 条核对提示" : "");
		details.append(summary);
		for (const warning of warnings) {
			const line = document.createElement("blockquote");
			line.textContent = warning;
			details.append(line);
		}
		sources.forEach((source, i) => {
			const row = document.createElement("section");
			row.textContent = "S" + (i + 1) + " · " + source.title;
			const coverage = document.createElement("div");
			if (source.kind === "摘要") coverage.textContent = source.abstract ? "仅摘要 · 无页码" : "缺少摘要";
			else {
				const pages = source.pages?.length || 0;
				coverage.textContent = [source.kind, source.totalPages && (pages + " / " + source.totalPages + " 页"),
					source.partial && "仅相关片段", (source.quotes?.length || 0) + " 处引文匹配"].filter(Boolean).join(" · ");
			}
			coverage.className = "coverage";
			row.append(coverage);
			if (source.abstract) {
				const abstract = document.createElement("blockquote");
				abstract.textContent = source.abstract;
				row.append(abstract);
			}
			for (const page of source.pages || []) {
				const button = document.createElement("button");
				button.textContent = "p. " + page;
				button.dataset.page = page;
				button.dataset.source = i + 1;
				row.append(button);
			}
			for (const excerpt of source.quotes?.length ? source.quotes : source.excerpts || []) {
				const quote = document.createElement("blockquote");
				const jump = document.createElement("button");
				jump.textContent = "p. " + excerpt.page;
				jump.title = "定位原文";
				jump.dataset.passage = excerpt.page;
				jump.dataset.source = i + 1;
				jump.dataset.quote = excerpt.text;
				quote.append(jump, " · " + excerpt.text);
				row.append(quote);
			}
			details.append(row);
		});
		container.append(details);
	}

	function append(role, text, index, complete = false, pictures = []) {
		const node = document.createElement("div");
		node.className = role;
		node.dataset.index = index;
		if (role === "assistant") {
			renderAnswer(node, text, history()[index]?.sources);
			messages.append(node);
		}
		else {
			const row = document.createElement("div");
			row.className = "row user-row";
			const reuse = actionButton("reuse", "重新使用问题");
			reuse.onclick = () => {
				insertPrompt(text);
				for (const image of pictures) addImage({ ...image });
			};
			node.textContent = text;
			if (pictures.length) {
				const gallery = document.createElement("div");
				gallery.className = "images";
				gallery.append(...pictures.map((image, i) => thumbnail(image, false, index, i)));
				node.prepend(gallery);
			}
			const revise = actionButton("revise", "编辑问题并创建分支");
			revise.disabled = state.busy;
			revise.onclick = () => {
				restoreDraft({ text, images: pictures, editIndex: index });
				saveDraft(true);
				question.focus();
			};
			row.append(revise, reuse, node);
			messages.append(row);
		}
		if (role === "assistant" && complete) {
			messages.append(messageActions(index, text));
			sourceList(history()[index], index);
		}
		return node;
	}

	function renderMessages(changed) {
		cancelAnimationFrame(frame);
		frame = null;
		stream = null;
		const pinned = changed || (element("sideChat").hidden && atBottom());
		messages.replaceChildren();
		tooltip.hidden = true;
		const turns = history();
		for (const [index, message] of turns.entries()) {
			const complete = !state.busy || message !== turns.at(-1);
			append(message.role, message.text, index, complete, message.images);
			if (complete && message.interrupted) {
				const label = document.createElement("div");
				label.className = "byline";
				label.textContent = "生成已中断，以上为已收到的内容";
				messages.append(label);
			}
		}
		if (state.busy) {
			const last = turns.at(-1);
			stream = last?.role === "assistant"
				? { node: messages.lastChild, text: last.text }
				: { node: append("assistant", "", turns.length), text: "" };
		}
		else if (!turns.length) messages.append(starters());
		if (pinned) messages.scrollTop = turns.length ? messages.scrollHeight : 0;
		updateLatest();
	}

	function atBottom() {
		return messages.scrollHeight - messages.scrollTop - messages.clientHeight < 45;
	}

	function updateLatest() {
		latest.hidden = atBottom();
	}

	messages.addEventListener("scroll", updateLatest);
	new ResizeObserver(updateLatest).observe(messages);
	latest.onclick = () => {
		messages.scrollTop = messages.scrollHeight;
		question.focus();
		updateLatest();
	};

	function flush() {
		frame = null;
		if (sideSelection.holds(stream.node)) return;
		const pinned = element("sideChat").hidden && atBottom();
		renderAnswer(stream.node, stream.text.replace(/(\[(?:S(\d{1,4})\s+)?p\.\s*\d{1,6}\])⟦[^⟧\n]{0,500}$/i, "$1"));
		if (pinned) messages.scrollTop = messages.scrollHeight;
		updateLatest();
	}

	function resizeQuestion(input = question) {
		input.rows = 1;
		if (!input.value) return;
		const style = getComputedStyle(input);
		const height = input.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
		input.rows = Math.max(1, Math.round(height / parseFloat(style.lineHeight)));
	}

	function updateSend() {
		const unsupported = images.length && state?.models.find(item => item.id === model.value)?.supportsImages === false;
		element("imageWarning").hidden = !unsupported;
		send.disabled = !state || state.busy || !model.value || pasting || unsupported || (!images.length && !question.value.trim());
		capture.hidden = !state?.canCapture;
		capture.disabled = !state?.canCapture || state.busy || pasting || images.length >= maxImages;
		capture.title = state?.canCapture ? "框选截图，也可直接粘贴图片" : "打开 PDF 后可框选截图，也可直接粘贴图片";
	}

	function updateEffort(preferred) {
		const selected = state.models.find(m => m.id === model.value);
		modelName.textContent = model.value;
		element("settings").title = model.value ? "问答设置 · " + model.value : "问答设置";
		const options = selected?.efforts ?? [];
		effort.replaceChildren(...options.map(value => new Option(value, value)));
		effort.value = options.includes(preferred) ? preferred : selected?.defaultEffort || options[0] || "";
		effort.disabled = state.busy || !options.length;
		updateSend();
	}

	function editing(enabled) {
		element("historyTools").hidden = enabled;
		element("confirmDelete").hidden = true;
		search.hidden = session.hidden = enabled;
		edit.hidden = !enabled;
		if (enabled) {
			name.value = current().title;
			name.select();
		}
	}

	let openButton;
	function dismiss(restoreFocus = false) {
		if (!openButton) return;
		element(openButton.id + "Panel").hidden = true;
		openButton.setAttribute("aria-expanded", "false");
		if (restoreFocus) openButton.focus();
		openButton = null;
		editing(false);
	}

	for (const id of ["history", "settings"]) {
		const button = element(id);
		const panel = element(id + "Panel");
		button.onclick = () => {
			if (button === openButton) return dismiss();
			dismiss();
			openButton = button;
			button.setAttribute("aria-expanded", "true");
			panel.hidden = false;
			if (id === "history") {
				search.value = "";
				showHistory();
				search.focus();
			}
			else panel.querySelector("select:enabled")?.focus();
		};
	}
	function outside(event) {
		if (openButton && !openButton.contains(event.target)
			&& !element(openButton.id + "Panel").contains(event.target)) dismiss();
	}
	document.addEventListener("click", outside);
	document.addEventListener("focusin", outside);
	document.addEventListener("keydown", event => {
		if (event.key === "Escape") {
			tooltip.hidden = true;
			dismiss(true);
		}
	});

	function saveDraft(withImages = false) {
		if (state?.active) post("draft", {
			id: state.active, text: question.value, editIndex, ...(withImages ? { images } : {})
		});
	}

	function restoreDraft(draft = {}) {
		images = [...(draft?.images ?? [])];
		attachments.replaceChildren(...images.map(image => thumbnail(image, true)));
		question.value = draft?.text || "";
		editIndex = draft?.editIndex;
		element("revision").hidden = !Number.isInteger(editIndex);
		resizeQuestion();
		updateSend();
	}

	element("cancelRevision").onclick = () => {
		restoreDraft();
		saveDraft(true);
	};

	function showHistory(ids) {
		if (!state) return;
		const groups = new Map(["置顶", "今天", "近七天", "更早"].map(label => {
			const group = document.createElement("optgroup");
			group.label = label;
			return [label, group];
		}));
		const today = new Date().setHours(0, 0, 0, 0);
		let count = 0;
		for (const item of state.sessions) {
			if (ids && !ids.includes(item.id)) continue;
			const group = item.pinned ? "置顶" : item.updated >= today ? "今天"
				: item.updated >= today - 6 * 86400000 ? "近七天" : "更早";
			const option = new Option(item.title || "新会话", item.id);
			option.title = option.text;
			groups.get(group).append(option);
			count++;
		}
		const populated = [...groups.values()].filter(group => group.childElementCount);
		session.replaceChildren(...populated);
		session.size = Math.min(10, Math.max(2, count + populated.length));
		session.value = state.active;
		element("noResults").hidden = count > 0;
		element("activeTitle").textContent = current()?.title || "新会话";
		const pin = element("pin");
		pin.setAttribute("aria-pressed", !!current()?.pinned);
		pin.title = current()?.pinned ? "取消置顶" : "置顶会话";
		pin.setAttribute("aria-label", pin.title);
		pin.disabled = element("deleteSession").disabled = session.disabled = rename.disabled = state.busy || !current();
	}

	search.oninput = () => {
		const query = search.value.trim();
		if (query) post("searchHistory", { query });
		else showHistory();
	};
	element("pin").onclick = () => post("pin", { id: state.active });
	element("exportSession").onclick = () => {
		post("exportSession", { id: state.active });
		dismiss(true);
	};
	element("deleteSession").onclick = () => {
		element("historyTools").hidden = true;
		element("confirmDelete").hidden = false;
		element("cancelDelete").focus();
	};
	element("cancelDelete").onclick = () => editing(false);
	element("deleteNow").onclick = () => {
		post("delete", { id: state.active });
		dismiss(true);
	};

	function render(next) {
		const changed = state?.active !== next.active;
		const restore = changed || !state?.models.length;
		state = next;
		if (changed) {
			sideSelection.clear();
			restoreDraft(state.draft);
		}
		research.render(state);
		element("alwaysOnTop").hidden = !state.floating;
		element("alwaysOnTop").disabled = element("float").disabled = state.busy;
		element("alwaysOnTop").setAttribute("aria-pressed", !!state.alwaysOnTop);
		element("float").title = state.floating ? "返回侧栏" : "在独立窗口打开";
		element("float").setAttribute("aria-label", element("float").title);
		element("title").textContent = element("title").title = state.title;
		element("error").textContent = state.error || "";
		element("status").textContent = state.busy ? "正在分析论文…"
			: !state.models.length && !state.error ? "正在连接…" : "";
		const passage = element("passage");
		if (passage.textContent !== state.selection) {
			toggleSelection.setAttribute("aria-expanded", "false");
			passage.textContent = state.selection;
		}
		element("selection").hidden = !state.selection;
		question.placeholder = state.selection ? "询问选中的内容…" : "询问这篇论文…";
		showHistory();
		if (openButton === element("history") && search.value.trim()) search.oninput();
		element("memory").hidden = !state.memory;
		element("memory").querySelector("div").textContent = state.memory || "";
		if (changed || state.busy) editing(false);
		element("new").disabled = element("clearSelection").disabled = state.busy;
		const previous = restore ? state.preferredModel : model.value;
		model.replaceChildren(...state.models.map(m => new Option(m.id, m.id)));
		if (state.models.some(m => m.id === previous)) model.value = previous;
		model.disabled = state.busy || !state.models.length;
		const preferred = model.value === state.preferredModel ? state.preferredEffort : undefined;
		updateEffort(restore ? preferred : effort.value);
		send.hidden = state.busy;
		stop.hidden = !state.busy;
		stop.disabled = false;
		element("full").disabled = state.busy;
		renderMessages(changed);
		side.render(state);
	}

	window.addEventListener("message", ({ data }) => {
		if (data?.type === "state") render(data);
		else if (data?.type === "sideState" && data.active === state?.active) side.render(data);
		else if (data?.type === "sideDelta") side.delta(data);
		else if (data?.type === "restoreDraft") restoreDraft(data.draft);
		else if (data?.type === "historyResults" && data.query === search.value.trim()) showHistory(data.ids);
		else if (data?.type === "notice") {
			const notice = element("notice");
			notice.textContent = data.text;
			notice.hidden = false;
			clearTimeout(noticeTimeout);
			noticeTimeout = setTimeout(() => { notice.hidden = true; }, 3200);
		}
		else if (data?.type === "capture" && data.image) addImage(data.image);
		else if (data?.type === "delta" && stream) {
			stream.text += data.text;
			if (!frame) frame = requestAnimationFrame(flush);
		}
	});
	function citationAt(target) {
		const button = target.closest("button[data-page],button[data-passage]");
		if (!button) return;
		const { page, source, quote } = button.dataset;
		const index = Number(button.closest("[data-index]").dataset.index);
		return { index, page: Number(page || button.dataset.passage), source: Number(source), quote };
	}
	messages.addEventListener("click", event => {
		const citation = citationAt(event.target);
		if (citation) {
			tooltip.hidden = true;
			post("page", citation);
		}
	});
	function previewCitation(event) {
		const citation = citationAt(event.target);
		if (!citation) return;
		const { index, source, page, quote } = citation;
		const paper = history()[index]?.sources?.[source - 1];
		const text = quote || paper?.excerpts?.find(item => item.page === page)?.text;
		tooltip.textContent = (paper?.title || (source === 1 ? state.title : "S" + source)) + " · p. " + page
			+ (quote && !paper?.quotes?.some(q => q.page === page && q.text === quote) ? " · 引文待核对" : "")
			+ (text ? "\n" + text : "");
		const box = event.target.getBoundingClientRect();
		tooltip.style.bottom = box.top > window.innerHeight / 2 ? window.innerHeight - box.top + 6 + "px" : "auto";
		tooltip.style.top = box.top > window.innerHeight / 2 ? "auto" : box.bottom + 6 + "px";
		tooltip.hidden = false;
	}
	for (const event of ["mouseover", "focusin"]) messages.addEventListener(event, previewCitation);
	for (const event of ["mouseout", "focusout", "scroll"]) messages.addEventListener(event, () => { tooltip.hidden = true; });
	capture.onclick = () => post("capture");
	model.onchange = () => updateEffort();
	session.onchange = () => {
		post("switch", { id: session.value });
		dismiss(true);
	};
	rename.onclick = () => editing(true);
	element("cancel").onclick = () => editing(false);
	name.onkeydown = event => {
		if (event.key === "Escape") editing(false);
	};
	edit.onsubmit = event => {
		event.preventDefault();
		if (!name.value.trim()) return;
		post("rename", { title: name.value.trim() });
		dismiss(true);
	};
	for (const id of ["new", "close", "clearSelection", "float", "alwaysOnTop"]) element(id).onclick = () => post(id);
	stop.onclick = () => {
		stop.disabled = true;
		post("stop");
	};
	question.oninput = () => {
		saveDraft();
		resizeQuestion();
		updateSend();
	};
	new ResizeObserver(() => resizeQuestion()).observe(messages);
	question.onkeydown = event => {
		if (event.defaultPrevented) return;
		if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
			event.preventDefault();
			if (!send.disabled) question.form.requestSubmit();
		}
	};
	question.form.onsubmit = event => {
		event.preventDefault();
		if (send.disabled) return;
		post("ask", {
			...(Number.isInteger(editIndex) ? { editIndex } : {}),
			question: question.value.trim() || "请结合论文解释附图中的内容。",
			...(images.length ? { images } : {}),
			model: model.value, effort: effort.value, full: element("full").checked
		});
		restoreDraft();
		question.focus();
	};
	post("ready");
})();
