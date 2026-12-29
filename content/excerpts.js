/* Native annotations remain in Zotero. Both paper details and the collection view
 * use the same IDs to jump back to the original PDF. */
window.Excerpts = (() => {
	"use strict";

	const types = { highlight: "高亮", underline: "下划线", note: "批注", image: "区域", ink: "手绘", text: "文本" };
	const colors = {
		"#ffd400": "黄色", "#ff6666": "红色", "#5fb236": "绿色", "#2ea8e5": "蓝色",
		"#a28ae5": "紫色", "#e56eee": "洋红色", "#f19837": "橙色", "#aaaaaa": "灰色"
	};
	const typeName = type => types[type] || type;
	const colorName = color => colors[color] || color;

	function add(parent, tag, text, className) {
		const el = document.createElement(tag);
		el.textContent = text;
		if (className) el.className = className;
		parent.append(el);
		return el;
	}

	async function read(host, id) {
		const [rows, meanings] = await Promise.all([
			id === undefined ? host.getAnnotations() : host.getAnnotations(String(id)), host.getAnnotationColors()
		]);
		return { rows: JSON.parse(rows), meanings: JSON.parse(meanings) };
	}

	function entry(parent, row, meanings, host) {
		const button = add(parent, "button", "", "excerpt");
		button.dataset.annotation = row.id;
		button.title = "在 PDF 中查看标注";
		button.style.borderInlineStartColor = row.color;
		const meta = add(button, "span", "", "excerpt-meta");
		add(meta, "span", [row.pageLabel && "第 " + row.pageLabel + " 页", typeName(row.type), meanings[row.color]].filter(Boolean).join(" · "));
		for (const tag of row.tags) add(meta, "span", tag, "excerpt-tag");
		if (row.text) add(button, "span", row.text);
		if (row.comment) add(button, "span", row.comment, "excerpt-comment");
		button.onclick = async () => {
			button.disabled = true;
			try {
				if (!await host.openAnnotation(row.id)) throw Error("Annotation unavailable");
			}
			catch (error) {
				host.log(String(error));
				if (!button.querySelector("[role=alert]")) add(button, "span", "无法打开标注，请刷新后重试").setAttribute("role", "alert");
			}
			finally { button.disabled = false; }
		};
	}

	async function paper(body, id, host) {
		if (!host.getAnnotations) return;
		try {
			const { rows, meanings } = await read(host, id);
			if (!body.isConnected || !rows.length) return;
			const section = document.createElement("details");
			section.className = "paper-excerpts";
			add(section, "summary", "高亮摘录（" + rows.length + "）");
			section.ontoggle = () => {
				if (!section.open) return;
				section.ontoggle = null;
				for (const row of rows) entry(section, row, meanings, host);
			};
			body.querySelector(".abstract, #preview-abstract")?.after(section);
			if (!section.parentElement) body.append(section);
		}
		catch (error) { host.log(String(error)); }
	}

	function mount(root, search, host) {
		root.innerHTML = `
			<div class="excerpt-controls">
				<select id="excerpt-color" aria-label="标注颜色"></select>
				<select id="excerpt-type" aria-label="标注类型"></select>
				<select id="excerpt-tag" aria-label="标注标签"></select>
				<button class="btn" id="excerpt-colors" aria-expanded="false" aria-controls="excerpt-settings">颜色含义</button>
			</div>
			<form id="excerpt-settings" hidden>
				<div></div>
				<button class="btn" type="submit">保存</button>
				<span role="alert"></span>
			</form>
			<div id="excerpt-count" role="status"></div>
			<div id="excerpt-list"></div>`;
		const color = root.querySelector("#excerpt-color"), type = root.querySelector("#excerpt-type"), tag = root.querySelector("#excerpt-tag");
		const settings = root.querySelector("form"), toggle = root.querySelector("#excerpt-colors");
		const count = root.querySelector("#excerpt-count"), list = root.querySelector("#excerpt-list");
		let rows, meanings, papers, revision = 0;
		function render() {
			if (!rows || root.hidden) return;
			const query = search.value.trim().toLowerCase();
			const groups = new Map();
			let total = 0;
			for (const row of rows) {
				const p = papers.get(row.paperID);
				if (!p || (color.value && row.color !== color.value) || (type.value && row.type !== type.value)
					|| (tag.value && !row.tags.includes(tag.value))) continue;
				if (query && ![p.title, row.text, row.comment, ...row.tags].join("\n").toLowerCase().includes(query)) continue;
				if (!groups.has(p)) groups.set(p, []);
				groups.get(p).push(row);
				total++;
			}
			count.textContent = total ? `${groups.size} 篇文献 · ${total} 条摘录` : rows.length ? "没有匹配的摘录，请调整筛选条件。" : "当前分类暂无 PDF 标注。";
			list.replaceChildren();
			list.scrollTop = 0;
			for (const [p, group] of groups) {
				const section = add(list, "section", "");
				add(section, "h2", p.title);
				for (const row of group) entry(section, row, meanings, host);
			}
		}
		function options(select, title, values, label) {
			const previous = select.value;
			select.replaceChildren(new Option(title, ""));
			for (const value of new Set(values.filter(Boolean))) select.add(new Option(label(value), value));
			if (values.includes(previous)) select.value = previous;
		}
		function setColors() {
			options(color, "全部颜色", rows.map(r => r.color), c => [colorName(c), meanings[c]].filter(Boolean).join(" · "));
		}
		function configure(open) {
			toggle.setAttribute("aria-expanded", open);
			settings.hidden = !open;
			if (!open) return;
			const fields = settings.querySelector("div");
			fields.replaceChildren();
			settings.querySelector("[role=alert]").textContent = "";
			for (const option of color.options) {
				const c = option.value;
				if (!c) continue;
				const label = add(fields, "label", colorName(c));
				label.style.borderInlineStartColor = c;
				const input = add(label, "input", "");
				input.value = meanings[c] || "";
				input.maxLength = 50;
				input.dataset.color = c;
			}
		}
		toggle.onclick = () => configure(settings.hidden);
		settings.onsubmit = async e => {
			e.preventDefault();
			const next = { ...meanings };
			for (const input of settings.querySelectorAll("input")) {
				if (input.value.trim()) next[input.dataset.color] = input.value.trim();
				else delete next[input.dataset.color];
			}
			settings.inert = toggle.disabled = true;
			try {
				if (!await host.saveAnnotationColors(JSON.stringify(next))) throw Error("Save failed");
				meanings = next;
				configure(false);
				if (rows) {
					setColors();
					render();
				}
			}
			catch (error) {
				host.log(String(error));
				settings.querySelector("[role=alert]").textContent = "保存失败，请重试";
			}
			finally { settings.inert = toggle.disabled = false; }
		};
		for (const select of [color, type, tag]) select.onchange = render;
		search.oninput = render;
		return {
			filter(matches) {
				papers = new Map(matches.map(p => [String(p.id), p]));
				render();
			},
			reset() {
				search.value = color.value = type.value = tag.value = "";
				render();
			},
			async load(matches) {
				const request = ++revision;
				rows = null;
				this.filter(matches);
				list.replaceChildren();
				configure(false);
				count.textContent = "正在读取 PDF 标注…";
				root.querySelector(".excerpt-controls").hidden = true;
				try {
					const data = await read(host);
					if (request !== revision) return;
					({ rows, meanings } = data);
					setColors();
					options(type, "全部类型", rows.map(r => r.type), typeName);
					options(tag, "全部标签", rows.flatMap(r => r.tags), value => value);
					root.querySelector(".excerpt-controls").hidden = !rows.length;
					toggle.disabled = !rows.some(r => r.color);
					render();
				}
				catch (error) {
					if (request !== revision) return;
					host.log(String(error));
					count.textContent = "无法读取 PDF 标注，请刷新后重试。";
				}
			}
		};
	}

	return { paper, mount };
})();
