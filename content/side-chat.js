(() => {
	"use strict";

	const el = id => document.getElementById(id);

	function layout(panel, messages) {
		const divider = el("sideDivider");
		const expand = el("sideExpand");
		const narrow = matchMedia("(max-width: 619px)");
		let expanded = false;
		let ratio = .49;
		let position, resizeFrame;

		// Zotero changes the outer pane width before the content receives the new state.
		// Anchor a visible paragraph across both reflows, including a floating window resize.
		function remember() {
			const top = messages.getBoundingClientRect().top;
			const block = Array.from(messages.querySelectorAll(".assistant > *, .user-row"))
				.find(node => node.getBoundingClientRect().top >= top);
			position = { block, offset: block?.getBoundingClientRect().top - top, scroll: messages.scrollTop };
		}
		function restore() {
			if (!position) return;
			const { block, offset, scroll } = position;
			if (block?.isConnected) messages.scrollTop += block.getBoundingClientRect().top - messages.getBoundingClientRect().top - offset;
			else messages.scrollTop = scroll;
			cancelAnimationFrame(resizeFrame);
			const saved = position;
			resizeFrame = requestAnimationFrame(() => {
				resizeFrame = requestAnimationFrame(() => {
					if (position === saved) position = null;
				});
			});
		}
		new ResizeObserver(restore).observe(messages);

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
			position = null;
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

	function mount({ messages, post, renderAnswer, copyButton, noteButton, imageCount, citationAt, sourceList, resizeQuestion, answerAt, options }) {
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
		for (const [name, id] of [["History", "history"], ["Close", "close"], ["Send", "send"], ["Stop", "stop"]])
			el("side" + name).append(el(id).firstElementChild.cloneNode(true));
		panel.querySelector("h2").prepend(el("sideOpenIcon").content.cloneNode(true));

		let session, side, frame;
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
			renderAnswer(node, text);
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
		document.addEventListener("pointerdown", event => {
			if (!list.hidden && !list.contains(event.target) && !history.contains(event.target)) menu(false);
		});
		panel.onkeydown = event => {
			if (event.key !== "Escape" || event.isComposing) return;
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
			resizeQuestion(input);
			send.disabled = !input.value.trim() || side.busy || !options().model;
		}
		input.oninput = () => {
			updateInput();
			action("sideDraft", { text: input.value });
		};
		new ResizeObserver(() => {
			if (side) resizeQuestion(input);
		}).observe(panel);
		input.onkeydown = event => {
			if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			if (!send.disabled) input.form.requestSubmit();
		};
		const images = el("sideImages");
		function submit(name, fields) {
			action(name, { ...fields, ...options(), reuseImages: images.checked });
			images.checked = false;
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
			row.className = "side-prompts";
			const labels = quote.querySelector("math") ? ["逐项解释符号", "说明推导过程"] :
				side.quote ? ["通俗解释", "结合论文举例"] : ["解释关键概念", "举个例子"];
			for (const label of labels) {
				const button = document.createElement("button");
				button.textContent = label;
				button.onclick = () => {
					if (input.value) input.value += "\n";
					input.value += label;
					input.oninput();
					input.focus();
				};
				row.append(button);
			}
			return row;
		}

		const pinned = () => log.scrollHeight - log.scrollTop - log.clientHeight < 45;
		function transcript(changed) {
			const follow = changed || pinned();
			log.replaceChildren();
			if (!side.messages.length) log.append(suggestions());
			for (const [index, message] of side.messages.entries()) {
				const node = document.createElement("div");
				node.className = message.role;
				node.dataset.index = index;
				if (message.role === "user") {
					const row = document.createElement("div");
					row.className = "row user-row";
					node.textContent = message.text + (message.reuseImages ? "\n已附主问题图片" : "");
					row.append(node);
					log.append(row);
					continue;
				}
				renderAnswer(node, message.text, message.sources);
				log.append(node);
				if (side.busy && message === side.messages.at(-1)) continue;
				const tools = document.createElement("div");
				tools.className = "row answer-actions";
				tools.append(copyButton(message.text), noteButton(tools, index, message.text, fields => action("sideNote", fields)));
				if (message.interrupted) tools.append("已停止生成");
				log.append(tools);
				sourceList(message, index, log);
			}
			if (follow) log.scrollTop = log.scrollHeight;
		}

		function render(next) {
			cancelAnimationFrame(frame);
			frame = null;
			const changed = session !== next.active || side?.id !== next.side?.id;
			session = next.active;
			threads = next.sideThreads || [];
			side = next.side;
			entries();
			display(!!side);
			if (changed) menu(false);
			if (!side) {
				log.replaceChildren();
				quote.replaceChildren();
				input.value = "";
				return;
			}
			if (changed) {
				images.checked = false;
				const count = imageCount(side.index);
				el("sideImageChoice").hidden = !count;
				el("sideImageCount").textContent = count + " 张";
				input.value = side.draft || "";
				origin.setAttribute("aria-expanded", "false");
				origin.textContent = side.quote ? "来自主回答" : "完整主回答";
				preview(quote, side.quote || answerAt(side.index) || side.title);
				input.focus({ preventScroll: true });
			}
			const last = side.messages.at(-1);
			stop.hidden = !side.busy;
			send.hidden = side.busy;
			retry.hidden = side.busy || !(last?.interrupted || last?.role === "user");
			el("sideStatus").textContent = side.error || (side.busy && last?.role !== "assistant" ? "正在思考…" : "");
			updateInput();
			transcript(changed);
		}

		function delta(data) {
			if (!side?.busy || data.id !== side.id) return;
			const last = side.messages.at(-1);
			if (last?.role !== "assistant") return;
			last.text += data.text;
			if (!frame) frame = requestAnimationFrame(() => {
				frame = null;
				const follow = pinned();
				renderAnswer(log.lastElementChild, last.text.replace(/⟦[^⟧\n]{0,500}$/, ""));
				if (follow) log.scrollTop = log.scrollHeight;
			});
		}
		return { open, resume, render, delta };
	}

	window.SideChat = { mount };
})();
