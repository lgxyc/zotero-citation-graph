/* Citation Graph — the page that runs inside the iframe (tab or item pane).
 *
 * Three modes, chosen by the URL hash:
 *   #full  the graph of a collection / library / selection, with force and timeline layouts
 *   #preview  floating item-pane preview
 *   #ego   the selected paper with directly related papers (item pane)
 *
 * The plugin talks to the page through postMessage (see the end of this file); the
 * development harness injects a `host` object directly. Graph data is JSON.
 */

/* global DiscoveryDialog, d3, PaperFilters, Excerpts, compactText, venueInfo, paperLabel, paperPrefix, viewLinks, relationTo, neighbors, sharedAuthors, linkGeometry */

(function () {
	"use strict";

	const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
	const slider = (id, label, min, max, step, value) => `
		<div class="slider">
			<label for="${id}">${label}</label>
			<output for="${id}"></output>
			<input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}">
		</div>`;
	const groupColor = (graph, name) => (graph.groups.find(g => g.name === name) || { color: "#888" }).color;
	const visibleReadings = n => (n.reading?.matches || (n.reading ? [n.reading] : [])).filter(r => r.display !== "none");
	const paperAbstracts = n => {
		const section = (title, body) => body ? `<details open><summary>${title}</summary>${body}</details>` : "";
		const original = n.abstract?.trim();
		const note = esc(n.noteSummary);
		return section("原文摘要", esc(original || n.pdfAbstract)) + section("笔记摘要", note && n.summarySource
			? `<div data-note-summary tabindex="0" aria-keyshortcuts="Enter" title="双击或按 Enter 编辑笔记摘要">${note}</div>` : note);
	};
	const readingTitle = n => [n.title, ...visibleReadings(n).map(r => r.name)].join(" · ");
	function relationSections(related, renderList, action = "") {
		const groups = [["earlier", "参考文献"], ["later", "引用本文"], ["unknown", "其他"]];
		if (action && !related.length) return `<header><p class="rel-empty">暂无关联文献</p>${action}</header>`;
		let first = true;
		return groups.map(([key, title]) => {
			const rows = related.filter(item => item.relation === key);
			if (!rows.length && (action || key === "unknown")) return "";
			const list = rows.length ? renderList(rows) : '<p class="rel-empty">暂无</p>';
			const heading = `<h3>${title}</h3>`;
			const header = first && action ? `<header>${heading}${action}</header>` : heading;
			first = false;
			return `<section data-relation="${key}">${header}${list}</section>`;
		}).join("");
	}

	const withIcon = (n, label) => [...visibleReadings(n).map(r => r.icon).filter(Boolean), label].join(" ");
	function mapLabel(n) {
		const title = compactText(n.shortTitle?.trim() || "", 15);
		const number = paperPrefix(n.title)?.[1];
		const first = compactText(n.first_author || "", 14);
		const author = first && n.authors.length > 1 ? first + "等" : first;
		const name = [title, author, !title && number].filter(Boolean).join(" · ");
		const meta = [compactText(n.venueInfo.label, 16), n.year, title && number].filter(Boolean).join(" · ");
		return [withIcon(n, name || meta || "未命名"), name && meta];
	}
	const actionIcon = path => `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
	const paperActions = `
		<button class="btn paper-action" data-open-pdf title="打开 PDF" aria-label="打开 PDF">${actionIcon("M5 3h9l5 5v13H5z M14 3v5h5 M9 12h6 M9 16h4")}<span aria-live="polite">PDF</span></button>
		<button class="btn paper-action" data-select title="在 Zotero 中定位" aria-label="在 Zotero 中定位">${actionIcon("M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M12 2v4 M12 18v4 M2 12h4 M18 12h4 M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0")}定位</button>`;
	const paperTags = n => {
		const tags = [...new Set(n.tags || [])].filter(Boolean);
		return tags.length ? `<ul class="paper-tags" aria-label="标签">${tags.map(tag => `<li>${esc(tag)}</li>`).join("")}</ul>` : "";
	};
	const readingMarks = n => {
		const marks = visibleReadings(n).map(r =>
			`<span style="--mark:${esc(r.color)}">${esc([r.icon, r.name].filter(Boolean).join(" "))}</span>`);
		return marks.length ? `<div class="reading-marks" aria-label="阅读状态">${marks.join("")}</div>` : "";
	};
	function bindPaperActions(container, n, host) {
		for (const [selector, method, label] of [["[data-open-pdf]", "openPDF", "PDF"], ["[data-open-chat]", "openChat", "Codex"]]) {
			const button = container.querySelector(selector);
			if (!button) continue;
			button.onclick = async () => {
				button.disabled = true;
				try {
					button.querySelector("span").textContent = await host[method](n.id) ? label : "暂无 PDF";
				}
				catch (error) {
					button.querySelector("span").textContent = "重试";
					host.log(String(error));
				}
				finally {
					button.disabled = false;
				}
			};
		}
		container.querySelector("[data-select]").onclick = () => host.selectItem(n.id);
		const summary = container.querySelector("[data-note-summary]");
		if (!summary) return;
		summary.ondblclick = () => editSummary(container, summary, n, host);
		summary.onkeydown = event => {
			if (event.key === "Enter" && !event.isComposing) {
				event.preventDefault();
				summary.ondblclick();
			}
		};
	}

	let editing = null;
	async function editSummary(container, summary, n, host) {
		if (editing || Full.loading) return;
		editing = container;
		const form = document.createElement("form");
		form.className = "summary-editor";
		form.innerHTML = `
			<textarea aria-label="笔记摘要" rows="4"></textarea>
			<div role="alert"></div>
			<div class="summary-actions">
				<button class="btn" type="button" data-cancel-summary>取消</button>
				<button class="btn" type="submit" data-save-summary title="Ctrl / ⌘ + Enter 保存">保存</button>
			</div>`;
		const input = form.querySelector("textarea");
		const error = form.querySelector("[role=alert]");
		const save = form.querySelector("[data-save-summary]");
		const cancel = form.querySelector("[data-cancel-summary]");
		const actions = container.querySelectorAll(".dismiss, .paper-action");
		const adjustCard = () => {
			if (container.id !== "paper-preview" || mode === "preview") return;
			const bottom = container.parentElement.clientHeight - container.offsetHeight - 8;
			container.style.top = Math.max(8, Math.min(container.offsetTop, bottom)) + "px";
		};
		const focusEditor = () => {
			adjustCard();
			input.focus();
			save.scrollIntoView({ block: "nearest" });
		};
		const finish = async () => {
			form.remove();
			summary.hidden = false;
			actions.forEach(button => { button.inert = false; });
			editing = null;
			adjustCard();
			summary.focus();
			if (mode !== "full") await host.setPreviewEditing(false);
		};
		cancel.onclick = finish;
		form.onkeydown = event => {
			if (event.isComposing) return;
			if (event.key === "Escape") cancel.click();
			else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save.click();
			else return;
			event.preventDefault();
			event.stopPropagation();
		};
		form.onsubmit = async event => {
			event.preventDefault();
			if (save.disabled) return;
			const text = input.value.trim();
			if (text === n.noteSummary) return finish();
			if (!text) {
				error.textContent = "笔记摘要不能为空。";
				focusEditor();
				return;
			}
			input.readOnly = save.disabled = cancel.disabled = true;
			save.textContent = "保存中…";
			try {
				Object.assign(n, await host.saveNoteSummary(n.id, n.summarySource, n.noteSummary, text));
			}
			catch (e) {
				error.textContent = e.message || "未能保存笔记摘要。";
				input.readOnly = save.disabled = cancel.disabled = false;
				save.textContent = "重试";
				focusEditor();
				return;
			}
			summary.textContent = n.noteSummary;
			container.querySelectorAll(".note").forEach((node, i) => { node.textContent = n.notes[i]; });
			await finish();
		};
		actions.forEach(button => { button.inert = true; });
		input.value = n.noteSummary;
		summary.hidden = true;
		summary.after(form);
		input.style.height = input.scrollHeight + 2 + "px";
		focusEditor();
		if (mode !== "full") await host.setPreviewEditing(true);
	}

	const ccfBadge = rank => rank === "A" || rank === "B"
		? `<small data-ccf="${rank}" title="CCF 2026 · ${rank} 类">CCF ${rank}</small>` : "";

	const authorNames = n => n.authors.map(name => name.replace(/^([^,]+),\s*([^,]+)$/, "$2 $1"));

	function renderPreview(card, n, host, close) {
		const prefix = paperPrefix(n.title);
		const { label, fullName, ccf } = n.venueInfo || venueInfo(n);
		const badge = ccfBadge(ccf);
		const year = n.year ? `<time>${esc(n.year)}</time>` : "";
		const authors = authorNames(n);
		const abstract = paperAbstracts(n);
		card.innerHTML = `
			<header><strong title="${esc(fullName)}">${esc(label || "未知刊会")}</strong>${badge}${year}
				${prefix ? `<span>${esc(prefix[1])}</span>` : `<span class="preview-group" title="${esc(n.group)}">${esc(n.group)}</span>`}
				${paperActions}
				<button class="btn dismiss" aria-label="关闭预览">×</button></header>
			<div class="preview-body">
				<h2>${esc(prefix ? n.title.slice(prefix[0].length) : n.title)}</h2>
				<div class="byline" title="${esc(authors.join(" · "))}">${badge}${esc((authors.length > 4 ? authors.slice(0, 3) : authors).join(" · "))}${authors.length > 4 ? " 等 " + authors.length + " 人" : ""}</div>
				${readingMarks(n)}
				${paperTags(n)}
				${abstract ? `<div id="preview-abstract">${abstract}</div>` : ""}
			</div>`;
		card.querySelector(".dismiss").onclick = close;
		bindPaperActions(card, n, host);
		Excerpts.paper(card.querySelector(".preview-body"), n.id, host);
		card.hidden = false;
		card.scrollTop = 0;
	}

	// ================================================================== full graph
	const Full = {
		host: null,
		graph: null,
		state: { authorID: null, hidden: new Set(), active: null, pinned: null, comparison: null },
		el: {},
		sim: null,
		zoom: null,
		nodes: [],
		links: [],
		byID: new Map(),
		W: 800,
		H: 600,
		timelineBox: null,

		async start(host) {
			this.host = host;
			if (!this.el.panel) this.render();
			await this.load();
		},

		async load(key) {
			if (this.loading) return;
			if (this.keepDraft()) {
				this.el.scopes.value = this.graph.current;
				return;
			}
			this.loading = true;
			this.el.scopes.inert = true;
			this.el.panel.inert = true;
			try {
				const graph = JSON.parse(await this.host.getGraph(key));
				if (key) {
					this.state.pinned = null;
					this.state.hidden.clear();
					this.state.authorID = null;
					this.el.search.value = "";
					this.paperQuery = "";
					this.excerpts.reset();
				}
				await this.setGraph(graph);
				if (this.pendingFocus) {
					const node = this.byID.get(this.pendingFocus);
					this.pendingFocus = null;
					if (node) this.pin(node);
				}
			}
			catch (e) {
				if (this.graph) this.el.scopes.value = this.graph.current;
				this.host.log(`load failed: ${e}`);
				this.showNotice("分类加载失败", "请刷新图谱或重新选择分类。");
			}
			finally {
				this.el.scopes.inert = false;
				this.el.panel.inert = false;
				this.loading = false;
			}
		},

		async refresh() {
			await this.load();
		},

		render() {
			const app = document.getElementById("app");
			app.hidden = false;
			document.getElementById("boot").hidden = true;
			app.innerHTML = `
				<header class="workspace">
					<div class="source">
						<button id="sidebar-toggle" aria-controls="sidebar" aria-expanded="true" aria-label="收起侧栏" title="收起侧栏">
							${actionIcon("M3 5h18v14H3ZM10 5v14M7 10l-2 2 2 2")}
						</button>
						<div class="collection">
							<select id="scopes" aria-label="文献分类"></select>
							<div id="sub" aria-live="polite"></div>
						</div>
						<button id="reload" title="刷新本地数据" aria-label="刷新">${actionIcon("M20 5v6h-6M20 11a8 8 0 1 0-1.8 6")}</button>
					</div>
					<div class="seg layout-switch" role="group" aria-label="图谱布局">
						<button disabled id="lay-force" data-layout="force" aria-pressed="true">${actionIcon("M9 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M2 17a3 3 0 1 0 6 0 3 3 0 1 0-6 0M16 17a3 3 0 1 0 6 0 3 3 0 1 0-6 0M10 8l-4 6m8-6 4 6M8 17h8")}关系图</button>
						<button disabled id="lay-time" data-layout="timeline" aria-pressed="false">${actionIcon("M3 4v16h18M7 6h6m-3 5h8m-4 5h7")}时间线</button>
						<button disabled id="lay-excerpts" aria-pressed="false" aria-controls="excerpts">${actionIcon("M4 19h6l10-10-6-6L4 13v6Zm7-13 6 6M3 22h18")}高亮摘录</button>
					</div>
					<div class="finder" role="search">
						${actionIcon("M17 10a7 7 0 1 0-14 0 7 7 0 0 0 14 0m-2 5 6 6")}
						<input id="search" type="search" disabled placeholder="搜索标题、摘要、作者或刊会" aria-label="搜索标题、摘要、作者或刊会" aria-keyshortcuts="/">
						<input id="excerpt-search" type="search" hidden placeholder="搜索摘录、批注、标签或标题" aria-label="搜索摘录、批注、标签或标题" aria-keyshortcuts="/">
						<kbd>/</kbd>
						<div id="matches" hidden>
							<span id="cursor" aria-live="polite"></span>
							<button id="prev-match" aria-label="上一条匹配" title="上一条匹配 (↑)">${actionIcon("m6 15 6-6 6 6")}</button>
							<button id="next-match" aria-label="下一条匹配" title="下一条匹配 (↓)">${actionIcon("m6 9 6 6 6-6")}</button>
						</div>
					</div>
				</header>
				<div class="canvas">
					<svg class="graph" id="svg" role="img" aria-label="文献关系图"></svg>
					<footer class="map-footer">
						<div class="legend" id="legend" role="group" aria-label="按文献分类筛选"></div>
						<div class="edge-key">
							<span id="paper-key" title="连线表示 Zotero 相关条目，箭头只表示发表先后">较早 → 较晚</span>
							<span id="author-key">共同作者</span>
						</div>
						<div class="zoom" role="group" aria-label="视图缩放">
							<button id="zoom-out" aria-label="缩小" title="缩小">${actionIcon("M5 12h14")}</button>
							<output id="magnification" aria-label="缩放比例" aria-live="off"></output>
							<button id="zoom-in" aria-label="放大" title="放大">${actionIcon("M5 12h14M12 5v14")}</button>
							<button id="fit" aria-label="适应窗口" title="适应窗口">${actionIcon("M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5")}</button>
						</div>
					</footer>
					<div class="notice" id="notice" hidden></div>
					<section id="paper-preview" aria-label="文献预览" hidden></section>
				</div>
				<section id="excerpts" aria-label="高亮摘录" hidden></section>
				<aside id="sidebar" aria-label="文献图谱">
					<div class="tabs" role="group" aria-label="侧栏内容">
						<button id="graph-tab" aria-controls="filters" aria-pressed="true"><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 5h14l-5.5 6v5l-3 1v-6Z"/></svg>筛选</button>
						<button id="paper-tab" aria-controls="panel" aria-pressed="false" disabled><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M5 2h7l4 4v12H5ZM11 2v5h5M8 10h5M8 13h4"/></svg>文献</button>
						<button id="settings-tab" aria-controls="settings" aria-pressed="false"><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 6h5m4 0h5M3 14h9m4 0h1M8 4h4v4H8ZM12 12h4v4h-4Z"/></svg>设置</button>
					</div>
					<div id="options">
					<section id="filters">
						<div class="results"><span id="hits" aria-live="polite"></span><button class="btn" id="reset-all">清空筛选</button></div>
						<div id="tools"><div id="facets"></div>
						<div id="year-layout">
							<div class="playback"><label for="scrub">显示至 <span id="year" aria-live="polite"></span></label>
								<button type="button" class="btn" id="animate">播放</button></div>
							<input id="scrub" type="range" min="0" max="0" disabled>
						</div>
						</div>
						<details><summary>共同作者</summary>
							<label class="check"><input id="shared" type="checkbox">显示共同作者</label>
							<select id="author-filter" aria-label="按共同作者筛选"></select>
							<button class="chip clear-author" id="clear-author" hidden></button>
						</details>

					</section>
					<section id="settings" hidden>
						<form id="tuning">
							<details open><summary>外观</summary>
								<label class="switch">箭头<input type="checkbox" role="switch" id="arrows" checked></label>
								${slider("opacity", "文本透明度", 0, 100, 1, 10)}
								${slider("size", "节点大小", 0.5, 3, 0.05, 1.4)}
								${slider("width", "连线粗细", 0.5, 3, 0.05, 1.1)}

							</details>
							<details><summary>布局微调</summary>
								<fieldset id="forces">
									${slider("center", "图谱向心力", 0, 1, 0.01, 0.25)}
									${slider("repulsion", "节点间的排斥力", 0, 20, 0.1, 10)}
									${slider("attraction", "相连节点间的吸引力", 0, 1, 0.01, 0.35)}
									${slider("distance", "连线长度", 50, 500, 5, 180)}
								</fieldset>
							</details>
							<button type="button" class="btn" id="reset-style" title="重置外观和布局参数">恢复默认</button>
						</form>
					</section>
					</div>
					<section class="panel" id="panel" hidden></section>
					<div id="research" role="group" aria-label="文献发现与问答" hidden>
						<button class="btn" id="discover" hidden aria-haspopup="dialog">文献发现</button>
						<button class="btn" id="ask-scope" title="询问当前分类中的全部文献">分类问答</button>
						<button class="btn" id="ask-related" title="询问当前论文及 Zotero 关联文献">关联问答</button>
						<button class="btn" id="compare-select" aria-pressed="false" title="在图中点选多篇论文，也可按住 Shift 点击节点">多选对比</button>
						<button class="btn" id="ask-compare" hidden></button>
						<div role="alert" hidden></div>
					</div>
				</aside>`;
			this.el = {
				sidebar: document.getElementById("sidebar"), toggle: document.getElementById("sidebar-toggle"),
				options: document.getElementById("options"), paperTab: document.getElementById("paper-tab"),
				scopes: document.getElementById("scopes"), sub: document.getElementById("sub"), legend: document.getElementById("legend"),
				panel: document.getElementById("panel"), notice: document.getElementById("notice"),
				excerpts: document.getElementById("excerpts"), excerptSearch: document.getElementById("excerpt-search"),
				excerptTab: document.getElementById("lay-excerpts"), search: document.getElementById("search")
			};
			this.el.excerptTab.hidden = !this.host.getAnnotations;
			this.excerpts = Excerpts.mount(this.el.excerpts, this.el.excerptSearch, this.host);
			const card = this.el.card = document.getElementById("paper-preview");
			card.onmouseenter = () => this.keepCard();
			card.onmouseleave = () => { if (!card.querySelector(":focus-visible")) this.scheduleCardClose(); };
			card.onfocusout = e => {
				if (!card.contains(e.relatedTarget) && !card.matches(":hover")) this.hideCard();
			};
			this.svg = d3.select("#svg")
				.on("mousemove.preview", e => {
					if (!this.cardAnchor) return;
					if (this.inCardPath(e)) this.keepCard();
					else this.scheduleCardClose();
				})
				.on("mouseleave.preview", () => this.scheduleCardClose());
			const defs = this.svg.append("defs");
			this.arrows = defs.selectAll("marker").data([null, "earlier", "later"]).join("marker")
				.attr("id", relation => relation ? "arrow-" + relation : "arrow")
				.attr("data-relation", relation => relation)
				.attr("viewBox", "0 -4 8 8").attr("refX", linkGeometry.refX).attr("refY", 0).attr("markerUnits", "userSpaceOnUse").attr("orient", "auto");
			this.arrows.append("path").attr("d", "M0,-3.5L8,0L0,3.5Z").attr("fill", "var(--relation, var(--edge))");
			this.root = this.svg.append("g");
			this.gLanes = this.root.append("g").attr("class", "lanes");
			this.gAxis = this.root.append("g").attr("class", "yearaxis");
			this.gLinks = this.root.append("g");
			this.gNodes = this.root.append("g");

			this.zoom = d3.zoom().scaleExtent([0.2, 4]).on("zoom", e => {
				this.hideCard();
				this.root.attr("transform", e.transform);
				if (this.scale !== e.transform.k) {
					this.scale = e.transform.k;
					document.getElementById("magnification").value = Math.round(this.scale * 100) + "%";
					this.svg.classed("overview", this.scale < 0.7).classed("distant", this.scale < 0.6)
						.style("--focus-scale", this.scale < 0.7 ? Math.min(4, 1 / this.scale) : null);
					this.drawEdges();
				}
			});
			this.svg.call(this.zoom).on("dblclick.zoom", null);
			this.svg.on("click", () => {
				if (this.state.pinned) this.pin(null);
			});
			this.sim = d3.forceSimulation().alphaDecay(0.03);
			this.linkForce = d3.forceLink().id(d => d.id);
			this.bindControls();
			this.bindTuning();
			window.addEventListener("resize", () => {
				this.hideCard();
				this.measure();
				if (this.graph && !this.positioning) this.layout();
			});
		},

		showPage(page) {
			this.el.options.hidden = page === "panel";
			this.el.options.scrollTop = 0;
			for (const tab of this.el.sidebar.querySelectorAll(".tabs button")) {
				const id = tab.getAttribute("aria-controls");
				tab.setAttribute("aria-pressed", id === page);
				document.getElementById(id).hidden = id !== page;
			}
		},

		setSidebar(open) {
			const { sidebar, toggle } = this.el;
			sidebar.hidden = !open;
			toggle.setAttribute("aria-expanded", open);
			toggle.title = open ? "收起侧栏" : "展开侧栏";
			toggle.setAttribute("aria-label", toggle.title);
			this.measure();
			if (this.graph) this.fit(true);
		},

		toggleComparison(node) {
			this.hideCard();
			let selected = this.state.comparison;
			if (!selected) {
				selected = this.state.comparison = new Set();
				if (this.state.pinned && this.state.pinned !== node) selected.add(this.state.pinned.id);
				if (this.el.sidebar.hidden) this.setSidebar(true);
			}
			else if (!node) this.state.comparison = null;
			if (node && !selected.delete(node.id)) selected.add(node.id);
			this.updateResearch();
			this.paint();
		},

		updateResearch() {
			if (!this.host.openResearch && !this.host.discover) return;
			const bar = this.el.research;
			bar.querySelector("[role=alert]").hidden = true;
			const canAsk = !!this.host.openResearch && this.nodes.length > 0;
			bar.hidden = !this.host.discover && !canAsk;
			const selected = this.state.comparison;
			const toggle = bar.querySelector("#compare-select");
			toggle.hidden = !canAsk;
			toggle.setAttribute("aria-pressed", !!selected);
			toggle.textContent = selected ? "取消" : "多选对比";
			bar.querySelector("#ask-scope").hidden = !canAsk || !!selected;
			bar.querySelector("#ask-related").hidden = !canAsk || !!selected || !this.state.pinned;
			const compare = bar.querySelector("#ask-compare");
			compare.hidden = !canAsk || !selected;
			if (selected) {
				compare.disabled = selected.size < 2;
				compare.textContent = compare.disabled ? "请点选至少两篇论文" : "对比 " + selected.size + " 篇论文";
				compare.title = Array.from(selected, id => this.byID.get(id).title).join("\n");
			}
		},

		async askResearch(mode) {
			if (this.loading) return;
			const bar = this.el.research;
			const alert = bar.querySelector("[role=alert]");
			const selection = this.state.comparison;
			bar.inert = true;
			alert.hidden = true;
			try {
				const opened = await this.host.openResearch(mode, [...(selection || [])]);
				if (opened === null) return;
				if (!opened) {
					alert.textContent = "未找到可用的本地 PDF，请重新选择。";
					alert.hidden = false;
				}
				else if (mode === "compare" && selection === this.state.comparison) this.toggleComparison();
			}
			catch (error) {
				alert.textContent = "无法打开问答，请重试。";
				alert.hidden = false;
				this.host.log(String(error));
			}
			finally { bar.inert = false; }
		},

		bindControls() {
			const bar = this.el.research = document.getElementById("research");
			const discover = bar.querySelector("#discover");
			discover.hidden = !this.host.discover;
			discover.onclick = () => {
				if (this.loading) return;
				const ids = this.state.comparison || (this.state.pinned ? [this.state.pinned.id] : []);
				DiscoveryDialog(this.host, this.graph.nodes, [...ids]);
			};
			bar.querySelector("#compare-select").onclick = () => this.toggleComparison();
			for (const mode of ["scope", "related", "compare"]) {
				bar.querySelector("#ask-" + mode).onclick = () => this.askResearch(mode);
			}
			this.el.toggle.onclick = () => this.setSidebar(this.el.sidebar.hidden);
			document.getElementById("reset-all").onclick = () => {
				if (!this.graph) return;
				this.state.hidden.clear();
				this.stopPlayback();
				this.filters.reset();
				this.paperQuery = "";
				this.excerpts.reset();
				this.renderLegend();
				this.filterAuthor(null);
			};
			for (const tab of this.el.sidebar.querySelectorAll(".tabs button")) {
				tab.onclick = () => this.showPage(tab.getAttribute("aria-controls"));
			}
			this.el.scopes.onchange = e => this.load(e.target.value);
			document.getElementById("shared").onchange = event => {
				this.saveDisplay({ shared: event.target.checked });
				this.rebuild();
			};
			document.getElementById("author-filter").onchange = e => this.filterAuthor(e.target.value);
			document.getElementById("clear-author").onclick = () => this.filterAuthor(null);
			document.addEventListener("keydown", e => {
				if (e.target.closest?.("dialog")) return;
				if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing && !e.target.matches?.("input,select,textarea")) {
					e.preventDefault();
					const search = this.el.excerpts.hidden ? this.el.search : this.el.excerptSearch;
					search.focus();
					search.select();
				}
				if (e.key !== "Escape" || e.isComposing) return;
				if (editing) return editing.querySelector("[data-cancel-summary]").click();
				if (!this.el.excerpts.hidden) return;
				if (!this.el.card.hidden) return this.hideCard();
				clearTimeout(this.cardTimer);
				if (this.state.comparison) this.toggleComparison();
				else if (this.playback) this.stopPlayback();
				else if (this.state.pinned) this.pin(null);
				else if (this.state.authorID) this.filterAuthor(null);
			});
			document.getElementById("fit").onclick = () => this.fit();
			document.getElementById("zoom-in").onclick = () => this.svg.interrupt().call(this.zoom.scaleBy, 1.25);
			document.getElementById("zoom-out").onclick = () => this.svg.interrupt().call(this.zoom.scaleBy, 0.8);
			document.getElementById("prev-match").onclick = () => this.stepMatch(-1);
			document.getElementById("next-match").onclick = () => this.stepMatch(1);
			document.getElementById("reload").onclick = () => this.load();
			this.el.search.addEventListener("input", () => {
				this.filters.updateSearch();
				if (this.state.pinned) this.pin(null);
			});
			this.el.search.addEventListener("keydown", (e) => {
				if (e.isComposing) return;
				if (e.key === "Enter") this.selectSearchResult();
				if ((e.key === "ArrowDown" || e.key === "ArrowUp") && this.el.search.value.trim()) {
					e.preventDefault();
					this.stepMatch(e.key === "ArrowDown" ? 1 : -1);
				}
				if (e.key === "Escape" && this.el.search.value) {
					e.preventDefault();
					e.stopPropagation();
					this.el.search.value = "";
					this.filters.updateSearch();
				}
			});
		},

		showExcerpts(open) {
			const { excerpts, excerptTab, search, excerptSearch } = this.el;
			if (excerpts.hidden === !open || this.keepDraft()) return;
			this.hideCard();
			this.stopPlayback();
			excerpts.hidden = excerptSearch.hidden = !open;
			search.hidden = this.svg.node().parentElement.inert = open;
			excerptTab.setAttribute("aria-pressed", open);
			for (const button of document.querySelectorAll(".layout-switch [data-layout]")) {
				button.setAttribute("aria-pressed", !open && button.dataset.layout === this.settings.layout);
			}
			if (open) {
				if (search.value) {
					this.paperQuery = search.value;
					search.value = "";
					this.filters.updateSearch();
				}
				this.excerpts.load(this.searchResults);
			}
			else if (this.paperQuery) {
				search.value = this.paperQuery;
				this.paperQuery = "";
				this.filters.updateSearch();
			}
		},

		async saveDisplay(changes) {
			try { await this.host.saveDisplay?.(changes); }
			catch (e) { this.host.log("无法保存图谱设置 " + e); }
		},

		bindTuning() {
			const form = this.el.tuning = document.getElementById("tuning");
			this.el.forces = document.getElementById("forces");
			this.el.animate = document.getElementById("animate");
			this.el.year = document.getElementById("year");
			this.settings = {};
			this.el.animate.disabled = true;
			form.oninput = e => {
				this.readTuning();
				if (!this.graph) return;
				if (this.el.forces.contains(e.target)) {
					// Preview a few simulation steps per frame, settle once dragging stops.
					if (!this.preview) this.preview = requestAnimationFrame(() => {
						this.preview = null;
						this.layout(true);
					});
					clearTimeout(this.settle);
					this.settle = setTimeout(() => this.layout(), 140);
				}
				else if (e.target.id === "size") {
					this.style();
					if (this.settings.layout === "timeline") this.layout();
					else {
						this.spaceLabels(this.drawNodes);
						this.tick();
						this.fit(true);
					}
				}
				else {
					this.appearance();
					this.drawEdges();
				}
			};
			const save = () => this.saveDisplay(this.settings);
			this.el.excerptTab.onclick = () => this.showExcerpts(true);
			for (const button of document.querySelectorAll(".layout-switch [data-layout]")) {
				const layout = button.dataset.layout;
				button.onclick = () => {
					this.showExcerpts(false);
					if (!this.el.excerpts.hidden || this.settings.layout === layout) return;
					this.settings.layout = layout;
					this.rebuild();
					save();
				};
			}
			form.onchange = save;
			document.getElementById("reset-style").onclick = () => {
				form.reset();
				this.readTuning();
				save();
				if (!this.graph) return;
				this.stopPlayback();
				for (const n of this.drawNodes) n.x = n.y = n.vx = n.vy = NaN;
				this.style();
				this.layout();
			};
			this.scrub = document.getElementById("scrub");
			this.scrub.oninput = () => {
				const index = this.scrub.valueAsNumber;
				if (this.playback) this.stopPlayback();
				if (index < this.years.length) this.showYear(index);
				else this.stopPlayback();
			};
			this.el.animate.onclick = () => this.playback ? this.stopPlayback() : this.playYears();
		},

		readTuning(saved) {
			for (const input of this.el.tuning.querySelectorAll("input")) {
				const key = input.id;
				if (input.type === "checkbox") {
					if (typeof saved?.[key] === "boolean") input.checked = saved[key];
					this.settings[key] = input.checked;
					continue;
				}
				if (Number.isFinite(saved?.[key])) input.valueAsNumber = saved[key];
				const value = this.settings[key] = input.valueAsNumber;
				const text = key === "opacity" ? value + "%" : key === "distance" ? value + " px" : value.toFixed(2);
				input.previousElementSibling.value = text;
				input.style.setProperty("--progress", (value - input.min) / (input.max - input.min) * 100 + "%");
				input.setAttribute("aria-valuetext", text);
			}
		},

		appearance() {
			const { arrows, opacity, width } = this.settings;
			const key = document.getElementById("paper-key");
			const caption = arrows && this.links.some(link => link.directed) ? "较早 → 较晚" : "关联文献";
			if (key.textContent !== caption) key.textContent = caption;
			this.svg.style("--text-opacity", 1 - opacity / 100).style("--line-width", width + "px");
			this.linkSel.attr("marker-end", function (link) {
				if (!arrows || !link.directed) return null;
				const relation = this.dataset.relation;
				return relation ? "url(#arrow-" + relation + ")" : "url(#arrow)";
			});
		},

		playYears() {
			const years = this.years;
			if (!years || years.length < 2) return;
			if (this.state.pinned) this.pin(null);
			this.svg.classed("playing", true);
			this.el.animate.textContent = "停止";
			let index = 0;
			const next = () => {
				if (index === years.length) return this.stopPlayback();
				this.showYear(index++);
				this.playback = setTimeout(next, 900);
			};
			next();
		},

		showYear(index) {
			const year = this.years[index];
			this.scrub.value = index;
			this.el.year.textContent = year === Infinity ? "年份未知" : year + " 年";
			const visible = new Set(this.nodes.filter(n => (n.year || Infinity) <= year));
			for (const a of this.drawAuthors) if (a.papers.filter(n => visible.has(n)).length >= 2) visible.add(a);
			this.nodeSel.classed("future", n => !visible.has(n))
				.classed("new-year", n => !n.papers && (n.year || Infinity) === year);
			this.linkSel.classed("future", l => !visible.has(l.source) || !visible.has(l.target));
		},

		stopPlayback() {
			clearTimeout(this.playback);
			this.playback = null;
			this.svg.classed("playing", false);
			this.el.animate.textContent = "播放";
			this.el.year.textContent = "全部年份";
			this.scrub.value = this.years?.length || 0;
			this.nodeSel?.classed("future", false).classed("new-year", false);
			this.linkSel?.classed("future", false);
		},

		showNotice(title, text) {
			this.el.notice.hidden = false;
			this.el.notice.innerHTML = `<h2>${esc(title)}</h2><div>${esc(text)}</div>`;
		},

		measure() {
			const r = this.svg.node().getBoundingClientRect();
			this.W = Math.max(1, r.width);
			this.H = Math.max(1, r.height);
		},

		radius(n) {
			return this.settings.size * (n.papers ? 4.5 : 7);
		},

		updateFilterScope() {
			const author = this.authors.find(n => n.id === this.state.authorID);
			this.scope = (author?.papers || this.nodes).filter(n => !this.state.hidden.has(n.group));
			this.filters.setScope(this.scope);
		},

		filterAuthor(id) {
			this.state.authorID = id || null;
			const author = this.authors.find(n => n.id === id);
			document.getElementById("author-filter").value = id || "";
			const chip = document.getElementById("clear-author");
			chip.hidden = !author;
			this.updateFilterScope();
			if (author) chip.textContent = author.label + "\u2003×";
			this.pin(null);
		},

		stepMatch(step) {
			const matches = this.searchResults;
			if (!matches.length) return;
			const current = matches.indexOf(this.state.pinned);
			const start = current < 0 && step < 0 ? 0 : current;
			this.showMatch(matches[(start + matches.length + step) % matches.length]);
		},

		selectSearchResult() {
			const q = this.el.search.value.trim().toLowerCase();
			if (!q) return;
			const author = this.authors.find(n => n.label.toLowerCase().includes(q));
			if (author) return this.filterAuthor(author.id);
			const [hit] = this.searchResults;
			if (hit) this.showMatch(hit);
		},

		showMatch(node) {
			if (this.keepDraft()) return;
			this.pin(node);
			const view = this.svg.node().getBoundingClientRect();
			const result = this.gNodes.node().querySelector(".pinned").getBoundingClientRect();
			if (result.left >= view.left && result.right <= view.right
				&& result.top >= view.top && result.bottom <= view.bottom) return;
			this.svg.interrupt().call(this.zoom.translateBy,
				(view.left + view.right - result.left - result.right) / (2 * this.scale),
				(view.top + view.bottom - result.top - result.bottom) / (2 * this.scale));
		},

		async setGraph(graph) {
			const pinnedID = this.state.pinned?.id;
			const oldPos = new Map(this.nodes.map(n => [n.id, { x: n.x, y: n.y }]));
			if (!this.graph) {
				let saved;
				try { saved = JSON.parse(graph.display || "{}"); }
				catch { this.host.log("无法读取图谱设置，已使用默认值"); }
				this.settings.layout = saved?.layout === "timeline" ? "timeline" : "force";
				this.readTuning(saved);
				document.getElementById("shared").checked = saved?.shared !== false;
			}
			if (this.graph?.current !== graph.current) this.state.comparison = null;
			this.graph = graph;
			this.nodes = graph.nodes.map(n => {
				const venue = venueInfo(n);
				return { ...n, venueInfo: venue, label: paperLabel(n, venue.label), ...oldPos.get(n.id) };
			});
			this.byID = new Map(this.nodes.map(n => [n.id, n]));
			this.byGroup = d3.group(this.nodes, n => n.group);
			for (const id of this.state.comparison || []) {
				if (!this.byID.has(id)) this.state.comparison.delete(id);
			}
			this.links = viewLinks(graph.edges, this.byID);
			this.filters?.disconnect();
			this.el.search.disabled = false;
			this.filters = PaperFilters.mount(document.getElementById("facets"), this.nodes,
				() => this.paint(), document.getElementById("year-layout"), this.el.search);
			this.state.pinned = this.byID.get(pinnedID) || null;
			this.state.hidden = new Set([...this.state.hidden].filter(g => graph.groups.some(x => x.name === g)));
			this.el.notice.hidden = true;
			this.renderLegend();
			this.measure();
			await this.rebuild();
			if (!this.el.excerpts.hidden) this.excerpts.load(this.searchResults);
			if (!this.nodes.length) this.showNotice("当前分类没有文献", "请在左上角切换分类，或在 Zotero 中检查已保存搜索的条件。");
		},

		renderHeader() {
			const g = this.graph;
			document.getElementById("author-key").hidden = !this.drawAuthors.length;
			document.getElementById("paper-key").hidden = !this.links.length;
			const scopes = this.el.scopes;
			scopes.replaceChildren(...(g.choices || [{ name: g.name }]).map(option => new Option(option.name, option.key)));
			if (g.current) scopes.value = g.current;
			scopes.title = g.name;
			this.el.sub.textContent = [this.nodes.length + " 篇文献",
				...(this.drawAuthors.length ? [this.drawAuthors.length + " 位共同作者"] : [])].join("\u2003");
		},

		renderLegend() {
			const legend = d3.select(this.el.legend).html("");
			const multiple = this.byGroup.size > 1;
			this.el.legend.hidden = !multiple;
			for (const c of multiple ? this.graph.groups : []) {
				const n = this.byGroup.get(c.name)?.length;
				if (!n) continue;
				legend.append("button").attr("class", "chip").attr("aria-pressed", this.state.hidden.has(c.name) ? "false" : "true").style("--c", c.color).attr("title", c.name)
					.html(`<span class="dot"></span><span class="legend-name">${esc(c.name)}</span><span class="n">${n}</span>`)
					.on("click", (event) => {
						const el = event.currentTarget;
						const on = el.getAttribute("aria-pressed") === "true";
						el.setAttribute("aria-pressed", on ? "false" : "true");
						if (on) this.state.hidden.add(c.name); else this.state.hidden.delete(c.name);
						this.updateFilterScope();
						this.paint();
					});
			}
		},

		// ---------------------------------------------------------------- layout
		rebuild() {
			this.hideCard();
			this.stopPlayback();
			const timeline = this.settings.layout === "timeline";
			for (const button of document.querySelectorAll(".layout-switch [data-layout]")) {
				button.disabled = false;
				button.setAttribute("aria-pressed", this.el.excerpts.hidden && button.dataset.layout === this.settings.layout);
			}
			this.el.excerptTab.disabled = false;
			this.svg.attr("aria-label", timeline ? "文献时间线" : "文献关系图");
			this.el.forces.disabled = timeline;
			const enabled = document.getElementById("shared").checked;
			this.authors = sharedAuthors(this.nodes).sort((a, b) => b.papers.length - a.papers.length || a.label.localeCompare(b.label));
			const chosen = this.authors.find(a => a.id === this.state.authorID);
			this.state.authorID = chosen?.id || null;
			const filter = document.getElementById("author-filter");
			filter.disabled = !this.authors.length;
			filter.replaceChildren(new Option(this.authors.length ? "全部共同作者" : "当前范围暂无共同作者", ""));
			for (const author of this.authors) filter.add(new Option(author.label + " · " + author.papers.length + " 篇", author.id));
			filter.value = this.state.authorID || "";
			const clear = document.getElementById("clear-author");
			clear.hidden = !chosen;
			if (chosen) clear.textContent = chosen.label + "\u2003×";
			this.years = [...new Set(this.nodes.map(n => n.year || Infinity))].sort((a, b) => a - b);
			this.scrub.max = this.years.length;
			this.scrub.value = this.years.length;
			this.scrub.disabled = !this.years.length;
			this.drawAuthors = enabled ? this.authors : [];
			this.el.animate.disabled = this.years.length < 2;
			this.updateFilterScope();
			const authorship = this.drawAuthors.flatMap(source => source.papers.map(target => ({ source, target, directed: false })));
			const vn = this.drawNodes = [...this.nodes, ...this.drawAuthors];
			const vl = this.drawLinks = [...this.links, ...authorship];
			this.state.active = this.state.pinned;
			this.renderHeader();
			if (editing !== this.el.panel) this.renderPanel(this.state.pinned);
			this.measure();
			this.linkSel = this.gLinks.selectAll("path.link").data(vl, l => l.source.id + "|" + l.target.id);
			this.linkSel.exit().remove();
			this.linkSel = this.linkSel.enter().append("path").attr("class", "link").merge(this.linkSel)
				.classed("shared", l => !!l.source.papers);

			this.nodeSel = this.gNodes.selectAll("g.node").data(vn, n => n.id);
			this.nodeSel.exit().remove();
			const ne = this.nodeSel.enter().append("g").attr("class", "node");
			ne.filter(n => n.papers).append("title");
			ne.append("circle").attr("class", "halo");
			ne.append("circle").attr("class", "body");
			ne.append("circle").attr("class", "hit");
			ne.append("text").attr("class", "t");

			ne.call(d3.drag()
				.on("start", (e, d) => { this.hideCard(); if (this.settings.layout === "timeline") return; if (!e.active) this.sim.alphaTarget(0.25).restart(); d.fx = d.x; d.fy = d.y; })
				.on("drag", (e, d) => { if (this.settings.layout === "timeline") { d.x = e.x; d.y = e.y; this.tick(); return; } d.fx = e.x; d.fy = e.y; })
				.on("end", e => { if (this.settings.layout === "timeline") return; if (!e.active) this.sim.alphaTarget(0); }));
			ne.on("mouseenter", (e, d) => {
				if (this.state.comparison || editing || this.inCardPath(e)) return;
				this.hideCard();
				if (e.buttons) return;
				if (!this.state.pinned) { this.state.active = d; this.paint(); }
				const anchor = e.currentTarget;
				if (!d.papers && d !== this.state.pinned) this.cardTimer = setTimeout(() => this.showCard(anchor, d), 280);
			})
				.on("mouseleave", () => {
					if (!this.state.pinned) { this.state.active = null; this.paint(); }
					if (this.cardAnchor) this.scheduleCardClose();
					else clearTimeout(this.cardTimer);
				})
				.on("click", (e, d) => {
					e.stopPropagation();
					if (d.papers) this.filterAuthor(this.state.authorID === d.id ? null : d.id);
					else if (this.host.openResearch && (this.state.comparison || e.shiftKey)) this.toggleComparison(d);
					else this.pin(this.state.pinned === d ? null : d);
				});
			this.nodeSel = ne.merge(this.nodeSel);
			this.nodeSel.select("title").text(n => n.label + " · " + n.papers.length + " 篇文献");
			this.nodeSel.attr("aria-label", n => n.papers ? n.label : readingTitle(n));
			this.svg.classed("timeline", timeline)
				.classed("dense", this.links.length > 3 * this.nodes.length);
			this.style();
			const positioned = this.layout();
			this.sim.on("tick", () => this.tick()).on("end", () => {
				this.spaceLabels(this.drawNodes);
				this.tick();
			});
			return positioned;
		},

		focusPaper(focusID) {
			if (this.loading) this.pendingFocus = focusID;
			else if (this.byID.has(focusID)) this.pin(this.byID.get(focusID));
		},

		keepDraft() {
			if (!editing) return false;
			if (editing === this.el.panel) {
				if (this.el.sidebar.hidden) this.setSidebar(true);
				this.showPage("panel");
			}
			const input = editing.querySelector("textarea");
			input.closest("details").open = true;
			input.focus();
			editing.querySelector("[role=alert]").textContent = "请先保存或取消编辑。";
			return true;
		},

		pin(node) {
			if (this.keepDraft()) return;
			this.hideCard();
			if (this.playback) this.stopPlayback();
			this.state.pinned = node;
			this.state.active = node;
			this.paint();
			this.renderPanel(node);
			if (node) {
				this.showPage("panel");
				if (this.el.sidebar.hidden) this.setSidebar(true);
			}
		},

		async layout(preview = false) {
			if (!preview) {
				cancelAnimationFrame(this.preview);
				this.preview = null;
				clearTimeout(this.settle);
			}
			const vn = this.drawNodes, vl = this.drawLinks;
			if (!vn.length) {
				this.paint();
				this.sim.stop();
				this.svg.call(this.zoom.transform, d3.zoomIdentity);
				this.gLanes.selectAll("*").remove();
				this.gAxis.selectAll("*").remove();
				return;
			}
			if (this.settings.layout === "timeline") { this.layoutTimeline(); return; }
			this.gLanes.selectAll("*").remove();
			this.gAxis.selectAll("*").remove();
			const { distance, attraction, repulsion, center } = this.settings;
			const aspect = Math.min(2, Math.max(0.6, this.W / this.H));
			// Dense hubs otherwise pull their entire neighbourhood into the same small area.
			const degree = new Map(vn.map(n => [n, 0]));
			for (const { source, target } of vl) {
				degree.set(source, degree.get(source) + 1);
				degree.set(target, degree.get(target) + 1);
			}
			const strength = ({ source, target }) => {
				if (source.papers) return attraction * 0.9;
				return attraction * 0.8 / Math.sqrt(Math.min(degree.get(source), degree.get(target)));
			};
			this.linkForce.links([]);
			vn.forEach((n) => { n.fx = null; n.fy = null; });
			this.sim.nodes(vn)
				.force("link", this.linkForce.links(vl).distance(l => distance * (l.source.papers ? 0.6 : 1))
					.strength(strength))
				.force("charge", d3.forceManyBody().strength(n => -repulsion * (n.papers ? 32 : 88)).distanceMax(650))
				.force("collide", d3.forceCollide().radius(n => n.papers ? 32 : 48).strength(0.9).iterations(2))
				.force("x", d3.forceX(this.W / 2).strength(0.24 * center / aspect))
				.force("y", d3.forceY(this.H / 2).strength(0.24 * center * aspect))
				.force("center", d3.forceCenter(this.W / 2, this.H / 2));
			this.sim.alphaTarget(0).alpha(preview ? 0.45 : 1).stop();
			if (this.loading && !preview) {
				const app = document.getElementById("app");
				app.inert = this.positioning = true;
				this.root.attr("visibility", "hidden");
				const notice = setTimeout(() => this.showNotice("正在计算关系图布局…", ""), 120);
				try {
					const width = this.W, height = this.H;
					await this.settleGraph(vn, vl);
					if (width !== this.W || height !== this.H) return await this.layout();
				}
				finally {
					clearTimeout(notice);
					this.el.notice.hidden = true;
					this.root.attr("visibility", null);
					app.inert = this.positioning = false;
				}
			}
			else this.sim.tick(preview ? 8 : 180);
			this.spaceLabels(vn);
			this.tick();
			this.fit(true);
		},

		// Only numeric force inputs belong in the session cache. Text and its measured
		// bounds are applied afterwards, including on a cache hit.
		async settleGraph(nodes, links) {
			const { distance, attraction, repulsion, center } = this.settings;
			const key = JSON.stringify([this.W, this.H, distance, attraction, repulsion, center,
				nodes.map(n => [!!n.papers, n.x, n.y, n.vx, n.vy]),
				links.map(l => [l.source.index, l.target.index])]);
			const saved = await this.host.getLayout?.(key);
			if (saved) {
				nodes.forEach((n, i) => { [n.x, n.y, n.vx, n.vy] = saved.positions[i]; });
				this.sim.alpha(saved.alpha);
				return;
			}
			this.sim.randomSource(d3.randomLcg(1));
			const channel = new MessageChannel();
			try {
				let deadline = performance.now() + 16;
				for (let i = 0; i < 180; i++) {
					this.sim.tick();
					if (performance.now() < deadline) continue;
					await new Promise(resolve => {
						channel.port1.onmessage = resolve;
						channel.port2.postMessage(null);
					});
					deadline = performance.now() + 16;
				}
			}
			finally {
				channel.port1.close();
				channel.port2.close();
			}
			await this.host.saveLayout?.(key, {
				alpha: this.sim.alpha(),
				positions: nodes.map(n => [n.x, n.y, n.vx, n.vy])
			});
		},

		// Settle the actual text rectangles after D3 has positioned the paper circles.
		spaceLabels(nodes) {
			// Resolve overlaps along the cheaper axis, moving both nodes so dense groups
			// can expand sideways without pushing every subsequent row down.
			for (let pass = 0; pass < 16; pass++) {
				let moved = false;
				for (let i = 0; i < nodes.length; i++) {
					const a = nodes[i];
					for (let j = i + 1; j < nodes.length; j++) {
						const b = nodes[j];
						const dy = a.y - b.y;
						const y = (dy < 0 ? a : b).boxHeight + 6 - Math.abs(dy);
						if (y <= 0) continue;
						const x = (a.labelWidth + b.labelWidth) / 2 + 14 - Math.abs(a.x - b.x);
						if (x <= 0) continue;
						const axis = x < y * this.W / this.H ? "x" : "y";
						const shift = (axis === "x" ? x : y) * (a[axis] < b[axis] ? -0.51 : 0.51);
						a[axis] += shift;
						b[axis] -= shift;
						moved = true;
					}
				}
				if (!moved) return;
			}
			// Finish any dense clusters in order, without moving already placed labels.
			const ordered = [...nodes].sort((a, b) => a.y - b.y);
			for (let i = 0; i < ordered.length; i++) {
				const a = ordered[i];
				for (let j = 0; j < i; j++) {
					const b = ordered[j];
					if (Math.abs(a.x - b.x) < (a.labelWidth + b.labelWidth) / 2 + 5) {
						a.y = Math.max(a.y, b.y + b.boxHeight);
					}
				}
			}
		},

		// Timeline: a deterministic swimlane chart. One column per year that has an item, one lane
		// per group; inside a lane the items are packed into rows so that no two labels overlap.
		layoutTimeline() {
			this.sim.stop();
			const yrs = [...new Set(this.nodes.map(n => n.year))].sort((a, b) => (a || Infinity) - (b || Infinity));
			const left = 150, colW = Math.max(100, (this.W - left - 90) / Math.max(1, yrs.length));
			const columns = new Map(yrs.map((year, i) => [year, left + colW * i]));
			const labelW = n => n.labelWidth;
			const lanePos = [];
			const rh = Math.max(44, 14 * this.settings.size + 12);
			let top = 46;
			for (const c of this.graph.groups) {
				const ps = this.byGroup.get(c.name);
				if (!ps) continue;
				ps.sort((a, b) => columns.get(a.year) - columns.get(b.year) || a.first_author.localeCompare(b.first_author));
				const rowEnd = [];
				for (const n of ps) {
					n.x = columns.get(n.year);
					const r = this.radius(n), x0 = n.x - r - 2;
					let row = rowEnd.findIndex(e => e <= x0);
					if (row < 0) row = rowEnd.length;
					rowEnd[row] = x0 + 2 * r + 18 + labelW(n) + 10;
					n.y = top + 9 + rh * row + rh / 2;
					n.fx = n.fy = null;
					n.vx = n.vy = 0;
				}
				const h = Math.max(48, rowEnd.length * rh + 18);
				lanePos.push({ c, top, h });
				top += h;
			}
			const totalW = left + colW * Math.max(0, yrs.length - 1) + (d3.max(this.drawNodes, labelW) || 0) + 60;
			if (this.drawAuthors.length) {
				const rowHeight = Math.max(30, 9 * this.settings.size + 10);
				let cursor = left, row = 0;
				for (const author of this.drawAuthors) {
					if (cursor + author.labelWidth + 24 > totalW) { cursor = left; row++; }
					author.x = cursor;
					author.y = top + 26 + row * rowHeight;
					cursor += author.labelWidth + 46;
				}
				const h = 53 + rowHeight * row;
				lanePos.push({ c: { name: "共同作者", color: "var(--accent)" }, top, h });
				top += h;
			}
			const totalH = top + 26;
			this.timelineBox = { x0: 0, y0: 0, x1: totalW, y1: totalH };
			const lg = this.gLanes.selectAll("g.lane").data(lanePos, d => d.c.name);
			lg.exit().remove();
			const le = lg.enter().append("g").attr("class", "lane");
			le.append("rect");
			le.append("text");
			this.gLanes.selectAll("g.lane").each(function (d, i) {
				const g = d3.select(this);
				g.select("rect").attr("x", 0).attr("y", d.top + 2).attr("width", totalW).attr("height", d.h - 4).attr("rx", 6).attr("fill-opacity", i % 2 ? 0.55 : 0.95);
				g.select("text").attr("x", 12).attr("y", d.top + 18).attr("fill", d.c.color).attr("font-weight", 600).text(compactText(d.c.name, 10));
			});
			this.gAxis.selectAll("*").remove();
			const ax = this.gAxis.selectAll("g").data(yrs).enter().append("g").attr("transform", y => `translate(${columns.get(y)},0)`);
			ax.append("line").attr("y1", 40).attr("y2", totalH - 8);
			ax.append("text").attr("y", 30).attr("text-anchor", "middle").text(y => y || "未知年份");
			this.tick();
			this.fit(true);
		},

		fit(immediate) {
			if (!this.drawNodes?.length) return;
			let x0, x1, y0, y1;
			if (this.settings.layout === "timeline" && this.timelineBox) ({ x0, x1, y0, y1 } = this.timelineBox);
			else {
				const box = this.gNodes.node().getBBox();
				x0 = box.x - 12; x1 = box.x + box.width + 12;
				y0 = box.y - 12; y1 = box.y + box.height + 12;
			}
			const k = Math.min(1.35, 0.96 * Math.min(this.W / (x1 - x0), this.H / (y1 - y0)));
			const t = d3.zoomIdentity.translate(this.W / 2 - k * (x0 + x1) / 2, this.H / 2 - k * (y0 + y1) / 2).scale(k);
			this.zoom.scaleExtent([Math.min(0.2, k), 4]);
			this.svg.interrupt();
			if (immediate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) this.svg.call(this.zoom.transform, t);
			else this.svg.transition().duration(500).call(this.zoom.transform, t);
		},

		style() {
			const self = this, graph = this.graph, tl = this.settings.layout === "timeline";
			this.nodeSel.classed("author", n => !!n.papers).classed("paper", n => !n.papers)
				.each(function (n) {
					const r = self.radius(n), g = d3.select(this);
					const readings = visibleReadings(n);
					const fill = readings.find(r => r.display === "fill")?.color || groupColor(graph, n.group);
					g.select("circle.body").attr("r", r).attr("fill", n.papers ? "var(--author)" : fill);
					const colors = readings.filter(r => r.display === "ring").map(r => r.color);
					g.selectAll("circle.status-arc").data(colors).join("circle")
						.attr("class", "status-arc").attr("r", r).attr("stroke", color => color)
						.attr("pathLength", colors.length)
						.attr("stroke-dasharray", colors.length > 1 ? "1 " + (colors.length - 1) : null)
						.attr("transform", (_, i) => "rotate(" + (360 * i / colors.length - 90) + ")");
					g.select("circle.hit").attr("r", r + 8);
					g.select("circle.halo").attr("r", r + linkGeometry.haloOffset).attr("stroke-width", linkGeometry.haloStroke);
					// Leave room below the ring for arrows coming up from lower papers.
					const label = g.select("text.t").attr("text-anchor", tl ? "start" : "middle")
						.attr("x", tl ? r + 11 : 0).attr("y", tl ? 4 : r + (n.papers ? 15 : 23));
					const [name, meta] = n.papers ? [compactText(n.label, 22)] : mapLabel(n);
					label.text(name);
					if (meta) {
						if (tl) label.attr("y", -3);
						label.append("tspan").attr("x", tl ? r + 11 : 0).attr("dy", 15).text(meta);
					}
					const rank = n.venueInfo?.ccf;
					if (rank) label.append("tspan").attr("data-ccf", rank).attr("dx", 5).text("CCF " + rank);
				})
				.each(function (n) {
					n.labelWidth = Math.max(2 * self.radius(n), Math.ceil(this.querySelector("text.t").getBBox().width));
					n.boxHeight = Math.ceil(this.getBBox().height);
				});
			this.paint();
		},

		paint() {
			const a = this.state.active || this.state.pinned;
			const q = this.el.search.value.trim();
			const author = this.authors.find(n => n.id === this.state.authorID);
			const papers = this.scope.filter(this.filters.matches);
			this.searchResults = papers;
			if (!this.el.excerpts.hidden) this.excerpts.filter(papers);
			const hits = new Set(papers);
			document.getElementById("matches").hidden = !q;
			if (q) {
				const current = papers.indexOf(this.state.pinned);
				document.getElementById("cursor").textContent = current < 0 ? papers.length + " 篇" : (current + 1) + " / " + papers.length;
				document.getElementById("prev-match").disabled = document.getElementById("next-match").disabled = !papers.length;
			}
			document.getElementById("hits").textContent = `命中 ${hits.size} / ${this.nodes.length} 篇`;
			document.getElementById("filters").style.setProperty("--ratio", (100 * hits.size / (this.nodes.length || 1)) + "%");
			const focused = a || (q && papers.length === 1 ? papers[0] : null);
			for (const n of this.drawAuthors) if ((!author || n === author) && n.papers.some(p => hits.has(p))) hits.add(n);
			const match = n => hits.has(n);
			const nb = new Map([[a, null]]);
			if (a) for (const link of this.drawLinks) {
				if (link.source !== a && link.target !== a) continue;
				const other = link.source === a ? link.target : link.source;
				nb.set(other, relationTo(link, this.state.pinned));
			}
			this.nodeSel.classed("active", n => n === a).classed("pinned", n => n === this.state.pinned)
				.attr("data-relation", n => nb.get(n))
				.classed("reveal", n => a ? nb.has(n) : !!q && match(n))
				.classed("focus-label", n => n === focused)
				.classed("excluded", n => !match(n))
				.classed("dim", n => !!a && !nb.has(n));
			this.nodeSel.classed("comparing", n => this.state.comparison?.has(n.id));
			const dim = l => a ? l.source !== a && l.target !== a : !match(l.source) && !match(l.target);
			this.linkSel.classed("boundary", l => match(l.source) !== match(l.target)).classed("highlight", l => l.target === a || l.source === a)
				.attr("data-relation", l => relationTo(l, this.state.pinned))
				.classed("dim", dim);
			this.appearance();
			this.drawEdges();
		},

		drawEdges() {
			if (!this.linkSel) return;
			const { arrows, width } = this.settings;
			const size = linkGeometry.arrowSize(this.scale || 1, width);
			this.arrows.attr("markerWidth", size).attr("markerHeight", size);
			const active = this.state.active || this.state.pinned;
			const fan = arrows && active && !active.papers
				? linkGeometry.incoming(this.links, active, this.radius(active), size) : null;
			this.linkSel.attr("d", l => linkGeometry.path(l, this.radius(l.source), this.radius(l.target),
				active, arrows ? size : 0, fan?.get(l)));
		},

		tick() {
			this.drawEdges();
			this.nodeSel.attr("transform", n => `translate(${n.x},${n.y})`);
		},

		inCardPath(e) {
			if (!this.cardAnchor) return false;
			if (this.cardAnchor.contains(e.target)) return true;
			// Interpolate the safe corridor from the circle's diameter to the facing card edge.
			const a = this.cardAnchor.querySelector("circle.body").getBoundingClientRect();
			const b = this.el.card.getBoundingClientRect();
			const center = a.left + a.width / 2;
			const edge = b.left > center ? b.left : b.right;
			const t = (e.clientX - center) / (edge - center);
			return t >= 0 && t <= 1 &&
				e.clientY >= a.top + t * (b.top - a.top) - 3 &&
				e.clientY <= a.bottom + t * (b.bottom - a.bottom) + 3;
		},

		keepCard() {
			clearTimeout(this.cardTimer);
			this.cardTimer = null;
		},

		scheduleCardClose() {
			if (this.cardAnchor && !this.cardTimer) this.cardTimer = setTimeout(() => this.hideCard(), 220);
		},

		hideCard() {
			this.keepCard();
			if (editing === this.el.card) return;
			this.cardAnchor = null;
			this.el.card.hidden = true;
		},

		showCard(node, n) {
			if (editing) return;
			const card = this.el.card;
			const canvas = card.parentElement.getBoundingClientRect();
			this.cardAnchor = node;
			this.cardTimer = null;
			const anchor = node.querySelector("circle.body").getBoundingClientRect();
			renderPreview(card, n, this.host, () => this.hideCard());
			const right = anchor.right - canvas.left + 8;
			const left = anchor.left - canvas.left - card.offsetWidth - 8;
			const fitsRight = right + card.offsetWidth <= canvas.width - 8;
			const pinned = this.gNodes.node().querySelector(".pinned")?.getBoundingClientRect();
			const preferLeft = pinned && pinned.left > anchor.left;
			const x = fitsRight && !(preferLeft && left >= 8) ? right : left;
			card.style.left = Math.max(8, x) + "px";
			const y = anchor.top - canvas.top - 24;
			card.style.top = Math.max(8, Math.min(y, canvas.height - card.offsetHeight - 8)) + "px";
		},

		// ---------------------------------------------------------------- side panel
		renderPanel(n) {
			this.host?.focusChatItem?.(n?.id ?? null);
			this.updateResearch();
			const panel = this.el.panel, graph = this.graph;
			this.el.paperTab.disabled = !n;
			if (!n) {
				if (!panel.hidden) this.showPage("filters");
				panel.replaceChildren();
				return;
			}
			const authors = this.authors.filter(author => author.papers.includes(n));
			const venue = n.venueInfo || venueInfo(n);
			panel.innerHTML = `
				<div class="paper-info">
					<header>
						<span class="badge" style="--c:${groupColor(graph, n.group)}" title="${esc(n.group)}"><span class="dot"></span><span>${esc(n.group)}</span></span>
						${paperActions}
						${this.host?.openChat ? '<button class="btn paper-action" data-open-chat title="询问当前论文" aria-label="使用 Codex 询问当前论文"><span aria-live="polite">Codex</span></button>' : ""}
						<button class="btn dismiss" aria-label="关闭详情">×</button>
					</header>
					${readingMarks(n)}
					<label class="short-label"><input aria-label="文献短标签" readonly value="${esc(n.label)}" title="点击全选，使用系统快捷键复制"></label>
					<h2 class="title">${esc(n.title)}</h2>
					<div class="authors">${esc(authorNames(n).join(" · "))}</div>
					<div class="venue" title="${esc(venue.fullName)}">${esc([venue.label, n.year].filter(Boolean).join(" · "))}${ccfBadge(venue.ccf)}</div>
					${paperTags(n)}
				</div>
				<div class="paper-body">
					<div class="abstract">${paperAbstracts(n)}</div>
					${relationSections(neighbors(this.links, n), rows =>
						`<ul class="rel">${rows.map(({ other }) =>
							`<li><span class="dot"></span><button data-id="${esc(other.id)}" title="${esc(other.title)}">${esc(other.label)}</button></li>`
						).join("")}</ul>`)}
					${authors.length ? `<h3>共同作者</h3><div class="by-author">${authors.map(author =>
						`<button class="chip" data-author="${esc(author.id)}">${esc(author.label)} · ${author.papers.length} 篇</button>`).join("")}</div>` : ""}
					${n.notes.length ? `<details><summary>笔记（${n.notes.length}）</summary>${n.notes.map(t => `<div class="note">${esc(t)}</div>`).join("")}</details>` : ""}
				</div>`;
			panel.querySelector(".short-label input").onclick = e => e.target.select();
			panel.querySelector(".dismiss").onclick = () => this.pin(null);
			panel.querySelectorAll(".rel button").forEach(b => b.addEventListener("click", () => this.pin(this.byID.get(b.dataset.id))));
			bindPaperActions(panel, n, this.host);
			Excerpts.paper(panel.querySelector(".paper-body"), n.id, this.host);
			panel.querySelectorAll("[data-author]").forEach(b => b.onclick = () => this.filterAuthor(b.dataset.author));
		}
	};

	// ================================================================== ego view (item pane)
	const Ego = {
		host: null,
		graph: null,

		async start(host) {
			this.host = host;
			const app = document.getElementById("app");
			app.hidden = false;
			document.getElementById("boot").hidden = true;
			app.className = "ego";
			if (!this.content) {
				this.content = app.appendChild(document.createElement("div"));
				this.content.className = "ego-content";
				new ResizeObserver(([entry]) => {
					const height = Math.ceil(entry.borderBoxSize[0].blockSize);
					if (height && this.content.firstElementChild) this.host.setHeight(height);
				}).observe(this.content);
			}
			try {
				await this.refresh();
			}
			catch (e) {
				host.log(`ego load failed: ${e}`);
				this.content.innerHTML = `<div class="empty">无法加载关联文献，请重新选择文献。</div>`;
			}
		},

		async refresh() {
			if (!this.host) return;
			clearTimeout(this.timer);
			const request = this.request = {};
			const graph = JSON.parse(await this.host.getGraph());
			if (this.request !== request) return;
			if (graph.focus !== this.graph?.focus) document.getElementById("app").scrollTop = 0;
			this.graph = graph;
			this.render();
		},

		render() {
			const g = this.graph, app = document.getElementById("app");
			const focus = g.nodes.find(n => n.id === g.focus);
			const byID = new Map(g.nodes.map(n => [n.id, n]));
			const links = viewLinks(g.edges, byID);
			this.content.innerHTML = relationSections(neighbors(links, focus), rows =>
				rows.map(({ other: node }) =>
					`<button class="entry" data-id="${esc(node.id)}" aria-label="${esc(readingTitle(node))}"><span>${esc(withIcon(node, paperLabel(node)))}</span></button>`
				).join(""), '<button class="btn" id="open">完整图谱</button>');
			app.querySelector("#open").onclick = () => this.host.openFull();
			app.querySelectorAll(".entry").forEach(button => {
				const node = byID.get(button.dataset.id);
				button.onmouseenter = () => {
					clearTimeout(this.timer);
					this.timer = setTimeout(() => {
						const rect = button.getBoundingClientRect();
						if (button.isConnected) this.host.preview(node.id, rect.top);
					}, 120);
				};
				button.onmouseleave = () => {
					clearTimeout(this.timer);
					this.host.leavePreview();
				};
				button.onclick = () => {
					clearTimeout(this.timer);
					this.host.closePreview();
					this.host.selectItem(node.id);
				};
			});
			app.onscroll = () => {
				clearTimeout(this.timer);
				this.host.closePreview();
			};
		}
	};

	// ================================================================== entry point
	const mode = location.hash === "#preview" ? "preview" : location.hash.includes("ego") ? "ego" : "full";
	const Preview = {
		start(host) {
			document.getElementById("boot").hidden = true;
			document.body.className = "floating";
			const card = document.getElementById("app");
			card.id = "paper-preview";
			card.className = "";
			card.setAttribute("aria-label", "文献预览");
			document.onkeydown = e => {
				if (e.key !== "Escape" || e.isComposing) return;
				if (editing) editing.querySelector("[data-cancel-summary]").click();
				else host.closePreview();
			};
			new ResizeObserver(() => host.resizePreview(card.offsetHeight)).observe(card);
			this.show = (node, serial, maxHeight) => {
				card.style.maxHeight = Math.min(560, maxHeight) + "px";
				renderPreview(card, node, host, host.closePreview);
				host.resizePreview(card.offsetHeight, serial);
			};
		}
	};
	const page = mode === "ego" ? Ego : mode === "preview" ? Preview : Full;
	window.CitationGraphPage = {
		mode,
		start: host => page.start(host),
		refresh: () => page.refresh(),
		renderPreview
	};

	// Inside Zotero the page runs as content in a <browser> of the privileged main window, so the
	// plugin cannot hand it objects directly: every host method is a postMessage round trip on the
	// page's own window — the plugin listens there — ({cg:"call", id, method, args} up,
	// {cgReply:id, ok, result|error} down) and the plugin tells the page when to (re)start with
	// {cg:"start"} / {cg:"refresh"}.
	const pending = new Map();
	let seq = 0;
	const call = (method, ...args) => new Promise((resolve, reject) => {
		const id = ++seq;
		pending.set(id, { resolve, reject });
		window.postMessage({ cg: "call", id, method, args }, "*");
	});
	const remoteHost = {
		mode,
		getLayout: async key => JSON.parse(await call("getLayout", key)),
		saveLayout: (key, positions) => call("saveLayout", key, JSON.stringify(positions)),
		getGraph: key => call("getGraph", key),
		discover: (kind, value) => call("discover", kind, value),
		saveDisplay: settings => call("saveDisplay", settings),
		saveNoteSummary: (...args) => call("saveNoteSummary", ...args),
		setPreviewEditing: value => call("setPreviewEditing", value),
		selectItem: id => call("selectItem", id),
		openPDF: id => call("openPDF", id),
		getAnnotations: (...args) => call("getAnnotations", ...args),
		getAnnotationColors: () => call("getAnnotationColors"),
		saveAnnotationColors: json => call("saveAnnotationColors", json),
		openAnnotation: id => call("openAnnotation", id),
		openChat: id => call("openChat", id),
		openResearch: (mode, ids) => call("openResearch", mode, ids),
		focusChatItem: id => call("focusChatItem", id),
		openFull: () => call("openFull"),
		preview: (id, top) => call("preview", id, top),
		leavePreview: () => call("leavePreview"),
		closePreview: () => call("closePreview"),
		resizePreview: (height, serial) => call("resizePreview", height, serial),
		setHeight: px => call("setHeight", px),
		log: msg => call("log", msg)
	};
	window.addEventListener("message", (e) => {
		const m = e.data;
		if (!m || typeof m !== "object") return;
		if (m.cgReply !== undefined) {
			const p = pending.get(m.cgReply);
			if (!p) return;
			pending.delete(m.cgReply);
			if (m.ok) p.resolve(m.result);
			else p.reject(new Error(m.error || "插件请求失败"));
		}
		else if (m.cg === "preview" && mode === "preview") Preview.show(m.node, m.serial, m.maxHeight);
		else if (m.cg === "start") page.start(remoteHost);
		else if (m.cg === "refresh") page.refresh();
		else if (m.cg === "focus" && mode === "full") page.focusPaper(m.focusID);
	});

	if (window.CitationGraphHost) page.start(window.CitationGraphHost);       // development harness
	else window.postMessage({ cg: "ready", mode }, "*");
})();
