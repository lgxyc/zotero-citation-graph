"use strict";

globalThis.PaperFilters = (() => {
	const facets = { progress: "阅读状态", outlet: "期刊与会议", authors: "作者", tags: "标签", kind: "文献类型" };
	const kinds = { journalArticle: "期刊论文", conferencePaper: "会议论文", preprint: "预印本", report: "报告", book: "图书", bookSection: "书籍章节", thesis: "学位论文", webpage: "网页" };

	function readingMarks(n) {
		return n.reading?.matches || (n.reading ? [n.reading] : []);
	}

	function venueTerms(n) {
		return [n.venue, n.outlet, n.conferenceName, n.journalAbbreviation, n.venueInfo?.label, n.venueInfo?.fullName];
	}

	function values(n, key) {
		switch (key) {
			case "year": return n.year ? [n.year] : [];
			case "progress": {
				const marks = readingMarks(n);
				if (!marks.length) return ["未标记"];
				return marks.filter(mark => !mark.soloFilter || marks.length === 1).map(mark => mark.name);
			}
			case "outlet": return [n.venue || n.outlet || n.conferenceName || n.journalAbbreviation || n.venueInfo?.fullName || "未知"];
			case "kind": return [kinds[n.itemType] || n.itemType || "未知类型"];
			default: return n[key] || [];
		}
	}

	function compile(state) {
		const terms = (state.keyword || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
		const active = Object.keys(facets).filter(key => state[key]?.size).map(key => ({
			key, choices: state[key], requiresMatch: [...state[key].values()].includes("include")
		}));
		const { min, max } = state;
		return (n, except) => {
			if (except !== "year" && (min || max) && (!n.year || (min && n.year < +min) || (max && n.year > +max))) return false;
			if (terms.length) {
				const authors = n.authors || [];
				const text = [n.title, n.abstract, n.noteSummary, n.pdfAbstract, n.label, n.year,
					...venueTerms(n), ...authors,
					...authors.map(name => name.split(", ").reverse().join(" "))].join(" ").toLowerCase();
				if (!terms.every(term => text.includes(term))) return false;
			}
			return active.every(({ key, choices, requiresMatch }) => {
				if (key === except) return true;
				const items = values(n, key);
				return !items.some(v => choices.get(v) === "exclude")
					&& (!requiresMatch || items.some(v => choices.get(v) === "include"));
			});
		};
	}

	// A facet keeps its alternatives visible while reflecting all other filters.
	function paperCounts(nodes, key, matches = () => true) {
		const counts = new Map();
		for (const n of nodes) {
			if (!matches(n, key)) continue;
			for (const v of new Set(values(n, key))) counts.set(v, (counts.get(v) || 0) + 1);
		}
		return counts;
	}

	function venueOptions(nodes) {
		const groups = new Map();
		for (const n of nodes) {
			const [value] = values(n, "outlet");
			if (!groups.has(value)) groups.set(value, []);
			groups.get(value).push(n);
		}
		const options = new Map();
		for (const [value, papers] of groups) {
			const labels = new Set(papers.map(n => n.venueInfo?.label || value));
			const names = new Set(papers.map(n => n.venueInfo?.fullName || value));
			const terms = new Set([value, ...papers.flatMap(venueTerms)]);
			options.set(value, {
				label: [...labels].sort().join(" / "),
				fullName: [...names].sort().join(" / "),
				search: [...terms].join("\n").toLowerCase()
			});
		}
		return options;
	}

	function add(parent, tag, text = "") {
		const el = document.createElement(tag);
		el.textContent = text;
		if (tag === "button") el.type = "button";
		parent.append(el);
		return el;
	}

	function input(parent, placeholder, type, update) {
		const el = add(parent, "input");
		el.type = type;
		el.placeholder = placeholder;
		el.setAttribute("aria-label", placeholder);
		el.oninput = () => update(el.value);
		return el;
	}

	function mount(container, nodes, onChange, layout, search) {
		container.replaceChildren();
		container.classList.add("paper-filters");
		const state = { keyword: search.value }, refreshers = [], resetters = [];
		let scope = nodes, matches = compile(state);
		const chips = add(container, "div");
		chips.className = "facet-chips";
		const venues = venueOptions(nodes);
		function caption(key, value) {
			return key === "outlet" ? venues.get(value).label : value;
		}
		function fullName(key, value) {
			return key === "outlet" ? venues.get(value).fullName : value;
		}
		function chip(label, remove, mode = "", title = label) {
			const button = add(chips, "button", label);
			button.dataset.mode = mode;
			button.title = "移除筛选：" + title;
			button.setAttribute("aria-label", button.title);
			button.onclick = () => {
				const index = Array.from(chips.children).indexOf(button);
				remove();
				change();
				(chips.children[Math.min(index, chips.children.length - 1)] || search).focus();
			};
		}
		function change() {
			matches = compile(state);
			chips.replaceChildren();
			if (state.min || state.max) {
				const range = state.min === state.max ? state.min : (state.min || "…") + "–" + (state.max || "…");
				chip(range + " 年", () => setYear(""));
			}
			for (const [key, label] of Object.entries(facets)) {
				for (const [value, mode] of state[key]) {
					const prefix = (mode === "exclude" ? "− " : "") + label + " · ";
					chip(prefix + caption(key, value), () => state[key].delete(value), mode, prefix + fullName(key, value));
				}
			}
			refresh();
			onChange();
		}
		function refresh() {
			for (const update of refreshers) update();
		}
		const heading = add(container, "strong", "发表年份");
		const chart = add(container, "div");
		chart.className = "distribution";
		const scroll = input(container, "左右滚动年份图", "range", value => { chart.scrollLeft = +value; });
		scroll.className = "year-scroll";
		scroll.hidden = true;
		chart.onscroll = () => { scroll.valueAsNumber = chart.scrollLeft; };
		const chartSize = new ResizeObserver(() => {
			if (!chart.clientWidth) return;
			const overflow = chart.scrollWidth - chart.clientWidth;
			scroll.hidden = overflow <= 0;
			scroll.max = overflow;
			scroll.valueAsNumber = chart.scrollLeft;
		});
		chartSize.observe(chart);
		const years = add(container, "div");
		years.className = "facet-years";
		const min = input(years, "起始年份", "number", value => { state.min = value; change(); });
		years.append("至");
		const max = input(years, "结束年份", "number", value => { state.max = value; change(); });
		function setYear(value) {
			min.value = max.value = state.min = state.max = value;
		}
		const bars = new Map();
		for (const year of [...paperCounts(nodes, "year").keys()].sort((a, b) => b - a)) {
			const bar = add(chart, "button");
			const count = add(bar, "span");
			add(bar, "span", year);
			bar.onclick = () => {
				setYear(+state.min === year && +state.max === year ? "" : String(year));
				change();
			};
			bars.set(year, { bar, count });
		}
		heading.hidden = chart.hidden = years.hidden = !bars.size;
		refreshers.push(() => {
			const counts = paperCounts(scope, "year", matches);
			const peak = Math.max(1, ...counts.values());
			for (const [year, { bar, count }] of bars) {
				const total = counts.get(year) || 0;
				count.textContent = total;
				bar.title = year + " 年 · " + total + " 篇";
				bar.setAttribute("aria-label", bar.title);
				bar.style.setProperty("--height", (total ? Math.max(2, total / peak * 42) : 0) + "px");
				bar.setAttribute("aria-pressed", !!(state.min || state.max) && (!state.min || year >= +state.min) && (!state.max || year <= +state.max));
			}
		});

		if (layout) container.append(layout);
		const marks = new Map(nodes.flatMap(readingMarks).map(mark => [mark.name, mark]));
		for (const [key, label] of Object.entries(facets)) {
			const selected = state[key] = new Map();
			const options = paperCounts(nodes, key);
			if (key === "progress") {
				for (const name of marks.keys()) if (!options.has(name)) options.set(name, 0);
			}
			const items = [...options.keys()].sort((a, b) => caption(key, a).localeCompare(caption(key, b), "zh"));
			if (!items.length) continue;
			const details = add(container, "details");
			const title = add(details, "summary", label);
			details.open = key === "progress";
			const search = input(details, "搜索" + label, "search", render);
			search.hidden = items.length <= 8;
			const list = add(details, "div");
			list.className = "facet-options";
			const rows = new Map();
			function sync() {
				const included = [...selected.values()].filter(mode => mode === "include").length;
				title.textContent = selected.size ? label + " · 选 " + included + " · 排除 " + (selected.size - included) : label;
				if (!details.open) return;
				const counts = paperCounts(scope, key, matches);
				for (const [value, { row, check, count, omit }] of rows) {
					const mode = selected.get(value);
					row.dataset.mode = mode || "";
					check.checked = mode === "include";
					count.textContent = counts.get(value) || 0;
					omit.setAttribute("aria-pressed", mode === "exclude");
					omit.title = (mode === "exclude" ? "取消排除 " : "排除 ") + fullName(key, value);
				}
			}
			function render() {
				rows.clear();
				list.replaceChildren();
				const query = search.value.trim().toLowerCase();
				for (const value of items) {
					const terms = key === "outlet" ? venues.get(value).search : value.toLowerCase();
					if (!terms.includes(query)) continue;
					const row = add(list, "div");
					const name = add(row, "label");
					const check = add(name, "input");
					check.type = "checkbox";
					const mark = key === "progress" && marks.get(value);
					if (mark) {
						const swatch = add(name, "span");
						swatch.className = "status-swatch";
						swatch.style.backgroundColor = mark.color;
					}
					if (key === "outlet") name.title = fullName(key, value);
					name.append((mark?.icon ? mark.icon + " " : "") + (mark?.soloFilter ? "仅 " : "") + caption(key, value));
					const count = add(row, "span");
					count.className = "status-count";
					const omit = add(row, "button", "−");
					omit.setAttribute("aria-label", "排除 " + fullName(key, value));
					function toggle(mode) {
						if (selected.get(value) === mode) selected.delete(value);
						else selected.set(value, mode);
						change();
					}
					check.onchange = () => toggle("include");
					omit.onclick = () => toggle("exclude");
					rows.set(value, { row, check, count, omit });
				}
				sync();
			}
			details.ontoggle = () => { if (details.open) render(); };
			resetters.push(() => {
				selected.clear();
				if (search.value) {
					search.value = "";
					if (details.open) render();
				}
			});
			refreshers.push(sync);
		}

		refresh();
		return {
			matches: n => matches(n),
			updateSearch() {
				state.keyword = search.value;
				change();
			},
			disconnect: () => chartSize.disconnect(),
			reset() {
				state.keyword = search.value = "";
				setYear("");
				for (const reset of resetters) reset();
				change();
			},
			setScope(next) {
				if (scope.length === next.length && next.every((n, i) => n === scope[i])) return;
				scope = next;
				refresh();
			}
		};
	}
	return { compile, paperCounts, mount };
})();
