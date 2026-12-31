(() => {
	"use strict";

	const prompts = [
		["比较论文", "逐篇比较研究问题、核心假设、方法、实验条件和局限，列成表格。为每项结论标明论文与页码，指出不可直接比较的指标。"],
		["摘要初筛", "仅依据各篇摘要，对比研究问题、方法和证据，指出摘要未说明的内容与需要精读的论文。"],
		["论文精读", "逐篇精读全文，沿用作者记号，核对方法、假设、数据集、基线、指标、消融结果和局限。区分作者结论与独立判断，注明原文依据。"],
		["阅读笔记", "整理一份阅读笔记，涵盖研究问题、相关工作、贡献、方法、理论、实验与局限。沿用原文记号，标注出处，并将作者结论和独立评价分开。"],
		["解释公式", "沿用原文记号，解释各符号和假设，逐步说明公式的推导及用途。"],
		["分析实验", "按数据集、基线、指标与消融实验梳理证据，指出结果支持的结论及局限。"],
		["梳理批注", "按主题整理我的批注，区分论文原文、个人评论和待核实的问题。"],
		["MinerU", "本次使用本地 MinerU 解析缓存"]
	].map(([name, prompt]) => ({ name, prompt, builtin: true }));

	// Older profiles store only custom commands. An empty saved list can now be intentional.
	function templates(saved = []) {
		if (!Array.isArray(saved)) return saved.commands || prompts;
		return [...prompts.filter(p => !saved.some(c => c.name === p.name)), ...saved];
	}

	function node(tag, props, ...children) {
		const el = Object.assign(document.createElement(tag), props);
		el.append(...children);
		return el;
	}

	function button(text, onclick, title = text) {
		const el = node("button", { type: "button", title, onclick }, text);
		el.setAttribute("aria-label", title);
		return el;
	}

	function field(id, placeholder, type = "text") {
		const el = node("input", { id, type, placeholder, autocomplete: "off" });
		el.setAttribute("aria-label", placeholder);
		return el;
	}

	function init({ post, updateQuestion }) {
		const question = document.getElementById("question");
		const chips = node("div", { id: "sourceChips" });
		const plus = button("+", () => panel.hidden || token ? open("文献") : dismiss(), "添加文献");
		plus.id = "research";
		plus.disabled = true;
		plus.setAttribute("aria-controls", "researchPanel");
		plus.setAttribute("aria-expanded", "false");
		document.getElementById("capture").before(plus);
		question.title += "，@ 添加文献，/ 使用指令";
		document.getElementById("attachments").before(chips);

		const panel = node("section", { id: "researchPanel", className: "popover", hidden: true });
		const content = node("div", { id: "researchContent" });
		const results = node("div", { id: "sourceResults" });
		const search = field("sourceSearch", "搜索文献", "search");
		panel.append(content);
		question.form.after(panel);
		let state;
		let commands;
		let revision = 0;
		let token;
		let tab;
		let pending;
		let index = 0;

		function dismiss(focus = false) {
			clearTimeout(pending);
			panel.hidden = true;
			plus.setAttribute("aria-expanded", "false");
			token = null;
			if (focus) question.focus();
		}

		function consume(text = "") {
			if (token) {
				question.setRangeText(text, token.start, token.end, "end");
				updateQuestion();
			}
			dismiss(true);
		}

		function add(payload) {
			consume();
			post("add", payload);
		}

		function searchPapers() {
			clearTimeout(pending);
			const query = search.value.trim();
			results.replaceChildren("搜索中…");
			index = 0;
			pending = setTimeout(() => post("search", { query }), 140);
		}

		search.oninput = searchPapers;
		window.addEventListener("message", ({ data }) => {
			if (data?.type !== "results" || panel.hidden || tab !== "文献" || data.query !== search.value.trim()) return;
			results.replaceChildren(...data.items.map(({ id, title, year }) => {
				const item = button(year ? title + " · " + year : title, () => add({ ids: [id] }));
				item.className = "research-item";
				return item;
			}));
			if (!data.items.length) results.textContent = "未找到匹配的文献";
			highlight(0);
		});

		function papers(query) {
			search.value = query;
			content.replaceChildren(results);
			if (!token) {
				content.prepend(search);
				const groups = node("div", { className: "row research-groups" });
				groups.append(button("加入关联文献", () => add({ related: true })));
				if (state.collections?.length) {
					const collections = node("select", {}, new Option("按分类加入", ""),
						...state.collections.map(({ id, title }) => new Option(title, id)));
					collections.setAttribute("aria-label", "按分类加入");
					collections.onchange = () => {
						if (collections.value) add({ collection: Number(collections.value) });
					};
					groups.append(collections);
				}
				content.insertBefore(groups, results);
				search.focus();
			}
			searchPapers();
		}

		function drawChips() {
			chips.replaceChildren();
			const addChip = (text, label, handler) => {
				const chip = button("", handler, label);
				chip.append(node("span", {}, text));
				chip.disabled = state.busy;
				chips.append(chip);
			};
			const sources = state.sources || [];
			for (const { key, title, missingPDF } of sources) {
				const remove = button("×", () => post("remove", { key }), "移除 " + title);
				const locate = button("", () => post("openSource", { key, session: state.active }), (missingPDF ? "定位条目 " : "打开原文 ") + title);
				locate.append(node("span", {}, title));
				if (missingPDF) locate.append(node("small", {}, "无本地 PDF"));
				remove.disabled = state.busy;
				const group = node("div", { className: "source-chip" }, remove, locate);
				group.onkeydown = event => {
					if (event.key !== "Delete" && event.key !== "Backspace") return;
					event.preventDefault();
					remove.click();
					question.focus();
				};
				chips.append(group);
			}
			if (sources.length > 1) addChip("清空", "移除全部附加文献", () => post("remove", { key: "*" }));
		}

		function resume() {
			open("指令", token);
			question.focus();
		}

		function persist(next, reset = false) {
			commands = next;
			post("commands", { commands, revision, reset });
			revision++;
			resume();
		}

		function resetCommands() {
			const custom = commands.filter(c => !c.builtin);
			const conflict = custom.find(c => prompts.some(p => p.name === c.name));
			const message = state.commands?.invalid ? "覆盖无法读取的指令配置并恢复默认值？"
				: conflict ? "请先重命名与默认指令同名的自定义指令「" + conflict.name + "」。"
				: "恢复所有预置指令并覆盖对它们的修改？自定义指令将保留。";
			const controls = node("div", { className: "row" }, button("取消", resume));
			if (!conflict) controls.append(button("确认恢复", () => persist([...prompts, ...custom], true)));
			content.replaceChildren(node("div", {}, message), controls);
			controls.firstChild.focus();
		}

		function editCommand(position) {
			const name = field("commandName", "指令名称");
			const prompt = node("textarea", { id: "commandPrompt", rows: 4, placeholder: "输入提示词" });
			prompt.setAttribute("aria-label", "提示词");
			name.value = commands[position]?.name || "";
			prompt.value = commands[position]?.prompt || "";
			const save = button("保存", () => {
				const next = commands.slice();
				next[position] = { ...commands[position], name: name.value.trim(), prompt: prompt.value.trim() };
				persist(next);
			});
			const validate = () => {
				save.disabled = !name.value.trim() || !prompt.value.trim()
					|| commands.some((entry, i) => i !== position && entry.name === name.value.trim());
			};
			name.oninput = prompt.oninput = validate;
			validate();
			const controls = node("div", { className: "row" }, save, button("取消", resume));
			if (commands[position]) controls.append(button("删除", () => persist(commands.filter((_, i) => i !== position))));
			panel.classList.remove("suggestions");
			content.replaceChildren(name, prompt, controls);
			name.focus();
		}

		function shortcuts(query) {
			content.replaceChildren();
			for (const [i, { name, prompt }] of commands.entries()) {
				if (!name.toLowerCase().includes(query.toLowerCase())) continue;
				const use = button(name, () => consume(prompt));
				use.title = prompt;
				use.className = "research-item";
				const row = node("div", { className: "row" }, use);
				if (!state.commands?.invalid) row.append(button("编辑", () => editCommand(i), "编辑 " + name));
				content.append(row);
			}
			if (!content.childElementCount) content.append("没有匹配的指令");
			const controls = node("div", { className: "row" });
			if (state.commands?.invalid) content.prepend(node("small", {}, "无法读取指令配置，暂时使用默认值。"));
			else controls.append(button("＋ 自定义指令", () => editCommand(commands.length)));
			controls.append(button("恢复默认值", resetCommands));
			content.append(controls);
			highlight(0);
		}

		function open(name, inline = null) {
			clearTimeout(pending);
			tab = name;
			panel.classList.toggle("suggestions", tab === "指令");
			token = inline;
			panel.hidden = false;
			plus.setAttribute("aria-expanded", String(!token));
			panel.setAttribute("aria-label", name === "指令" ? "指令建议" : "添加文献");
			if (tab === "指令") shortcuts(token.query);
			else papers(token?.query || "");
			panel.scrollTop = 0;
		}

		function highlight(next) {
			const items = content.querySelectorAll(".research-item");
			if (!items.length) return;
			index = (next + items.length) % items.length;
			for (const [i, item] of items.entries()) item.classList.toggle("highlight", i === index);
			items[index].scrollIntoView({ block: "nearest" });
		}

		function suggest() {
			if (!state || state.busy) return;
			const end = question.selectionStart;
			const prefix = question.value.slice(0, end);
			const match = /(?:^|\s)(\/)([^@/\\\s]*)$/.exec(prefix) || /(?:^|[^a-z0-9._+-])(@)([^@/\r\n]*)$/i.exec(prefix);
			if (!match || end !== question.selectionEnd) {
				if (token) dismiss();
				return;
			}
			open(match[1] === "@" ? "文献" : "指令", { start: end - match[2].length - 1, end, query: match[2] });
		}
		question.addEventListener("input", event => {
			if (!event.isComposing) suggest();
		});
		question.addEventListener("compositionend", suggest);
		question.addEventListener("keydown", event => {
			if (event.isComposing || state?.busy || !panel.hidden || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
			if (event.key === "Backspace" && !question.selectionStart && !question.selectionEnd && state?.sources?.length) {
				event.preventDefault();
				post("remove", { key: state.sources.at(-1).key });
			}
		});
		document.addEventListener("keydown", event => {
			if (panel.hidden || event.isComposing || event.keyCode === 229) return;
			if (event.key === "Escape") {
				event.preventDefault();
				dismiss(true);
				return;
			}
			if (event.target !== search && !(token && event.target === question)) return;
			if (event.key === "ArrowUp" || event.key === "ArrowDown") {
				event.preventDefault();
				highlight(index + (event.key === "ArrowDown" ? 1 : -1));
			}
			else if (event.key === "Enter" && !event.shiftKey) {
				event.preventDefault();
				content.querySelector(".highlight")?.click();
			}
			else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) && token) dismiss();
		}, true);
		function outside(event) {
			if (panel.hidden || panel.contains(event.target) || plus.contains(event.target)) return;
			if (event.type === "focusin" && token && event.target === question) return;
			dismiss();
		}
		document.addEventListener("pointerdown", outside);
		document.addEventListener("focusin", outside);

		function render(next) {
			const changed = state?.active !== next.active;
			const updated = !panel.hidden && tab === "指令" && (
				!!next.commands?.invalid !== !!state?.commands?.invalid || JSON.stringify(templates(next.commands)) !== JSON.stringify(commands)
			);
			state = next;
			plus.disabled = state.busy;
			commands = templates(state.commands);
			revision = state.commands?.revision || 0;
			if (changed || state.busy) dismiss();
			else if (updated) {
				const prompt = content.querySelector("#commandPrompt");
				if (prompt) {
					content.replaceChildren(node("small", { role: "status" }, "其他窗口已更新指令。请复制未保存的内容后重新编辑。"),
						content.querySelector("#commandName"), prompt, button("返回", resume));
				}
				else shortcuts(token.query);
			}
			drawChips();
		}
		return { render };
	}
	window.Research = { init };
})();
