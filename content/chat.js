/* global markdownit, katex */
(() => {
	"use strict";
	const element = id => document.getElementById(id);
	const messages = element("messages");
	const question = element("question");
	const model = element("model");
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

	// Only the renderer creates interactive markup. Paper text cannot load remote resources.
	const markdown = markdownit({ breaks: true }).disable(["link", "image", "autolink"]);
	markdown.inline.ruler.before("escape", "paper", (parser, silent) => {
		const start = parser.pos;
		const source = parser.src;
		const marker = /^(?:\[p\.\s*(\d{1,6})\]|\$\$?|\\[([])/i.exec(source.slice(start));
		if (!marker) return false;
		const [open, page] = marker;
		let end = start + open.length;
		if (page) {
			const match = /^⟦([^⟧\n]{1,500})⟧/u.exec(source.slice(end, parser.posMax));
			if (match) end += match[0].length;
			if (!silent) {
				const token = parser.push("page", "", 0);
				token.content = page;
				token.meta = match?.[1];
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
		const quote = tokens[i].meta;
		const anchor = quote ? ' data-quote="' + markdown.utils.escapeHtml(quote) + '"' : "";
		return '<button' + anchor + ' data-page="' + page + '" title="跳到 PDF 第 ' + page + ' 页">[p. ' + page + ']</button>';
	};
	markdown.renderer.rules.formula = (tokens, i) => katex.renderToString(tokens[i].content, {
		output: "mathml", displayMode: tokens[i].block, throwOnError: false, trust: false, maxSize: 20
	});

	function renderAnswer(node, text) {
		try {
			node.innerHTML = markdown.render(text);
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
		text = text.replace(/(\[p\.\s*\d{1,6}\])⟦[^⟧\n]{1,500}⟧/gi, "$1");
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
				range.selectNodeContents(button.previousElementSibling);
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
			["解释选文", "结合上下文解释这段选文，说明它在论文中的作用。"],
			["梳理符号", "沿用论文原始记号，逐一解释选文中的符号、定义和假设。"],
			["翻译为中文", "把这段选文翻译为中文，保留公式和专业术语。"]
		] : [
			["概括主要贡献", "论文解决了什么问题？请结合原文说明主要贡献及其局限。"],
			["讲解核心方法", "沿用论文的记号，逐步讲解核心方法和关键公式。"],
			["分析实验结果", "作者如何设计实验？请对照基线和指标，分析结果支持的结论。"]
		];
		for (const [label, prompt] of prompts) {
			const button = document.createElement("button");
			button.textContent = label;
			button.title = prompt;
			button.onclick = () => insertPrompt(prompt);
			box.append(button);
		}
		return box;
	}

	preview.querySelector("button").onclick = () => preview.close();
	preview.onclose = () => enlarged.removeAttribute("src");
	enlarged.onclick = () => enlarged.classList.toggle("zoom");

	function thumbnail(image, removable) {
		const tile = document.createElement("div");
		tile.className = "thumbnail";
		const button = document.createElement("button");
		button.type = "button";
		const img = document.createElement("img");
		img.alt = image.page ? "第 " + image.page + " 页截图" : "粘贴的图片";
		img.src = image.url;
		button.append(img);
		if (image.page) {
			const badge = document.createElement("span");
			badge.textContent = "p. " + image.page;
			button.append(badge);
		}
		button.onclick = () => {
			enlarged.classList.remove("zoom");
			enlarged.src = image.url;
			enlarged.alt = img.alt;
			preview.showModal();
		};
		tile.append(button);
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
		if (!state || event.target === name || preview.open) return;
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

	function append(role, text, complete = false, pictures = []) {
		const node = document.createElement("div");
		node.className = role;
		if (role === "assistant") {
			renderAnswer(node, text);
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
				gallery.append(...pictures.map(image => thumbnail(image, false)));
				node.prepend(gallery);
			}
			row.append(reuse, node);
			messages.append(row);
		}
		if (role === "assistant" && complete) messages.append(copyButton(text));
		return node;
	}

	function renderMessages(changed) {
		cancelAnimationFrame(frame);
		frame = null;
		stream = null;
		const pinned = changed || atBottom();
		messages.replaceChildren();
		const history = state.sessions.find(s => s.id === state.active)?.messages ?? [];
		for (const message of history) {
			const complete = !state.busy || message !== history.at(-1);
			append(message.role, message.text, complete, message.images);
			if (complete && message.interrupted) {
				const label = document.createElement("div");
				label.className = "byline";
				label.textContent = "生成已中断，以上为已收到的内容";
				messages.append(label);
			}
		}
		if (state.busy) {
			const last = history.at(-1);
			stream = last?.role === "assistant"
				? { node: messages.lastChild, text: last.text }
				: { node: append("assistant", ""), text: "" };
		}
		else if (!history.length) messages.append(starters());
		if (pinned) messages.scrollTop = history.length ? messages.scrollHeight : 0;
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
		const pinned = atBottom();
		renderAnswer(stream.node, stream.text.replace(/(\[p\.\s*\d{1,6}\])⟦[^⟧\n]{0,500}$/i, "$1"));
		if (pinned) messages.scrollTop = messages.scrollHeight;
		updateLatest();
	}

	function resizeQuestion() {
		question.rows = 1;
		if (!question.value) return;
		const style = getComputedStyle(question);
		const height = question.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
		question.rows = Math.max(1, Math.round(height / parseFloat(style.lineHeight)));
	}

	function updateSend() {
		const unsupported = images.length && state?.models.find(item => item.id === model.value)?.supportsImages === false;
		element("imageWarning").hidden = !unsupported;
		send.disabled = !state || state.busy || !model.value || pasting || unsupported || (!images.length && !question.value.trim());
		capture.disabled = !state?.canCapture || state.busy || pasting || images.length >= maxImages;
		capture.title = state?.canCapture ? "框选截图，也可直接粘贴图片" : "打开 PDF 后可框选截图，也可直接粘贴图片";
	}

	function updateEffort(preferred) {
		const selected = state.models.find(m => m.id === model.value);
		const options = selected?.efforts ?? [];
		effort.replaceChildren(...options.map(value => new Option(value, value)));
		effort.value = options.includes(preferred) ? preferred : selected?.defaultEffort || options[0] || "";
		effort.disabled = state.busy || !options.length;
		updateSend();
	}

	function editing(enabled) {
		session.hidden = rename.hidden = enabled;
		edit.hidden = !enabled;
		if (enabled) {
			name.value = session.selectedOptions[0].text;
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
			panel.querySelector("select:enabled")?.focus();
		};
	}
	function outside(event) {
		if (openButton && !openButton.contains(event.target)
			&& !element(openButton.id + "Panel").contains(event.target)) dismiss();
	}
	document.addEventListener("click", outside);
	document.addEventListener("focusin", outside);
	document.addEventListener("keydown", event => {
		if (event.key === "Escape") dismiss(true);
	});

	function resetDraft() {
		images = [];
		attachments.replaceChildren();
		question.value = "";
		resizeQuestion();
	}

	function render(next) {
		const changed = state?.active !== next.active;
		const restore = changed || !state?.models.length;
		state = next;
		if (changed) resetDraft();
		element("title").textContent = element("title").title = state.title;
		element("error").textContent = state.error || "";
		element("status").textContent = state.busy ? "正在分析论文…"
			: !state.models.length && !state.error ? "正在连接…" : "";
		element("selection").hidden = !state.selection;
		element("selection").querySelector("blockquote").textContent = state.selection;
		session.replaceChildren(...state.sessions.map(s => new Option(s.title || "新会话", s.id)));
		session.size = Math.min(6, Math.max(2, state.sessions.length));
		session.value = state.active;
		session.disabled = rename.disabled = state.busy || !state.sessions.length;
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
	}

	window.addEventListener("message", ({ data }) => {
		if (data?.type === "state") render(data);
		else if (data?.type === "capture" && data.image) addImage(data.image);
		else if (data?.type === "delta" && stream) {
			stream.text += data.text;
			if (!frame) frame = requestAnimationFrame(flush);
		}
	});
	messages.addEventListener("click", event => {
		const citation = event.target.closest("button[data-page]")?.dataset;
		if (citation) post("page", { page: Number(citation.page), quote: citation.quote });
	});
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
	for (const id of ["new", "close", "clearSelection"]) element(id).onclick = () => post(id);
	stop.onclick = () => {
		stop.disabled = true;
		post("stop");
	};
	question.oninput = () => {
		resizeQuestion();
		updateSend();
	};
	window.addEventListener("resize", resizeQuestion);
	question.onkeydown = event => {
		if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
			event.preventDefault();
			if (!send.disabled) question.form.requestSubmit();
		}
	};
	question.form.onsubmit = event => {
		event.preventDefault();
		if (send.disabled) return;
		post("ask", {
			question: question.value.trim() || "请结合论文解释附图中的内容。",
			...(images.length ? { images } : {}),
			model: model.value, effort: effort.value, full: element("full").checked
		});
		resetDraft();
		updateSend();
		question.focus();
	};
	post("ready");
})();
