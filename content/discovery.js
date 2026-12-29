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
				<option value="daily">arXiv 每日推荐</option><option value="citing">引用本文</option>
				<option value="references">参考文献</option><option value="shared">共同参考文献</option>
				<option value="similar">相似论文</option><option value="calendar">CCF 截稿</option>
			</select>
			<input id="category" aria-label="arXiv 分类代码" value="cs.CR" list="arxiv-subjects" maxlength="15">
			<datalist id="arxiv-subjects"><option>cs.CR</option><option>cs.LG</option><option>cs.DC</option><option>cs.AI</option><option>cs.CL</option><option>cs.CV</option><option>cs.IR</option><option>stat.ML</option></datalist>
			<button class="btn" id="query">查询</button>
			<select id="first" aria-label="论文一"></select><select id="second" aria-label="论文二"></select>
		</form>
		<p id="privacy"></p>
		<section id="filters" hidden>
			<input type="search" aria-label="筛选结果" placeholder="搜索结果" id="lookup">
			<select aria-label="CCF 等级" id="rank"><option value="">所有等级</option><option>A</option><option>B</option><option>C</option></select>
			<select aria-label="会议领域" id="subject"></select>
			<label><input type="checkbox" id="only"> <span></span></label>
			<button id="collect" class="btn" disabled>导入所选</button>
		</section>
		<div role="status" id="status"></div>
		<div id="results" tabindex="0" aria-label="发现结果"></div>`;
	document.body.append(dialog);
	const $ = name => dialog.querySelector("#" + name);
	const kind = $("kind"), status = $("status"), list = $("results");
	const selected = new Set();
	let data = [], serial = 0;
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
	kind.value = ids.length === 2 ? "shared" : ids.length ? "citing" : "daily";
	function countdown() {
		for (const clock of list.querySelectorAll("[data-due]")) {
			const minutes = Math.ceil((Number(clock.dataset.due) - Date.now()) / 60000);
			const remaining = minutes > 2880 ? Math.ceil(minutes / 1440) + " 天" : minutes > 60 ? Math.ceil(minutes / 60) + " 小时" : minutes + " 分钟";
			clock.textContent = clock.dataset.venue + (minutes > 0 ? " · 剩余 " + remaining : " · 已截止");
		}
	}
	const timer = setInterval(countdown, 60000);
	dialog.onclose = () => { clearInterval(timer); serial++; dialog.remove(); };
	$("dismiss").onclick = () => dialog.close();

	function reset() {
		serial++;
		const daily = kind.value === "daily", calendar = kind.value === "calendar";
		$("category").hidden = !daily;
		$("first").hidden = daily || calendar;
		$("second").hidden = kind.value !== "shared";
		$("privacy").textContent = daily ? "向 arXiv 请求指定分类的最新公告。使用当前图谱内的标题和标签在本地排序。"
			: calendar ? "从 GitHub 获取 CCFDDL 的会议数据。按本地时间显示，变动请核对会议官网。"
			: "仅向 OpenAlex 发送所选论文的 DOI 和公开文献编号。最多展示 100 条，不修改 Zotero 关联。";
		$("query").disabled = false;
		$("filters").hidden = true;
		status.textContent = "";
		list.replaceChildren();
		selected.clear();
	}
	dialog.querySelector("form").oninput = reset;
	reset();

	function selection() {
		$("collect").disabled = !selected.size;
		$("collect").textContent = "导入所选 (" + selected.size + ")";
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
		if (row.identifier) {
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
		add("p", [row.known ? "当前图谱有同名论文" : "", row.detail, row.identifier].filter(Boolean).join(" · "));
		if (row.reason) add("small", "匹配词　" + row.reason);
		if (row.abstract) {
			const details = add("details", "");
			add("summary", "摘要", details);
			add("p", row.abstract, details);
		}
		return node;
	}
	function render() {
		const query = $("lookup").value.trim().toLowerCase();
		const visible = data.filter(row => {
			if ($("only").checked && (row.key ? !row.starred : row.known)) return false;
			if (row.key && ($("rank").value && row.rank !== $("rank").value || $("subject").value && row.sub !== $("subject").value)) return false;
			return [row.title, row.detail, row.identifier, row.abstract].join(" ").toLowerCase().includes(query);
		});
		status.textContent = visible.length ? "显示 " + visible.length + " / " + data.length + " 条" : "没有匹配的结果。";
		let count = 0;
		list.replaceChildren();
		function more() {
			list.append(...visible.slice(count, count + 40).map(rowView));
			countdown();
			count += 40;
			if (count < visible.length) {
				const button = document.createElement("button");
				button.className = "btn";
				button.textContent = "显示更多";
				button.onclick = () => { button.remove(); more(); };
				list.append(button);
			}
		}
		more();
		list.scrollTop = 0;
	}
	function showError(e) { status.textContent = e.message || "请求失败，请重试。"; }
	$("filters").oninput = render;
	$("collect").onclick = async () => {
		$("collect").disabled = true;
		try { status.textContent = await host.discover("import", [...selected]); }
		catch (e) { showError(e); }
		finally { selection(); }
	};
	dialog.querySelector("form").onsubmit = async e => {
		e.preventDefault();
		reset();
		const ticket = serial;
		const calendar = kind.value === "calendar";
		const arg = kind.value === "daily" ? $("category").value.trim()
			: kind.value === "shared" ? [$("first").value, $("second").value] : [$("first").value];
		if (kind.value === "shared" && arg[0] === arg[1]) {
			status.textContent = "请选择两篇不同的论文。";
			return;
		}
		$("query").disabled = true;
		status.textContent = "正在查询…";
		try {
			const rows = await host.discover(kind.value, arg);
			if (ticket !== serial) return;
			data = rows;
			$("filters").hidden = false;
			$("rank").hidden = $("subject").hidden = !calendar;
			$("collect").hidden = calendar;
			$("lookup").value = $("rank").value = "";
			$("only").checked = false;
			$("only").nextElementSibling.textContent = calendar ? "仅收藏" : "隐藏图谱同名";
			$("subject").replaceChildren(new Option("所有领域", ""));
			if (calendar) for (const sub of new Set(data.map(row => row.sub))) $("subject").add(new Option(subjects[sub] || sub, sub));
			selection();
			render();
		}
		catch (error) { if (ticket === serial) showError(error); }
		finally { if (ticket === serial) $("query").disabled = false; }
	};
	dialog.showModal();
}
