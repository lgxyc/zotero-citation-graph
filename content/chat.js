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
	let images = [], quotes = [];
	let pasting = false;
	const maxImages = 4;
	const maxBytes = 8 * 1024 * 1024;
	const post = (action, fields) => window.postMessage({ type: "chat", action, ...fields }, "*");
	let state;
	let editIndex, originalDraft, citationAnchor;
	let noticeTimeout;
	const research = window.Research.init({ post, updateQuestion });
	const search = element("searchHistory");
	const tooltip = element("citationPreview");
	const current = () => state.sessions.find(s => s.id === state.active);
	const history = () => current()?.messages ?? [];
	const { applyStarterPrompt, more } = window.ChatControls;
	element("exportSession").dataset.label = "导出 HTML";
	element("historyTools").append(more([element("exportSession"), element("deleteSession")], "更多会话操作"));
	const side = window.SideChat.mount({
		messages, post, copyButton, noteButton, citationAt, resizeQuestion, imageButton,
		answerAt: index => history()[index]?.text,
		imagesAt: index => history()[index - 1]?.images || [],
		options: () => ({ model: model.value, effort: effort.value })
	});
	const sideSelection = window.SideSelection.mount(messages, side.open, () => transcript.release(),
		quote => post("quoteAnswer", { id: state.active, quote }));
	const transcript = window.ChatTranscript.mount({
		log: messages, latest, input: question, question: userRow, actions: messageActions,
		empty: starters, holds: sideSelection.holds
	});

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

	function insertPrompt(prompt, previous) {
		question.value = applyStarterPrompt(question.value, prompt, previous);
		question.focus();
		question.setSelectionRange(question.value.length, question.value.length);
		saveDraft();
		resizeQuestion();
		updateSend();
	}

	function hasPassage() {
		return state.selection || quotes.length;
	}

	function starters() {
		const box = document.createElement("section");
		box.className = "empty";
		const heading = document.createElement("h2");
		heading.textContent = hasPassage() ? "如何解读这段选文？" : "想从哪里开始读？";
		box.append(heading);
		const prompts = hasPassage() ? [
			["scan-text", "解释选文", "结合上下文解释这段选文，说明它在论文中的作用。"],
			["sigma", "梳理符号", "沿用论文原始记号，逐一解释选文中的符号、定义和假设。"]
		] : [
			["book-open", "概括主要贡献", "论文解决了什么问题？请结合原文说明主要贡献及其局限。"],
			["list-tree", "讲解核心方法", "沿用论文的记号，逐步讲解核心方法和关键公式。"],
			["chart-column", "分析实验结果", "作者如何设计实验？请对照基线和指标，分析结果支持的结论。"]
		];
		let previous;
		for (const [icon, label, prompt] of prompts) {
			const button = document.createElement("button");
			button.append(element(icon + "Icon").content.cloneNode(true), label);
			button.title = prompt;
			button.onclick = () => {
				insertPrompt(prompt, previous);
				previous = prompt;
			};
			box.append(button);
		}
		return box;
	}

	preview.querySelector("button").onclick = () => preview.close();
	preview.onclose = () => enlarged.removeAttribute("src");
	enlarged.onclick = () => enlarged.classList.toggle("zoom");

	function imageButton(image, showPage = true) {
		const button = document.createElement("button");
		button.type = "button";
		const img = document.createElement("img");
		img.alt = image.page ? "第 " + image.page + " 页截图" : "粘贴的图片";
		img.src = image.url;
		button.append(img);
		if (showPage && image.page) {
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
		return button;
	}

	function thumbnail(image, removable, index, imageIndex) {
		const tile = document.createElement("div");
		tile.className = "thumbnail";
		const button = imageButton(image, removable);
		if (image.page && !removable) {
			const badge = document.createElement("button");
			badge.textContent = "p. " + image.page;
			badge.className = "image-page";
			badge.title = "定位到截图原文";
			badge.onclick = () => post("imagePage", { index, imageIndex });
			tile.append(badge);
		}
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
		else {
			const quote = document.createElement("button");
			quote.type = "button";
			quote.className = "quote-image";
			quote.textContent = "引用";
			quote.title = "将这张图片添加到当前问题";
			quote.setAttribute("aria-label", "引用第 " + (imageIndex + 1) + " 张图片，" + button.firstChild.alt);
			quote.onclick = () => {
				if (images.some(item => item.url === image.url && item.page === image.page
					&& String(item.rect) === String(image.rect))) question.focus();
				else addImage({ ...image });
			};
			tile.append(quote);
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

	// Markdown-it tracks list markers and indentation by source line. Only
	// restore whole lines when both boundary items are selected in full.
	function selectedItems(range, answer, text) {
		const items = [...answer.querySelectorAll("li[data-lines]")].filter(item => range.intersectsNode(item));
		if (!items.length) return;
		const first = items[0], last = items.at(-1);
		if (first.parentElement !== last.parentElement) return;
		const whole = document.createRange();
		whole.setStartBefore(first);
		whole.setEndAfter(last);
		if (range.toString().trim() !== whole.toString().trim()) return;
		const start = Number(first.dataset.lines.split(":")[0]);
		const end = Number(last.dataset.lines.split(":")[1]);
		return text.split("\n").slice(start, end).join("\n").trimEnd();
	}

	function selectedMarkdown(selection, text, answer) {
		const range = selection.getRangeAt(0).cloneRange();
		for (const [node, start] of [[range.startContainer, true], [range.endContainer, false]]) {
			const formula = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest("[data-formula]");
			if (formula && start) range.setStartBefore(formula);
			else if (formula) range.setEndAfter(formula);
		}
		const list = selectedItems(range, answer, text);
		if (list) return list;
		const fragment = range.cloneContents();
		for (const node of fragment.querySelectorAll("[data-formula], [data-citation]"))
			node.replaceWith(node.dataset.formula || node.dataset.citation);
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
		const note = actionButton("note", "将回答或选中内容加入笔记，多篇对比保存为独立笔记");
		note.onmousedown = event => event.preventDefault();
		note.onclick = () => {
			const selection = window.getSelection();
			const answer = bar.previousElementSibling;
			if (selection.isCollapsed) return save({ index });
			const inside = answer.contains(selection.anchorNode) && answer.contains(selection.focusNode);
			const snippet = inside && selectedMarkdown(selection, text, answer);
			if (snippet) save({ index, selection: snippet });
			else element(bar.closest("#sideChat") ? "sideStatus" : "error").textContent = "无法对应到回答原文，请重新选择同一回答中的文字";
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
		const note = noteButton(bar, index, text, fields => post("note", { ...fields, session: state.active }));
		const discuss = actionButton("sideOpen", "侧边聊天");
		discuss.dataset.index = index;
		discuss.onclick = () => side.resume(index);
		retry.dataset.label = "重新生成";
		branch.dataset.label = "新建分支";
		bar.append(copyButton(text), note, discuss, more([retry, branch]));
		return bar;
	}

	function quoteSource(quote) {
		if (quote.kind === "answer") return "回答";
		const page = quote.position.pageIndex + 1;
		return "p. " + page + (quote.position.nextPageRects?.length ? "–" + (page + 1) : "");
	}

	function quoteRow(quote, index) {
		const row = element("draftQuote").content.firstElementChild.cloneNode(true);
		const locate = row.querySelector(".quote-locate");
		const preview = row.querySelector(".quote-preview");
		const edit = row.querySelector(".quote-edit");
		const input = row.querySelector("input");
		const fields = { id: state.active, quoteId: quote.id };
		const number = document.createElement("span");
		number.textContent = index + 1;
		locate.append(number, quoteSource(quote));
		locate.setAttribute("aria-label", "回到出处 " + (index + 1) + " · " + quoteSource(quote));
		locate.onclick = () => {
			if (quote.kind === "pdf") post("quoteLocate", fields);
			else if (!sideSelection.locate(quote)) element("error").textContent = "回答内容已变化，无法准确定位这段选文。";
		};
		row.querySelector(".quote-text").textContent = quote.text;
		row.querySelector(".quote-comment").textContent = quote.comment;
		preview.onclick = () => preview.setAttribute("aria-expanded", preview.getAttribute("aria-expanded") !== "true");
		row.querySelector(".quote-remove").onclick = () => post("quoteRemove", fields);
		edit.append(element("reviseIcon").content.cloneNode(true));
		edit.onclick = () => {
			input.hidden = false;
			input.value = quote.comment;
			input.focus();
		};
		input.onkeydown = event => {
			if (event.isComposing || !["Escape", "Enter"].includes(event.key)) return;
			event.preventDefault();
			event.stopPropagation();
			if (event.key === "Escape") input.value = quote.comment;
			edit.focus();
		};
		input.onblur = () => {
			input.hidden = true;
			if (input.value.trim() !== quote.comment) post("quoteEdit", { ...fields, comment: input.value.trim() });
		};
		return row;
	}

	function renderQuotes(next = [], changed) {
		if (!changed && quotes.length === next.length && quotes.every((q, i) =>
			q.id === next[i].id && q.comment === next[i].comment)) return;
		const list = element("draftQuotes");
		const added = next.length > quotes.length;
		quotes = next;
		list.replaceChildren(...quotes.map(quoteRow));
		if (added) element("context").scrollTop = list.offsetTop + list.offsetHeight;
		sideSelection.markDraft(quotes);
	}

	function userRow(row, node, { text, images: pictures = [], context }, index) {
		node.prepend(...(context?.quotes || []).map((quote, i) => {
			const detail = document.createElement("details");
			detail.className = "sent-quote";
			const label = document.createElement("summary");
			label.textContent = (i + 1) + " · " + quoteSource(quote) + " · " + (quote.comment || quote.text.slice(0, 60));
			const passage = document.createElement("blockquote");
			passage.textContent = quote.text;
			detail.append(label, passage);
			return detail;
		}));
		const reuse = actionButton("reuse", "重新使用问题");
		reuse.onclick = () => {
			insertPrompt(text);
			for (const image of pictures) addImage({ ...image });
		};
		if (pictures.length) {
			const gallery = document.createElement("div");
			gallery.className = "images";
			gallery.append(...pictures.map((image, i) => thumbnail(image, false, index, i)));
			node.prepend(gallery);
		}
		const revise = actionButton("revise", "编辑问题并创建分支");
		revise.disabled = state.busy;
		revise.onclick = () => {
			if (!Number.isInteger(editIndex)) originalDraft = { text: question.value, images };
			restoreDraft({ text, images: pictures, editIndex: index });
			saveDraft(true);
			question.focus();
		};
		row.append(revise, reuse);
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
		send.disabled = !state || state.busy || !model.value || pasting || unsupported || (!images.length && !quotes.length && !question.value.trim());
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
		if (event.key === "Escape" && !event.isComposing) {
			hideCitation();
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
		restoreDraft(originalDraft);
		originalDraft = null;
		saveDraft(true);
		question.focus();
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
		session.style.height = (count * 36 + populated.length * 22 + 3) + "px";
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
			originalDraft = state.draft?.beforeEdit;
			sideSelection.clear();
			restoreDraft(state.draft);
		}
		renderQuotes(state.draft?.quotes, changed);
		research.render(state);
		element("alwaysOnTop").hidden = !state.floating;
		element("alwaysOnTop").disabled = element("float").disabled = state.busy;
		element("alwaysOnTop").setAttribute("aria-pressed", !!state.alwaysOnTop);
		element("float").title = state.floating ? "返回侧栏" : "在独立窗口打开";
		element("float").setAttribute("aria-label", element("float").title);
		element("title").textContent = element("title").title = state.title;
		element("error").textContent = state.error || "";
		const waiting = state.busy && (history().at(-1)?.role !== "assistant" || !history().at(-1).text);
		element("status").textContent = waiting ? "正在分析论文…"
			: !state.models.length && !state.error ? "正在连接…" : "";
		const passage = element("passage");
		if (passage.textContent !== state.selection) {
			toggleSelection.setAttribute("aria-expanded", "false");
			passage.textContent = state.selection;
		}
		element("selection").hidden = !state.selection;
		question.placeholder = hasPassage() ? "询问选中的内容…" : "输入问题，/ 指令，@ 文献";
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
		hideCitation();
		transcript.render(history(), state.busy, changed, hasPassage() ? "passage" : "paper");
		for (const button of messages.querySelectorAll(".retry, .branch, .revise")) {
			const disabled = !!state.busy || (button.classList.contains("retry") && !model.value);
			if (button.disabled !== disabled) button.disabled = disabled;
		}
		side.render(state);
	}

	window.addEventListener("message", ({ data }) => {
		if (data?.type === "state") render(data);
		else if (data?.type === "sideState" && data.active === state?.active) {
			if (element("sideMessages").contains(citationAnchor)) hideCitation();
			side.render(data);
		}
		else if (data?.type === "sideDelta") side.delta(data);
		else if (data?.type === "restoreDraft" && (!data.id || data.id === state.active)) {
			originalDraft = data.draft?.beforeEdit;
			restoreDraft(data.draft);
		}
		else if (data?.type === "historyResults" && data.query === search.value.trim()) showHistory(data.ids);
		else if (data?.type === "notice") {
			const notice = element("sideChat").hidden ? element("notice") : element("sideNotice");
			notice.textContent = data.text;
			notice.hidden = false;
			clearTimeout(noticeTimeout);
			(notice.id === "notice" ? element("sideNotice") : element("notice")).hidden = true;
			noticeTimeout = setTimeout(() => { notice.hidden = true; }, 3200);
		}
		else if (data?.type === "capture" && data.image) addImage(data.image);
		else if (data?.type === "delta" && state?.busy) {
			if (element("status").textContent) element("status").textContent = "";
			transcript.delta(data.text);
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
		if (citation) post("page", citation);
	});
	function hideCitation() {
		tooltip.hidden = true;
		citationAnchor?.removeAttribute("aria-describedby");
		citationAnchor = null;
	}
	function previewCitation(event) {
		const citation = citationAt(event.target);
		if (!citation) return;
		hideCitation();
		citationAnchor = event.target;
		const { index, source, page, quote } = citation;
		const paper = (event.currentTarget === messages ? history() : side.history())[index]?.sources?.[source - 1];
		const text = quote || paper?.excerpts?.find(item => item.page === page)?.text;
		tooltip.textContent = (paper?.title || (source === 1 ? state.title : "S" + source)) + " · p. " + page
			+ (quote && !paper?.quotes?.some(q => q.page === page && q.text === quote) ? " · 引文待核对" : "")
			+ (text ? "\n" + text : "");
		const box = event.target.getBoundingClientRect();
		const pane = event.currentTarget.getBoundingClientRect();
		tooltip.style.width = Math.min(380, pane.width - 24) + "px";
		tooltip.hidden = false;
		const { width, height } = tooltip.getBoundingClientRect();
		tooltip.style.left = Math.max(pane.left + 12, Math.min(box.left, pane.right - width - 12)) + "px";
		tooltip.style.top = (box.bottom + height + 8 <= innerHeight ? box.bottom + 6 : Math.max(4, box.top - height - 6)) + "px";
		event.target.setAttribute("aria-describedby", tooltip.id);
	}
	for (const log of [messages, element("sideMessages")]) {
		for (const event of ["mouseover", "focusin"]) log.addEventListener(event, previewCitation);
		for (const event of ["mouseout", "focusout", "scroll", "click"]) log.addEventListener(event, hideCitation, true);
	}
	window.addEventListener("resize", hideCitation);
	capture.onclick = () => post("capture");
	model.onchange = () => {
		updateEffort();
		side.updateInput();
	};
	session.onchange = () => {
		post("switch", { id: session.value });
		dismiss(true);
	};
	rename.onclick = () => editing(true);
	element("cancel").onclick = () => editing(false);
	name.onkeydown = event => {
		if (event.key === "Escape" && !event.isComposing) {
			event.stopPropagation();
			editing(false);
			rename.focus();
		}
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
	function updateQuestion() {
		saveDraft();
		resizeQuestion();
		updateSend();
	}
	question.oninput = updateQuestion;
	// Measuring a one-row textarea temporarily grows the log and clamps its
	// scrollTop. Only recalculate line wrapping when the available width changes.
	for (const input of [question, element("sideQuestion")]) {
		let width;
		new ResizeObserver(([entry]) => {
			if (width === entry.contentRect.width) return;
			width = entry.contentRect.width;
			if (width) resizeQuestion(input);
		}).observe(input);
	}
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
			id: state.active,
			question: question.value.trim() || (quotes.length ? "请按编号解释所选内容并回答各段评论中的问题。" : "请结合论文解释附图中的内容。"),
			...(images.length ? { images } : {}),
			model: model.value, effort: effort.value
		});
		originalDraft = null;
		restoreDraft();
		question.focus();
	};
	post("ready");
})();
