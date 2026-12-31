(() => {
	"use strict";
	const { renderAnswer } = window.ChatRenderer;

	// A fresh host snapshot contains cloned objects. Compare only the fields
	// displayed in each row, keeping large image data out of serialized keys.
	function sameQuestion(a, b) {
		return a.text === b.text && a.reuseImages === b.reuseImages && String(a.imageIndices) === String(b.imageIndices)
			&& JSON.stringify(a.context?.quotes) === JSON.stringify(b.context?.quotes)
			&& a.context?.options?.range === b.context?.options?.range
			&& a.images?.length === b.images?.length && !a.images?.some((image, i) => {
				const next = b.images[i];
				return image.url !== next.url || image.page !== next.page || String(image.rect) !== String(next.rect);
			});
	}

	function sourceList(message, index, container, expanded) {
		const { sources = [], warnings = [] } = message;
		if (!sources.length && !warnings.length) return;
		const details = document.createElement("details");
		details.className = "sources";
		if (expanded) details.open = true;
		details.dataset.index = index;
		const summary = document.createElement("summary");
		summary.textContent = "来源 " + sources.length + (warnings.length ? " · 核对 " + warnings.length : "");
		if (warnings.length) summary.title = warnings.length + " 条核对提示";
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
			if (source.annotationPages?.length) coverage.textContent += " · 批注页码 " + source.annotationPages.join("、");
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

	function mount({ log, latest, input, question, actions, empty, holds }) {
		const scroll = window.ChatScroll.mount(log, latest);
		const rows = [];
		let stream, frame, deferred;
		latest.onclick = () => {
			scroll.update(true);
			input.focus({ preventScroll: true });
		};

		function following() {
			const selection = window.getSelection();
			return scroll.atBottom() && !log.inert && (selection.isCollapsed || !log.contains(selection.anchorNode));
		}

		function paint(row) {
			const { text, sources } = row.message;
			// Don't expose a partial verbatim citation as the answer streams.
			const visible = row.complete ? text : text.replace(/(\[(?:S\d{1,4}\s+)?p\.\s*\d{1,6}\])⟦[^⟧\n]{0,500}$/i, "$1");
			if (renderAnswer(row.node, visible, sources, holds)) row.rendered = text;
			else deferred = row;
		}

		function release() {
			if (!deferred) return;
			const follow = following();
			const row = deferred;
			deferred = null;
			paint(row);
			scroll.update(follow);
		}

		function updateAnswer(row, index, message, complete) {
			const evidence = JSON.stringify([message.sources, message.warnings]);
			const changed = row.complete !== complete || row.rendered !== message.text || row.evidence !== evidence;
			const toolsChanged = row.complete !== complete || row.message?.text !== message.text;
			const interrupted = row.message?.interrupted !== message.interrupted;
			row.message = message;
			row.complete = complete;
			if (changed) paint(row);
			const turn = row.turn;
			if (toolsChanged) {
				turn.querySelector(".answer-actions")?.remove();
				if (complete) row.node.after(actions(index, message.text));
			}
			if (row.evidence !== evidence || toolsChanged) {
				const previous = turn.querySelector(".sources");
				const expanded = previous?.open;
				previous?.remove();
				if (complete) sourceList(message, index, turn, expanded);
			}
			if (interrupted || toolsChanged) {
				turn.querySelector(".byline")?.remove();
				if (complete && message.interrupted) {
					const label = document.createElement("div");
					label.className = "byline";
					label.textContent = "生成已中断，以上为已收到的内容";
					turn.append(label);
				}
			}
			row.evidence = evidence;
		}

		function updateRow(message, index, complete) {
			let row = rows[index];
			if (row && (row.message.role !== message.role ||
				(message.role === "user" && !sameQuestion(row.message, message)))) {
				row.turn.remove();
				row = null;
			}
			if (!row) {
				const node = document.createElement("div");
				node.className = message.role;
				node.dataset.index = index;
				const turn = document.createElement("div");
				turn.className = "turn";
				if (message.role === "user") {
					node.textContent = message.text;
					turn.classList.add("row", "user-row");
					question(turn, node, message, index);
				}
				turn.append(node);
				log.insertBefore(turn, log.children[index] || null);
				row = rows[index] = { turn, node, message };
			}
			if (message.role === "assistant") updateAnswer(row, index, message, complete);
			return row;
		}

		function render(messages, busy, changed, mode = "") {
			cancelAnimationFrame(frame);
			frame = stream = deferred = null;
			const follow = changed || following();
			if (changed) {
				log.replaceChildren();
				rows.length = 0;
			}
			if (log.firstElementChild?.classList.contains("empty")) {
				if (!messages?.length && !busy && log.firstElementChild.dataset.mode === mode) return;
				log.firstElementChild.remove();
			}
			const pending = busy && messages.at(-1)?.role !== "assistant";
			const count = (messages?.length || 0) + (pending ? 1 : 0);
			while (rows.length > count) rows.pop().turn.remove();
			for (let i = 0; i < count; i++) {
				const message = messages[i] || { role: "assistant", text: "" };
				const complete = !busy || i < count - 1;
				const row = updateRow(message, i, complete);
				if (!complete) stream = row;
			}
			if (messages && !count) {
				const starters = empty();
				starters.dataset.mode = mode;
				log.append(starters);
			}
			scroll.update(follow && !!count);
		}

		function delta(text) {
			if (!stream) return;
			stream.message.text += text;
			if (!frame) frame = requestAnimationFrame(() => {
				frame = null;
				const follow = following();
				paint(stream);
				scroll.update(follow);
			});
		}
		return { render, delta, release };
	}

	window.ChatTranscript = { mount };
})();
