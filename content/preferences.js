/* exported CitationGraphPrefs */
/* global Zotero */
var CitationGraphPrefs = {
	init() {
		const key = "citationgraph.readingRules";
		const rules = window.CGReading;
		const get = id => document.getElementById("cg-" + id);
		const list = get("rules"), feedback = get("feedback"), json = get("json");
		const actions = get("actions"), transfer = get("transfer");
		actions.replaceChildren();
		transfer.replaceChildren();
		let config;

		function element(parent, tag, text = "") {
			const node = document.createElementNS("http://www.w3.org/1999/xhtml", tag);
			node.textContent = text;
			parent.append(node);
			return node;
		}

		function button(parent, label, action, disabled = false) {
			const node = element(parent, "button", label);
			node.type = "button";
			node.disabled = disabled;
			node.onclick = () => {
				try {
					action();
				}
				catch (error) {
					feedback.textContent = "操作失败，请检查配置。" + error.message;
				}
			};
		}

		function dirty() {
			feedback.textContent = "修改尚未保存。";
		}

		function checkbox(parent, label, item, key) {
			const wrapper = element(parent, "label");
			const input = element(wrapper, "input");
			input.type = "checkbox";
			input.checked = !!item[key];
			input.onchange = () => {
				item[key] = input.checked;
				dirty();
			};
			wrapper.append(" " + label);
			return input;
		}

		function control(parent, label, item, key, options) {
			const wrapper = element(parent, "label", label + " ");
			const input = element(wrapper, options ? "select" : "input");
			if (options) {
				for (const [value, name] of Object.entries(options)) {
					element(input, "option", name).value = value;
				}
			}
			else {
				input.type = key === "color" ? "color" : "text";
				input.size = key === "icon" ? 4 : 12;
			}
			input.value = item[key] || "";
			input[options ? "onchange" : "oninput"] = () => {
				item[key] = input.value;
				dirty();
			};
			return input;
		}

		function row(parent) {
			const line = element(parent, "div");
			line.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:6px 0";
			return line;
		}

		function condition(parent, state, c, index) {
			const line = row(parent);
			const source = control(line, "依据", c, "source", {
				tag: "标签", collection: "分类名称", field: "条目字段", lastPage: "附件阅读进度"
			});
			source.addEventListener("change", () => {
				if (c.source === "lastPage") c.operator = "exists";
				render();
			});
			if (c.source === "field") control(line, "字段名", c, "field").placeholder = "如 title、extra";
			const ops = { exists: "存在", missing: "不存在" };
			control(line, "判断", c, "operator", c.source === "lastPage" ? ops :
				{ equals: "等于", contains: "包含", ...ops }).addEventListener("change", render);
			if (["equals", "contains"].includes(c.operator)) control(line, "值", c, "value");
			button(line, "删除条件", () => {
				state.conditions.splice(index, 1);
				refresh();
			});
		}

		function refresh() {
			render();
			dirty();
		}

		function render() {
			list.replaceChildren();
			checkbox(row(list), "允许一篇文献同时匹配多个状态", config, "multiple").addEventListener("change", render);
			const { states } = config;
			states.forEach((state, i) => {
				const box = element(list, "fieldset");
				element(box, "legend", "优先级 " + (i + 1));
				const line = row(box);
				control(line, "名称", state, "name");
				const move = delta => {
					states.splice(i, 1);
					states.splice(i + delta, 0, state);
					refresh();
				};
				button(line, "上移", () => move(-1), i === 0);
				button(line, "下移", () => move(1), i === states.length - 1);
				const fallback = config.fallback === state.id;
				button(line, fallback ? "默认状态" : "设为默认", () => {
					config.fallback = state.id;
					refresh();
				}, fallback);
				button(line, "删除状态", () => {
					states.splice(i, 1);
					refresh();
				}, fallback);
				const style = row(box);
				control(style, "颜色", state, "color");
				control(style, "图标", state, "icon").placeholder = "如 ✓";
				control(style, "节点显示", state, "display", {ring: "外圈", fill: "填充", none: "不标记"});
				if (config.multiple) {
					checkbox(row(box), "仅在单独匹配时计入此状态的筛选和统计", state, "soloFilter");
				}
				const match = row(box);
				control(match, "匹配", state, "match", {all: "全部条件", any: "任一条件"});
				button(match, "添加条件", () => {
					state.conditions.push({ source: "tag", operator: "equals", field: "", value: "" });
					refresh();
				});
				state.conditions.forEach((c, index) => condition(box, state, c, index));
			});
		}

		function parse(text) {
			const parsed = JSON.parse(text);
			rules.validate(parsed);
			return parsed;
		}

		button(actions, "新增状态", () => {
			config.states.push({
				id: window.crypto.randomUUID(), name: "新状态", color: "#4785bf", icon: "",
				display: "ring", match: "all", conditions: []
			});
			refresh();
		});
		button(actions, "保存阅读设置", () => {
			rules.validate(config);
			Zotero.Prefs.set(key, JSON.stringify(config));
			feedback.textContent = "已保存。重新打开图谱后查看效果。";
		});
		button(actions, "恢复初始配置", () => {
			config = rules.defaults();
			refresh();
		});
		button(transfer, "预览导入", () => {
			config = parse(json.value);
			refresh();
		});
		button(transfer, "导出当前配置", () => {
			rules.validate(config);
			json.value = JSON.stringify(config, null, 2);
			json.select();
		});
		const saved = Zotero.Prefs.get(key);
		try {
			config = saved ? parse(saved) : rules.defaults();
		}
		catch (error) {
			json.value = saved;
			config = rules.defaults();
			feedback.textContent = "原配置无法加载，已在导入框保留原文。" + error.message;
		}
		render();
	}
};
