/* exported DiscoveryDialog */
"use strict";

function DiscoveryDialog(host, papers, ids) {
	const dialog = document.createElement("dialog");
	dialog.id = "discovery";
	dialog.setAttribute("aria-labelledby", "discovery-title");
	dialog.innerHTML = `
		<header><strong id="discovery-title">文献发现</strong><button class="btn" id="dismiss">关闭</button></header>
		<form>
			<select aria-label="发现方式" id="kind">
				<option value="popular">Hugging Face 榜单</option>
				<option value="daily">arXiv 每日推荐</option>
				<option value="search">OpenAlex 检索</option>
				<option value="recent">图谱新增引用</option><option value="citing">引用本文</option>
				<option value="references">参考文献</option><option value="shared">共同参考文献</option>
				<option value="similar">相似论文</option><option value="calendar">CCF 截稿</option>
			</select>
			<div id="criteria">
				<input id="category" aria-label="arXiv 分类代码" value="cs.CR" list="arxiv-subjects" maxlength="15">
				<datalist id="arxiv-subjects"><option>cs.CR</option><option>cs.LG</option><option>cs.DC</option><option>cs.AI</option><option>cs.CL</option><option>cs.CV</option><option>cs.IR</option><option>stat.ML</option></datalist>
				<select id="period" aria-label="榜单"><option value="trending">热门</option><option value="date">每日</option><option value="week">每周</option><option value="month">每月</option></select>
				<input type="date" aria-label="榜单日期" id="date">
				<input type="search" aria-label="OpenAlex 关键词" placeholder="输入研究关键词" id="keywords" maxlength="300">
				<select id="days" aria-label="发表时间"><option value="7">近 7 天</option><option value="30" selected>近 30 天</option><option value="90">近 90 天</option><option value="365">近一年</option></select>
				<select id="first" aria-label="论文一"></select><select id="second" aria-label="论文二"></select>
			</div>
			<button class="btn" id="query">查询</button>
			<button type="button" class="btn" id="stop" hidden>取消</button>
		</form>
		<p id="privacy"></p>
		<section id="filters" hidden>
			<div class="filter-bar">
				<input type="search" aria-label="筛选结果" placeholder="搜索已加载结果" id="lookup">
				<select id="sort" aria-label="已加载结果排序"></select>
				<button class="btn" id="refine" aria-controls="refinements" aria-expanded="false">筛选</button>
			</div>
			<div id="refinements" hidden>
				<select aria-label="CCF 等级" id="rank"><option value="">所有等级</option><option>A</option><option>B</option><option>C</option></select>
				<select aria-label="会议领域" id="subject"></select>
				<label><input type="checkbox" id="only"> <span></span></label>
				<label id="code-filter"><input type="checkbox" id="code-only"> 仅 GitHub</label>
				<label id="pdf-filter"><input type="checkbox" id="pdf-only"> 仅有 PDF 链接</label>
			</div>
		</section>
		<section id="screening" hidden>
			<textarea rows="2" id="question" aria-label="筛选问题" maxlength="2000">比较各篇工作的研究问题、方法与实验依据，说明哪些值得阅读全文。</textarea>
			<small>勾选 2 至 8 篇。仅将问题、题名和摘要发给 Codex，不读取全文。</small>
			<button id="send" class="btn">发送摘要给 Codex</button>
		</section>
		<div id="result-summary">
			<div role="status" id="status"></div>
			<button id="more" class="btn" hidden>加载下一页</button>
		</div>
		<div id="results" tabindex="0" aria-label="发现结果"></div>
		<footer id="actions" hidden>
			<span id="selected-count"></span>
			<button id="compare" class="btn" disabled>比较摘要</button>
			<button id="collect" class="btn" disabled>导入所选</button>
		</footer>`;
	document.body.append(dialog);
	const $ = name => dialog.querySelector("#" + name);
	const kind = $("kind"), status = $("status"), list = $("results");
	const selected = new Set();
	let data = [], serial = 0, reviewing = false, review = [], note = "", report = "", busy = false;
	$("date").value = new Date().toISOString().slice(0, 10);
	const subjects = { AI: "人工智能", SC: "网络与信息安全", DS: "体系结构与高性能计算", SE: "软件工程", CG: "图形学与多媒体",
		DB: "数据库与信息检索", NW: "网络", MX: "交叉领域", HI: "人机交互", CT: "理论计算机科学" };
	for (const name of ["first", "second"]) {
		const selector = $(name);
		const options = document.createDocumentFragment();
		for (const p of papers) options.append(new Option(p.title, p.id));
		selector.append(options);
		const id = ids[name === "first" ? 0 : 1];
		if (id) selector.value = id;
		else if (name === "second" && papers.length > 1) selector.selectedIndex = $("first").selectedIndex ? 0 : 1;
	}
	kind.value = ids.length === 2 ? "shared" : ids.length ? "citing" : "popular";
	function countdown() {
		for (const clock of list.querySelectorAll("[data-due]")) {
			const minutes = Math.ceil((Number(clock.dataset.due) - Date.now()) / 60000);
			const remaining = minutes > 2880 ? Math.ceil(minutes / 1440) + " 天" : minutes > 60 ? Math.ceil(minutes / 60) + " 小时" : minutes + " 分钟";
			clock.textContent = clock.dataset.venue + (minutes > 0 ? " · 剩余 " + remaining : " · 已截止");
		}
	}
	const timer = setInterval(countdown, 60000);
	function stop() {
		serial++;
		if (busy) host.discover("cancel").catch(showError);
		pending(false);
	}
	dialog.onclose = () => {
		clearInterval(timer);
		serial++;
		host.discover("close").catch(() => {});
		dialog.remove();
	};
	$("dismiss").onclick = () => dialog.close();
	$("stop").onclick = () => { stop(); status.textContent = "已取消，可重新提交。"; };

	function reset() {
		stop();
		const mode = kind.value;
		$("criteria").hidden = mode === "calendar";
		$("category").hidden = mode !== "daily";
		$("keywords").hidden = mode !== "search";
		$("period").hidden = mode !== "popular";
		$("date").hidden = mode !== "popular" || $("period").value === "trending";
		$("days").hidden = mode !== "recent";
		$("first").hidden = !["citing", "references", "similar", "shared"].includes(mode);
		$("second").hidden = mode !== "shared";
		$("privacy").textContent = ({
			daily: "向 arXiv 请求分类公告。当前图谱的标题、标签和摘要仅用于本地排序。",
			popular: "只向 Hugging Face 请求所选榜单。搜索和排序在本地完成。",
			search: "只向 OpenAlex 发送输入的关键词。查询后可在已加载结果中筛选。",
			recent: "查询将向 OpenAlex 分批发送当前图谱全部 " + papers.length + " 篇的 DOI 或由 arXiv 链接生成的 DOI，按发表日期查找引用。标题、标签和摘要保留在本地。",
			calendar: "从 GitHub 获取 CCFDDL 的会议数据。按本地时间显示，变动请核对会议官网。"
		})[mode] || "仅向 OpenAlex 发送所选论文的 DOI（含 arXiv 链接生成的 DOI）和公开文献编号。";
		$("filters").hidden = $("actions").hidden = $("screening").hidden = $("more").hidden = true;
		$("refine").setAttribute("aria-expanded", "false");
		reviewing = false;
		review = data = [];
		report = note = status.textContent = "";
		selected.clear();
		list.replaceChildren();
	}
	dialog.querySelector("form").oninput = reset;
	reset();

	function selection() {
		$("collect").disabled = busy || !selected.size;
		$("selected-count").textContent = "已选 " + selected.size + " 篇";
		$("actions").hidden = !reviewing && !selected.size;
		$("compare").textContent = reviewing ? "返回结果" : "比较摘要";
		$("compare").disabled = busy || (!reviewing && !selected.size);
		$("send").disabled = busy || selected.size < 2 || selected.size > 8;
	}
	function pending(value) {
		busy = value;
		$("query").hidden = $("query").disabled = $("more").disabled = value;
		$("stop").hidden = !value;
		$("question").disabled = value;
		list.inert = value;
		selection();
	}
	function rowView(row) {
		const node = document.createElement("article");
		const add = (tag, text, parent = node) => {
			const el = document.createElement(tag);
			el.textContent = text;
			parent.append(el);
			return el;
		};
		const heading = add("div", "");
		if (!row.key) {
			const box = add("input", "", heading);
			box.type = "checkbox";
			box.setAttribute("aria-label", "选择 " + row.title);
			box.checked = selected.has(row.token);
			box.onchange = () => {
				if (box.checked && selected.size >= 100) {
					box.checked = false;
					status.textContent = "每次最多选择 100 篇。";
					return;
				}
				if (box.checked) selected.add(row.token);
				else selected.delete(row.token);
				selection();
			};
		}
		if (reviewing) add("strong", "[S" + (review.indexOf(row) + 1) + "]", heading);
		const title = add(row.url ? "button" : "strong", row.title, heading);
		if (row.url) title.onclick = () => host.discover("open", [row.token]).catch(showError);
		if (row.key) {
			const star = add("button", row.starred ? "★ 已收藏" : "☆ 收藏", heading);
			star.className = "btn";
			star.setAttribute("aria-pressed", row.starred);
			star.onclick = async () => {
				star.disabled = true;
				try {
					row.starred = await host.discover("star", [row.token]);
					if ($("only").checked) render();
					else {
						star.textContent = row.starred ? "★ 已收藏" : "☆ 收藏";
						star.setAttribute("aria-pressed", row.starred);
					}
				}
				catch (e) { showError(e); }
				finally { star.disabled = false; }
			};
			const clock = add("strong", "");
			clock.dataset.due = row.due;
			clock.dataset.venue = "CCF " + row.rank + " · " + (subjects[row.sub] || row.sub);
			add("p", "截稿 " + new Date(row.due).toLocaleString() + (row.abstractDue ? "　摘要 " + new Date(row.abstractDue).toLocaleString() : ""));
		}
		add("p", [row.match && "图谱内" + row.match, row.detail, row.identifier].filter(Boolean).join(" · "));
		if (row.cited?.length) add("small", "引用了　" + row.cited.join("、"));
		if (row.reason) add("small", "匹配词　" + row.reason);
		if (!row.key) {
			const links = add("nav", "");
			for (const [action, label] of [["pdf", "阅读 PDF"], ["original", "原文页面"], ["code", "GitHub"]]) {
				if (!row[action]) continue;
				const link = add("button", label, links);
				link.className = "btn";
				link.title = row[action];
				link.onclick = () => host.discover(action, [row.token]).catch(showError);
			}
			if (!row.identifier) add("small", "无 DOI，按来源题录导入", links);
			if (!row.abstract) add("small", "来源未提供摘要", links);
		}
		if (row.abstract) {
			const details = add("details", "");
			details.open = reviewing;
			add("summary", "摘要", details);
			add("p", row.abstract, details);
		}
		return node;
	}
	function render(firstNew) {
		const filterCount = $("refinements").querySelectorAll("input:checked").length;
		$("refine").textContent = filterCount ? "筛选 (" + filterCount + ")" : "筛选";
		const query = $("lookup").value.trim().toLowerCase();
		const visible = reviewing ? review : data.filter(row => {
			if ($("only").checked && (row.key ? !row.starred : row.known)) return false;
			if (!row.key && ($("pdf-only").checked && !row.pdf || $("code-only").checked && !row.code)) return false;
			if (row.key && ($("rank").value && row.rank !== $("rank").value || $("subject").value && row.sub !== $("subject").value)) return false;
			return [row.title, row.detail, row.identifier, row.abstract, row.cited, row.authors, row.venue].join(" ").toLowerCase().includes(query);
		});
		const sort = $("sort").value;
		if (!reviewing && sort) {
			visible.sort((a, b) => sort === "date" ? (b.date || "").localeCompare(a.date || "") : b[sort] - a[sort]);
		}
		status.textContent = reviewing ? "勾选要保留的论文，确认后再导入。" : note + (visible.length ? "显示 " + visible.length + " / " + data.length + " 条" : "没有匹配的结果。");
		let count = 0;
		list.replaceChildren();
		if (reviewing && report) {
			const result = document.createElement("section");
			const text = document.createElement("div");
			text.className = "screen-report";
			text.textContent = report;
			const copy = document.createElement("button");
			copy.className = "btn";
			copy.textContent = "选中报告";
			copy.onclick = () => {
				window.getSelection().selectAllChildren(text);
				status.textContent = "已选中报告，按 Ctrl+C 或 ⌘C 复制。";
			};
			result.append(copy, text);
			list.append(result);
		}
		const anchor = firstNew && visible.findIndex(row => row === firstNew);
		function more(size = 40) {
			list.append(...visible.slice(count, count + size).map(rowView));
			countdown();
			count += size;
			if (count < visible.length) {
				const button = document.createElement("button");
				button.className = "btn";
				button.textContent = "显示更多";
				button.onclick = () => { button.remove(); more(); };
				list.append(button);
			}
		}
		more(anchor > 0 ? anchor + 40 : 40);
		list.scrollTop = anchor > 0 ? list.children[anchor].offsetTop - list.firstElementChild.offsetTop : 0;
	}
	function showError(e) { status.textContent = e.message || "请求失败，请重试。"; }
	$("filters").oninput = () => render();
	$("refine").onclick = () => {
		$("refinements").hidden = !$("refinements").hidden;
		$("refine").setAttribute("aria-expanded", String(!$("refinements").hidden));
	};
	$("compare").onclick = () => {
		reviewing = !reviewing;
		review = reviewing ? data.filter(row => selected.has(row.token)) : [];
		$("filters").hidden = reviewing;
		$("screening").hidden = !reviewing;
		$("more").hidden = reviewing || !hasNext;
		report = "";
		selection();
		render();
	};
	async function run(action, arg, message, done) {
		const ticket = ++serial;
		pending(true);
		status.textContent = message;
		try {
			const result = await host.discover(action, arg);
			if (ticket === serial) done(result);
		}
		catch (error) { if (ticket === serial) showError(error); }
		finally { if (ticket === serial) pending(false); }
	}
	$("send").onclick = () => {
		const rows = review.filter(row => selected.has(row.token));
		run("screen", { tokens: rows.map(row => row.token), question: $("question").value.trim() },
			"正在按摘要筛选…", text => { report = text; review = rows; render(); });
	};
	$("collect").onclick = () => run("import", [...selected], "正在打开预览…", text => { status.textContent = text; });
	let hasNext = false;
	function showPage(page) {
		const firstNew = data.length && !$("sort").value ? page.rows[data.length] : null;
		data = page.rows;
		note = page.note || "";
		hasNext = !!page.more;
		$("more").hidden = !hasNext;
		render(firstNew);
	}
	$("more").onclick = () => run("more", null, "正在读取下一页…", showPage);
	dialog.querySelector("form").onsubmit = e => {
		e.preventDefault();
		reset();
		const calendar = kind.value === "calendar";
		const arg = ({
			daily: $("category").value.trim(), search: $("keywords").value.trim(), recent: Number($("days").value),
			popular: { period: $("period").value, date: $("date").value }, shared: [$("first").value, $("second").value]
		})[kind.value] ?? [$("first").value];
		if (kind.value === "shared" && arg[0] === arg[1]) {
			status.textContent = "请选择两篇不同的论文。";
			return;
		}
		run(kind.value, arg, "正在查询…", page => {
			$("filters").hidden = false;
			$("rank").hidden = $("subject").hidden = !calendar;
			$("refine").hidden = $("sort").hidden = $("pdf-filter").hidden = calendar;
			$("refinements").hidden = !calendar;
			$("code-filter").hidden = kind.value !== "popular";
			$("lookup").value = $("rank").value = "";
			$("only").checked = $("code-only").checked = $("pdf-only").checked = false;
			$("only").nextElementSibling.textContent = calendar ? "仅收藏" : "隐藏图谱匹配";
			$("sort").replaceChildren(new Option(kind.value === "daily" ? "按匹配度" : "默认排序", ""), new Option("最新发表", "date"));
			if (kind.value === "popular") $("sort").add(new Option("票数最多", "votes"));
			else if (kind.value !== "daily") $("sort").add(new Option("被引最多", "citations"));
			$("subject").replaceChildren(new Option("所有领域", ""));
			if (calendar) for (const sub of new Set(page.rows.map(row => row.sub))) $("subject").add(new Option(subjects[sub] || sub, sub));
			showPage(page);
		});
	};
	dialog.showModal();
	kind.focus();
}
