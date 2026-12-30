(() => {
	"use strict";

	const el = id => document.getElementById(id);

	function layout(panel, messages) {
		const divider = el("sideDivider");
		const expand = el("sideExpand");
		const narrow = matchMedia("(max-width: 619px)");
		let expanded = false;
		let ratio = .49;
		const { remember, restore } = window.ChatScroll.mount(messages, el("latest"));

		function adjust(width) {
			const limit = Math.max(300, innerWidth - 301);
			const pixels = Math.min(limit, Math.max(300, width));
			ratio = pixels / innerWidth;
			document.body.style.setProperty("--side-width", ratio * 100 + "%");
			divider.setAttribute("aria-valuenow", Math.round(ratio * 100));
		}
		function update() {
			const open = !panel.hidden;
			const solo = open && (expanded || narrow.matches);
			document.body.classList.toggle("side-open", open);
			document.body.classList.toggle("side-solo", solo);
			divider.hidden = !open || solo;
			for (const node of document.querySelectorAll("body > :is(header, main, footer)")) node.inert = solo;
			expand.setAttribute("aria-pressed", expanded);
			expand.title = expanded ? "恢复并排显示" : "展开侧聊";
			expand.setAttribute("aria-label", expand.title);
			divider.setAttribute("aria-valuenow", Math.round(ratio * 100));
		}
		divider.onpointerdown = event => {
			if (event.button !== 0) return;
			event.preventDefault();
			divider.setPointerCapture(event.pointerId);
		};
		divider.onpointermove = event => {
			if (divider.hasPointerCapture(event.pointerId)) adjust(innerWidth - event.clientX);
		};
		divider.ondblclick = () => adjust(innerWidth * .49);
		divider.onkeydown = event => {
			if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
			event.preventDefault();
			adjust(panel.offsetWidth + (event.key === "ArrowLeft" ? 24 : -24));
		};
		expand.onclick = () => {
			remember();
			expanded = !expanded;
			update();
			restore();
		};
		narrow.addEventListener("change", update);
		function display(open) {
			if (open === !panel.hidden) return;
			panel.hidden = !open;
			expanded = false;
			update();
			restore();
			if (!open) messages.focus({ preventScroll: true });
		}
		return { display, remember };
	}

	function mount({ messages, post, copyButton, noteButton, imagesAt, citationAt, resizeQuestion, answerAt, options, imageButton }) {
		const panel = el("sideChat");
		const { display, remember } = layout(panel, messages);
		const log = el("sideMessages");
		const input = el("sideQuestion");
		const send = el("sideSend");
		const stop = el("sideStop");
		const retry = el("sideRetry");
		const history = el("sideHistory");
		const list = el("sideList");
		const origin = el("sideOrigin");
		const quote = el("sideQuote");
		for (const [name, id] of [["History", "history"], ["Close", "close"], ["Send", "send"], ["Stop", "stop"], ["Latest", "latest"]])
			el("side" + name).append(el(id).firstElementChild.cloneNode(true));
		panel.querySelector("h2").prepend(el("sideOpenIcon").content.cloneNode(true));

		let session, side;
		let threads = [];
		function action(name, fields) {
			if (name === "sideClose" || (name === "sideDelete" && side.id === fields.id)) remember();
			post(name, { session, id: side.id, ...fields });
		}
		function open(index, quote, id) {
			if (!side) remember();
			post("sideOpen", id ? { session, id } : { session, index, quote });
		}
		const resume = index => {
			const saved = threads.find(t => t.index === index);
			open(index, "", saved?.id);
		};

		function entries() {
			const counts = new Map();
			for (const thread of threads) counts.set(thread.index, (counts.get(thread.index) || 0) + 1);
			for (const button of messages.querySelectorAll(".sideOpen")) {
				const count = counts.get(Number(button.dataset.index)) || 0;
				if (Number(button.querySelector("span")?.textContent || 0) === count) continue;
				button.querySelector("span")?.remove();
				if (count) {
					const badge = document.createElement("span");
					badge.textContent = count;
					button.append(badge);
				}
				button.title = count ? "打开侧边聊天（" + count + "）" : "侧边聊天";
				button.setAttribute("aria-label", button.title);
			}
		}

		function preview(node, text) {
			window.ChatRenderer.renderAnswer(node, text);
			for (const link of node.querySelectorAll("[data-page]")) link.replaceWith(link.textContent);
		}

		function menu(visible) {
			history.setAttribute("aria-expanded", visible);
			list.hidden = !visible;
			list.replaceChildren();
			if (!visible) return;
			for (const thread of threads) {
				const row = document.createElement("div");
				row.className = "row";
				const select = document.createElement("button");
				if (thread.quote?.includes("$") && thread.quote.length <= 1000) {
					preview(select, thread.quote);
				}
				else select.textContent = thread.title;
				if (thread.subtitle) {
					const subtitle = document.createElement("small");
					subtitle.textContent = thread.subtitle;
					select.append(subtitle);
				}
				if (thread.busy) select.prepend("生成中 · ");
				select.title = thread.quote || thread.title;
				select.setAttribute("aria-current", thread.id === side.id);
				select.onclick = () => {
					menu(false);
					action("sideOpen", { id: thread.id });
					input.focus();
				};
				const remove = document.createElement("button");
				remove.append(el("deleteSession").firstElementChild.cloneNode(true));
				remove.title = "删除这条侧聊";
				remove.setAttribute("aria-label", remove.title);
				remove.onclick = () => {
					if (!remove.classList.contains("confirm")) {
						remove.className = "confirm";
						remove.textContent = "确认删除";
						remove.setAttribute("aria-label", remove.textContent);
						return;
					}
					menu(false);
					action("sideDelete", { id: thread.id });
				};
				row.append(select, remove);
				list.append(row);
			}
			list.querySelector("[aria-current=true]")?.focus();
		}
		history.onclick = () => menu(list.hidden);
		list.onkeydown = event => {
			if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
			event.preventDefault();
			const items = [...list.querySelectorAll(".row > button:first-child")];
			const index = items.indexOf(event.target.closest(".row").firstElementChild);
			const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
				(index + items.length + (event.key === "ArrowDown" ? 1 : -1)) % items.length;
			items[next]?.focus();
		};
		list.addEventListener("focusout", event => {
			if (event.relatedTarget && !list.contains(event.relatedTarget) && event.relatedTarget !== history) menu(false);
		});
		document.addEventListener("pointerdown", event => {
			if (!list.hidden && !list.contains(event.target) && !history.contains(event.target)) menu(false);
		});
		panel.onkeydown = event => {
			if (event.key !== "Escape" || event.isComposing) return;
			if (!el("citationPreview").hidden) return;
			event.stopPropagation();
			if (!list.hidden) {
				menu(false);
				history.focus();
			}
			else action("sideClose");
		};
		el("sideClose").onclick = () => action("sideClose");
		el("sideNew").onclick = () => open(side.index, side.quote);
		origin.onclick = () => origin.setAttribute("aria-expanded", origin.getAttribute("aria-expanded") !== "true");
		log.onclick = event => {
			const citation = citationAt(event.target);
			if (citation) action("sidePage", citation);
		};

		function updateInput() {
			if (!side) return;
			resizeQuestion(input);
			send.disabled = !input.value.trim() || side.busy || !options().model;
		}
		input.oninput = () => {
			updateInput();
			action("sideDraft", { text: input.value });
		};
		input.onkeydown = event => {
			if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			if (!send.disabled) input.form.requestSubmit();
		};
		const images = el("sideImages");
		const choice = el("sideImageChoice");
		function showImages(originals) {
			choice.hidden = !originals.length;
			choice.open = false;
			images.replaceChildren();
			el("sideImageCount").textContent = "";
			for (const [i, image] of originals.entries()) {
				const tile = document.createElement("div");
				tile.className = "thumbnail";
				const preview = imageButton(image);
				const toggle = document.createElement("button");
				toggle.className = "quote-image";
				toggle.textContent = "引用";
				toggle.setAttribute("aria-label", "本次引用第 " + (i + 1) + " 张图片");
				toggle.setAttribute("aria-pressed", "false");
				toggle.onclick = () => {
					const selected = toggle.getAttribute("aria-pressed") !== "true";
					toggle.setAttribute("aria-pressed", selected);
					toggle.textContent = selected ? "移除" : "引用";
					const count = images.querySelectorAll("[aria-pressed=true]").length;
					el("sideImageCount").textContent = count ? " · 已选 " + count : "";
				};
				tile.append(preview, toggle);
				images.append(tile);
			}
		}
		function submit(name, fields) {
			const imageIndices = Array.from(images.querySelectorAll(".quote-image"))
				.flatMap((button, i) => button.getAttribute("aria-pressed") === "true" ? [i] : []);
			action(name, { ...fields, ...options(), imageIndices });
			showImages(imagesAt(side.index));
		}
		input.form.onsubmit = event => {
			event.preventDefault();
			if (send.disabled) return;
			submit("sideAsk", { question: input.value.trim() });
			input.value = "";
			updateInput();
			input.focus();
		};
		stop.onclick = () => action("sideStop");
		retry.onclick = () => submit("sideRetry");

		function suggestions() {
			const row = document.createElement("div");
			row.className = "empty side-prompts";
			const labels = quote.querySelector("math") ? ["逐项解释符号", "说明推导过程"] :
				side.quote ? ["通俗解释", "结合论文举例"] : ["解释关键概念", "举个例子"];
			let previous;
			for (const label of labels) {
				const button = document.createElement("button");
				button.textContent = label;
				button.onclick = () => {
					input.value = window.ChatControls.applyStarterPrompt(input.value, label, previous);
					previous = label;
					input.oninput();
					input.focus();
				};
				row.append(button);
			}
			return row;
		}

		const transcript = window.ChatTranscript.mount({
			log, input, latest: el("sideLatest"), empty: suggestions,
			question(row, node, message) {
				if (message.imageIndices?.length) {
					const gallery = document.createElement("div");
					gallery.className = "images";
					const originals = imagesAt(side.index);
					for (const index of message.imageIndices) {
						if (!originals[index]) continue;
						const tile = document.createElement("div");
						tile.className = "thumbnail";
						tile.append(imageButton(originals[index]));
						gallery.append(tile);
					}
					node.prepend(gallery);
				}
				else if (message.reuseImages) node.append("\n已附主问题图片");
			},
			actions(index, text) {
				const tools = document.createElement("div");
				tools.className = "row answer-actions";
				tools.append(copyButton(text), noteButton(tools, index, text, fields => action("sideNote", fields)));
				return tools;
			},
			holds(node, keep) {
				const selection = window.getSelection();
				return !selection.isCollapsed && node.contains(selection.anchorNode)
					&& selection.getRangeAt(0).comparePoint(node, keep) <= 0;
			}
		});
		document.addEventListener("selectionchange", () => transcript.release());

		function render(next) {
			const changed = session !== next.active || side?.id !== next.side?.id;
			session = next.active;
			threads = next.sideThreads || [];
			side = next.side;
			entries();
			display(!!side);
			if (changed) menu(false);
			if (!side) {
				if (changed) {
					transcript.render(null, false, true);
					showImages([]);
				}
				quote.replaceChildren();
				input.value = "";
				return;
			}
			if (changed) {
				showImages(imagesAt(side.index));
				input.value = side.draft || "";
				origin.setAttribute("aria-expanded", "false");
				origin.textContent = side.quote ? "来自主回答" : "完整主回答";
				preview(quote, side.quote || answerAt(side.index) || side.title);
				input.focus({ preventScroll: true });
			}
			if (side.error && !input.value && side.draft) input.value = side.draft;
			const last = side.messages.at(-1);
			stop.hidden = !side.busy;
			send.hidden = side.busy;
			retry.hidden = side.busy || !(last?.interrupted || last?.role === "user");
			el("sideStatus").textContent = side.error || (side.busy && last?.role !== "assistant" ? "正在思考…" : "");
			updateInput();
			transcript.render(side.messages, side.busy, changed);
		}

		function delta(data) {
			if (!side?.busy || data.id !== side.id) return;
			if (el("sideStatus").textContent) el("sideStatus").textContent = "";
			transcript.delta(data.text);
		}
		return { open, resume, render, delta, updateInput, history: () => side?.messages || [] };
	}

	window.SideChat = { mount };
})();
